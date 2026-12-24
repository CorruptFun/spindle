import { BRAND } from '@/config/brand';
import type { SongDoc, Take } from '@/studio/tracks/types';
import { checkPiece, checkSound } from './memory-store';
import {
  OldCopyError,
  StoreFullError,
  type KeptSound,
  type SongStore,
  type SongSummary,
  type TakePlace,
  type UnfinishedTake,
} from './song-store-types';

const DATABASE = `${BRAND.storagePrefix}-studio`;
/** 1 had no sounds kept for every song. */
const VERSION = 2;
/**
 * Opening normally takes a moment. It can also never answer: Safari has had a
 * bug that does this, and an old copy of the app in another tab can hold a
 * newer one up. The app must still start.
 */
const OPEN_TIMEOUT_MS = 8000;
/**
 * A copy of the app that is awake lets go of the database as soon as another
 * wants to change it. One that has not after this long is asleep.
 */
const LET_GO_MS = 3000;

const SONGS = 'songs';
const TAKES = 'takes';
const AUDIO = 'audio';
/** What is kept outside the songs. Its audio is in AUDIO, like that of the takes. */
const SOUNDS = 'sounds';
const ALL = [SONGS, TAKES, AUDIO];
/** On SONGS: which songs list a take. */
const BY_TAKE = 'takeIds';

/** Long pieces are cut up: an imported file as one value would be more than some browsers take. */
const MAX_PIECE_FRAMES = 1 << 19;
/** Pieces read at a time, so that a long take is not in memory twice. */
const READ_AHEAD = 32;

interface SongRecord extends SongSummary {
  /** A copy of what `doc.takes` lists, for the index. */
  readonly takeIds: readonly string[];
  readonly doc: SongDoc;
}

interface TakeRecord {
  readonly id: string;
  readonly take: Take;
  readonly place: TakePlace | null;
  /** How much audio is here. Written together with that audio, so it is never wrong. */
  readonly frames: number;
  readonly pieces: number;
  readonly finished: boolean;
  /** Which opening of the store began it, to tell a take cut short from one still being made. */
  readonly session: string;
}

interface SoundRecord extends KeptSound {
  readonly pieces: number;
}

/** Kept under [take or sound id, number], so the pieces of one lie together and in order. */
interface AudioPiece {
  /** Frames into the whole. */
  readonly at: number;
  readonly channels: readonly Float32Array[];
}

/**
 * Songs and audio in IndexedDB. Everything that belongs together is changed in
 * one transaction, so a crash leaves either all of it or none of it.
 */
export class IndexedStore implements SongStore {
  readonly lasting = true;
  private readonly session = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  private connection: Promise<IDBDatabase> | null = null;
  /**
   * The last write to each take still being made. Pieces go in one after another
   * even when one has to be tried again, and none after one that failed: a gap
   * would shift everything behind it.
   */
  private readonly writes = new Map<string, Promise<void>>();

  private constructor() {}

  /** Rejects when this device cannot keep songs. */
  static async open(): Promise<IndexedStore> {
    const store = new IndexedStore();
    await store.connect();
    await holdLock(lockName(store.session));
    // Tidying can wait for another day.
    await store.tidy().catch(() => {});
    return store;
  }

