import type { SongDoc, Take } from '@/studio/tracks/types';
import type { SongStore, SongSummary, TakePlace, UnfinishedTake } from './song-store-types';

interface StoredTake {
  readonly take: Take;
  readonly place: TakePlace | undefined;
  readonly pieces: Float32Array[][];
  frames: number;
  finished: boolean;
}

/**
 * Keeps songs until the app is closed: for a private window, or a device that
 * will not store anything. The rules are the same as IndexedStore's, so the
 * rest of the app need not know which one it has.
 */
export class MemoryStore implements SongStore {
  readonly lasting = false;
  private readonly docs = new Map<string, SongDoc>();
  private readonly takes = new Map<string, StoredTake>();

  async songs(): Promise<SongSummary[]> {
    return [...this.docs.values()]
      .map(({ id, name, updatedAt }) => ({ id, name, updatedAt }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async loadSong(id: string): Promise<unknown> {
    return this.docs.get(id) ?? null;
  }

  async saveSong(song: SongDoc): Promise<void> {
    const before = this.docs.get(song.id);
    this.docs.set(song.id, song);
    if (before) this.eraseUnlisted(before);
  }

  async deleteSong(id: string): Promise<void> {
    const before = this.docs.get(id);
    this.docs.delete(id);
    if (before) this.eraseUnlisted(before);
  }

  async beginTake(take: Take, place?: TakePlace): Promise<void> {
    if (this.takes.has(take.id)) throw new Error(`Take ${take.id} is already there`);
    this.takes.set(take.id, { take, place, pieces: [], frames: 0, finished: false });
  }

  async appendTake(id: string, channels: readonly Float32Array[]): Promise<void> {
    const stored = this.takes.get(id);
    if (!stored) throw new Error(`No take ${id} to add to`);
    const frames = checkPiece(channels, stored.take.channels);
    if (frames === 0) return;
    stored.pieces.push(channels.map((channel) => channel.slice()));
    stored.frames += frames;
  }

  async finishTake(id: string): Promise<void> {
    const stored = this.takes.get(id);
    if (stored) stored.finished = true;
  }

  async discardTake(id: string): Promise<void> {
    if (!this.isListed(id)) this.takes.delete(id);
  }

  async loadTake(id: string): Promise<{ sampleRate: number; channels: Float32Array[] } | null> {
    const stored = this.takes.get(id);
    if (!stored) return null;
    const channels = Array.from(
      { length: stored.take.channels },
      () => new Float32Array(stored.frames),
    );
    let at = 0;
    for (const piece of stored.pieces) {
      piece.forEach((samples, i) => channels[i]?.set(samples, at));
      at += piece[0]?.length ?? 0;
    }
    return { sampleRate: stored.take.sampleRate, channels };
  }

  /** None ever: every take here began since the store opened. */
  async unfinishedTakes(): Promise<UnfinishedTake[]> {
    return [];
  }

  private isListed(takeId: string): boolean {
    return [...this.docs.values()].some((song) => song.takes.some((take) => take.id === takeId));
  }

  private eraseUnlisted(song: SongDoc): void {
    for (const { id } of song.takes) {
      if (this.takes.get(id)?.finished && !this.isListed(id)) this.takes.delete(id);
    }
  }
}

/** The length of a piece in frames. Throws when its channels do not fit the take. */
export function checkPiece(channels: readonly Float32Array[], expected: number): number {
  const frames = channels[0]?.length ?? 0;
  if (channels.length !== expected || channels.some((channel) => channel.length !== frames)) {
    throw new RangeError(`A piece of this take needs ${expected} channels of the same length`);
  }
  return frames;
}