  async songs(): Promise<SongSummary[]> {
    const records = await this.run([SONGS], 'readonly', (tx) =>
      result<SongRecord[]>(tx.objectStore(SONGS).getAll()),
    );
    return records
      .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  loadSong(id: string): Promise<unknown> {
    return this.run([SONGS], 'readonly', async (tx) => {
      const record = await result<SongRecord | undefined>(tx.objectStore(SONGS).get(id));
      return record?.doc ?? null;
    });
  }

  saveSong(song: SongDoc): Promise<void> {
    const { id, name, updatedAt } = song;
    const takeIds = song.takes.map((take) => take.id);
    const record: SongRecord = { id, name, updatedAt, takeIds, doc: song };
    return this.run(ALL, 'readwrite', async (tx) => {
      const songs = tx.objectStore(SONGS);
      const before = await result<SongRecord | undefined>(songs.get(id));
      await result(songs.put(record));
      const dropped = before?.takeIds.filter((takeId) => !takeIds.includes(takeId)) ?? [];
      await eraseUnlisted(tx, dropped);
    });
  }

  deleteSong(id: string): Promise<void> {
    return this.run(ALL, 'readwrite', async (tx) => {
      const songs = tx.objectStore(SONGS);
      const before = await result<SongRecord | undefined>(songs.get(id));
      await result(songs.delete(id));
      await eraseUnlisted(tx, before?.takeIds ?? []);
    });
  }

  async beginTake(take: Take, place?: TakePlace): Promise<void> {
    const { session } = this;
    const { id } = take;
    // A try that failed must not stand in the way of another.
    if (this.writes.has(id)) {
      await this.settled(id);
      this.writes.delete(id);
    }
    return this.write(id, () =>
      this.run([TAKES], 'readwrite', async (tx) => {
        const takes = tx.objectStore(TAKES);
        const there = await result<TakeRecord | undefined>(takes.get(id));
        // Our own empty one is this same call, tried again.
        if (there && (there.session !== session || there.pieces > 0)) {
          throw new Error(`Take ${id} is already there`);
        }
        const record: TakeRecord = {
          id,
          take,
          place: place ?? null,
          frames: 0,
          pieces: 0,
          finished: false,
          session,
        };
        await result(takes.put(record));
      }),
    );
  }

  async appendTake(id: string, channels: readonly Float32Array[]): Promise<void> {
    // Copied now: the caller may use its arrays again before this one's turn comes. It also
    // leaves behind the rest of a larger buffer, which would be stored along with a part of it.
    const pieces = cutUp(channels);
    const length = Math.max(0, ...channels.map((channel) => channel.length));
    /** What the take should hold once this is in. Known from the first try. */
    let whole = -1;

    return this.write(id, () =>
      this.run([TAKES, AUDIO], 'readwrite', async (tx) => {
        const takes = tx.objectStore(TAKES);
        const audio = tx.objectStore(AUDIO);
        const record = await result<TakeRecord | undefined>(takes.get(id));
        if (!record) throw new Error(`No take ${id} to add to`);
        checkPiece(channels, record.take.channels);
        // The connection broke after the last try had gone through after all.
        if (record.frames === whole) return;
        whole = record.frames + length;
        let { frames, pieces: count } = record;
        for (const piece of pieces) {
          const value: AudioPiece = { at: frames, channels: piece };
          audio.put(value, [id, count]);
          frames += piece[0]?.length ?? 0;
          count += 1;
        }
        await result(takes.put({ ...record, frames, pieces: count } satisfies TakeRecord));
      }),
    );
  }

  async finishTake(id: string): Promise<void> {
    await this.settled(id);
    await this.run([TAKES], 'readwrite', async (tx) => {
      const takes = tx.objectStore(TAKES);
      const record = await result<TakeRecord | undefined>(takes.get(id));
      if (record) await result(takes.put({ ...record, finished: true } satisfies TakeRecord));
    });
    this.writes.delete(id);
  }

  async discardTake(id: string): Promise<void> {
    await this.settled(id);
    await this.run(ALL, 'readwrite', async (tx) => {
      if (!(await isListed(tx, id))) await eraseTake(tx, id);
    });
    this.writes.delete(id);
  }

  async loadTake(id: string): Promise<{ sampleRate: number; channels: Float32Array[] } | null> {
    await this.settled(id);
    return this.run([TAKES, AUDIO], 'readonly', async (tx) => {
      const record = await result<TakeRecord | undefined>(tx.objectStore(TAKES).get(id));
      if (!record) return null;
      const { sampleRate, channels } = record.take;
      return { sampleRate, channels: await readAudio(tx, id, record, channels) };
    });
  }

  async sounds(): Promise<KeptSound[]> {
    const records = await this.run([SOUNDS], 'readonly', (tx) =>
      result<SoundRecord[]>(tx.objectStore(SOUNDS).getAll()),
    );
    return records.map(soundOf).sort((a, b) => b.createdAt - a.createdAt);
  }

  async keepSound(sound: KeptSound, channels: readonly Float32Array[]): Promise<void> {
    checkSound(sound, channels);
    const { id } = sound;
    const pieces = cutUp(channels);
    const record: SoundRecord = { ...soundOf(sound), pieces: pieces.length };
    let tried = false;
    await this.run([SOUNDS, AUDIO], 'readwrite', async (tx) => {
      const sounds = tx.objectStore(SOUNDS);
      if (await result<SoundRecord | undefined>(sounds.get(id))) {
        // The connection broke after the last try had gone through after all.
        if (tried) return;
        throw new Error(`Sound ${id} is already there`);
      }
      tried = true;
      const audio = tx.objectStore(AUDIO);
      let at = 0;
      pieces.forEach((piece, number) => {
        audio.put({ at, channels: piece } satisfies AudioPiece, [id, number]);
        at += piece[0]?.length ?? 0;
      });
      await result(sounds.put(record));
    });
  }

  renameSound(id: string, name: string): Promise<void> {
    return this.run([SOUNDS], 'readwrite', async (tx) => {
      const sounds = tx.objectStore(SOUNDS);
      const record = await result<SoundRecord | undefined>(sounds.get(id));
      if (record) await result(sounds.put({ ...record, name } satisfies SoundRecord));
    });
  }

  deleteSound(id: string): Promise<void> {
    return this.run([SOUNDS, AUDIO], 'readwrite', async (tx) => {
      eraseAudio(tx, id);
      await result(tx.objectStore(SOUNDS).delete(id));
    });
  }

  loadSound(id: string): Promise<{ sampleRate: number; channels: Float32Array[] } | null> {
    return this.run([SOUNDS, AUDIO], 'readonly', async (tx) => {
      const record = await result<SoundRecord | undefined>(tx.objectStore(SOUNDS).get(id));
      if (!record) return null;
      const { sampleRate, channels } = record;
      return { sampleRate, channels: await readAudio(tx, id, record, channels) };
    });
  }

  async unfinishedTakes(): Promise<UnfinishedTake[]> {
    // Another tab may be recording at this moment. That take is not cut short.
    const live = await liveSessions();
    return this.run([SONGS, TAKES], 'readonly', async (tx) => {
      const found: UnfinishedTake[] = [];
      for (const record of await result<TakeRecord[]>(tx.objectStore(TAKES).getAll())) {
        const { take, place, frames, finished, session } = record;
        if (finished || !place || frames === 0) continue;
        if (session === this.session || live?.has(lockName(session))) continue;
        // Cut short between saving the song and finishing the take: nothing is missing.
        if (await isListed(tx, record.id)) continue;
        found.push({ take: { ...take, frames }, place });
      }
      return found;
    });
  }

  /**
   * Clear up after visits that ended badly. Audio that no song lists is erased,
   * unless it is a recording that can be recovered.
   */
  private async tidy(): Promise<void> {
    const live = await liveSessions();
    // Without a way to ask, another tab may still be busy with it. Leave everything.
    if (!live) return;
    await this.run(ALL, 'readwrite', async (tx) => {
      const takes = tx.objectStore(TAKES);
      for (const record of await result<TakeRecord[]>(takes.getAll())) {
        if (record.session === this.session || live.has(lockName(record.session))) continue;
        if (await isListed(tx, record.id)) {
          if (!record.finished) takes.put({ ...record, finished: true } satisfies TakeRecord);
        } else if (record.finished || !record.place || record.frames === 0) {
          await eraseTake(tx, record.id);
        }
      }
    });
  }

  /** Put a write to a take behind the ones before it. When one of those failed, so does this. */
  private write(id: string, work: () => Promise<void>): Promise<void> {
    const before = this.writes.get(id);
    const next = before ? before.then(work) : work();
    this.writes.set(id, next);
    return next;
  }

  /** Resolves when everything on its way to a take has arrived, or failed. */
  private async settled(id: string): Promise<void> {
    await this.writes.get(id)?.catch(() => {});
  }

  /**
   * Do `work` in one transaction, and resolve once it is safely on the device.
   * iPhones and iPads drop the connection when the app has been in the
   * background: then connect again and try once more. So `work` may run twice.
   */
  private async run<T>(
    stores: string[],
    mode: IDBTransactionMode,
    work: (tx: IDBTransaction) => Promise<T>,
  ): Promise<T> {
    const connection = this.connect();
    try {
      return await transact(await connection, stores, mode, work);
    } catch (error) {
      if (!isDisconnected(error)) throw explain(error);
      // Only the one that failed: another call may have made a new one already.
      this.forget(connection);
    }
    try {
      return await transact(await this.connect(), stores, mode, work);
    } catch (error) {
      throw explain(error);
    }
  }

  private connect(): Promise<IDBDatabase> {
    if (this.connection) return this.connection;
    const connection = openDatabase(() => this.forget(connection));
    this.connection = connection;
    connection.catch(() => this.forget(connection));
    return connection;
  }

  private forget(connection: Promise<IDBDatabase>): void {
    if (this.connection !== connection) return;
    this.connection = null;
    // Closing twice is harmless, and what is still under way is let finish.
    connection.then(
      (db) => db.close(),
      () => {},
    );
  }
}

function openDatabase(onGone: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, VERSION);
    let late = false;
    const giveUp = (reason: Error) => {
      late = true;
      reject(reason);
    };
    let timer = setTimeout(() => giveUp(new Error('The database did not open')), OPEN_TIMEOUT_MS);
    request.onblocked = () => {
      if (late) return;
      clearTimeout(timer);
      timer = setTimeout(() => giveUp(new OldCopyError()), LET_GO_MS);
    };
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      // From whatever is there, a step at a time: what was kept before stays as it is.
      if (oldVersion < 1) {
        const songs = db.createObjectStore(SONGS, { keyPath: 'id' });
        songs.createIndex(BY_TAKE, 'takeIds', { multiEntry: true });
        db.createObjectStore(TAKES, { keyPath: 'id' });
        db.createObjectStore(AUDIO);
      }
      if (oldVersion < 2) db.createObjectStore(SOUNDS, { keyPath: 'id' });
    };
    request.onerror = () => {
      clearTimeout(timer);
      reject(request.error);
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      const db = request.result;
      if (late) {
        db.close();
        return;
      }
      // A newer copy of the app in another tab wants to change the database: make way.
      db.onversionchange = onGone;
      db.onclose = onGone;
      resolve(db);
    };
  });
}

async function transact<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => Promise<T>,
): Promise<T> {
  // 'strict' waits until it is on the disk, not only handed to the system: a recording must
  // survive the battery running out.
  const tx = db.transaction(stores, mode, { durability: 'strict' });
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException('Cut off', 'AbortError'));
  });
  // It is only waited for when the work itself went well.
  done.catch(() => {});
  let value: T;
  try {
    value = await work(tx);
  } catch (error) {
    // Read before aborting. When the transaction failed first, its reason is the real one.
    const reason = tx.error ?? error;
    try {
      tx.abort();
    } catch {
      // Already over.
    }
    throw reason;
  }
  await done;
  return value;
}

function result<T>(request: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  });
}

async function isListed(tx: IDBTransaction, takeId: string): Promise<boolean> {
  return (await result<number>(tx.objectStore(SONGS).index(BY_TAKE).count(takeId))) > 0;
}

/** A sound with its own fields only: not how it lies in the database, nor what else it came with. */
function soundOf(sound: KeptSound): KeptSound {
  const { id, name, kind, createdAt, sampleRate, frames, channels } = sound;
  const { startSec, lengthSec, settings } = sound;
  return {
    ...{ id, name, kind, createdAt, sampleRate, frames, channels },
    ...{ startSec, lengthSec, settings },
  };
}

/** Copies of the samples, in pieces the browser will take. */
function cutUp(channels: readonly Float32Array[]): Float32Array[][] {
  const pieces: Float32Array[][] = [];
  const length = Math.max(0, ...channels.map((channel) => channel.length));
  for (let from = 0; from < length; from += MAX_PIECE_FRAMES) {
    pieces.push(channels.map((channel) => channel.slice(from, from + MAX_PIECE_FRAMES)));
  }
  return pieces;
}

async function readAudio(
  tx: IDBTransaction,
  id: string,
  { frames, pieces }: { readonly frames: number; readonly pieces: number },
  count: number,
): Promise<Float32Array[]> {
  const channels = Array.from({ length: count }, () => new Float32Array(frames));
  const audio = tx.objectStore(AUDIO);
  for (let from = 0; from < pieces; from += READ_AHEAD) {
    const range = IDBKeyRange.bound([id, from], [id, from + READ_AHEAD], false, true);
    for (const piece of await result<AudioPiece[]>(audio.getAll(range))) {
      piece.channels.forEach((samples, i) => channels[i]?.set(samples, piece.at));
    }
  }
  return channels;
}

function eraseAudio(tx: IDBTransaction, id: string): void {
  // An array sorts after every number, so this covers all of the pieces.
  tx.objectStore(AUDIO).delete(IDBKeyRange.bound([id], [id, []]));
}

async function eraseTake(tx: IDBTransaction, id: string): Promise<void> {
  eraseAudio(tx, id);
  await result(tx.objectStore(TAKES).delete(id));
}

/** Erase the finished takes among `ids` that no song lists. */
async function eraseUnlisted(tx: IDBTransaction, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    if (await isListed(tx, id)) continue;
    const record = await result<TakeRecord | undefined>(tx.objectStore(TAKES).get(id));
    if (record?.finished) await eraseTake(tx, id);
  }
}

/** Whether an error means the connection has gone, and not that the work was wrong. */
function isDisconnected(error: unknown): boolean {
  const name = error instanceof Error ? error.name : '';
  return name === 'InvalidStateError' || name === 'AbortError' || name === 'UnknownError';
}

function explain(error: unknown): unknown {
  return error instanceof Error && error.name === 'QuotaExceededError'
    ? new StoreFullError()
    : error;
}

/**
 * Each open store holds a lock of its own for as long as its page lives, and the
 * browser lets go of it however the page ends. That tells a take that was cut
 * short from one being made in another tab.
 */
function lockName(session: string): string {
  return `${DATABASE}.${session}`;
}

async function holdLock(name: string): Promise<void> {
  if (!navigator.locks) return;
  await new Promise<void>((resolve) => {
    navigator.locks
      .request(name, () => {
        resolve();
        return new Promise(() => {});
      })
      // Not allowed here. The store works without.
      .catch(() => resolve());
  });
}

/** The locks held now, or null when this browser cannot say. */
async function liveSessions(): Promise<Set<string> | null> {
  try {
    const { held = [] } = await navigator.locks.query();
    return new Set(held.map((lock) => lock.name ?? ''));
  } catch {
    return null;
  }
}
