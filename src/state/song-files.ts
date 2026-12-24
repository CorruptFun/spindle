/**
 * Getting a song out of the Studio: each track as a file of its own, the whole
 * song as one file and back again, and the song on a turntable.
 */
import { BRAND } from '@/config/brand';
import type { AudioEngine } from '@/engine/AudioEngine';
import type { DeckId } from '@/engine/core/types';
import { renderSong, type SongRender } from '@/engine/tracks/render';
import { renderFinished } from '@/engine/tracks/render-finished';
import { padsRingSec } from '@/engine/tracks/tail';
import type { SongScore } from '@/engine/tracks/types';
import { encodeWav } from '@/lib/wav';
import { zipWriter } from '@/lib/zip';
import { StoreFullError, type SongStore } from '@/library/song-store-types';
import { beatToWrite, type StudioProject } from '@/studio';
import { audibleTracks, freeName, scoreOf, songEnd, type SongDoc } from '@/studio/tracks';
import type { Take, Tracks } from '@/studio/tracks/types';
import { MissingAudioError, packProject, unpackProject } from '@/studio/tracks/project-file';
import { useBooth } from './booth';
import { renderWith } from './master';

const WAIT_TO_OPEN = 'Wait until recording or exporting is over, then open the file.';

export const PROJECT_EXTENSION = '.spindle';

/** Far longer than a file name needs to be, and short enough for every file system. */
const MAX_NAME = 80;
/** Names Windows keeps for itself. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A name that every file system takes. */
export function fileName(name: string): string {
  const tidy = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '-')
    .slice(0, MAX_NAME)
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (tidy === '') return 'Song';
  return RESERVED.test(tidy) ? `${tidy}_` : tidy;
}

/** Hand a file to the browser to save. */
export function download(file: Blob, name: string): void {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Long enough for the slowest browser to have taken it.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Something that takes a while, can say how far it has come, and can be called off. */
export interface Job<T> {
  readonly done: Promise<T>;
  /** 0..1 */
  progress(): number;
  cancel(): void;
}

/** The tracks that are heard and have something in them: each gets a file. */
export function stemTracks(tracks: Tracks, score: SongScore): Tracks {
  const heard = audibleTracks(tracks);
  return tracks.filter(
    ({ id }) =>
      heard.has(id) &&
      (score.events.some((event) => event.stripId === id) ||
        score.notes.some((note) => note.stripId === id) ||
        (score.drumStripId === id && score.hits.length > 0)),
  );
}

/**
 * A zip of 32-bit float WAVs, one for each of `tracks`, rendered one after
 * another. No limiter holds them, so together they are the mix before it.
 */
export function renderStems(
  song: Omit<SongRender, 'limiter'> & { readonly tracks: Tracks },
  render: typeof renderSong = renderSong,
): Job<Blob> {
  const { tracks, ...rest } = song;
  const score: SongScore = { ...song.score, padsRingSec: padsRingSec(song.score, song.kit) };
  let current: Job<unknown> | null = null;
  let finished = 0;
  let cancelled = false;

  const make = async (): Promise<Blob> => {
    const zip = zipWriter();
    for (const [i, track] of tracks.entries()) {
      const job = render({
        ...rest,
        // Every line and every strip stays, so that all the files have the same tail and length.
        score: { ...scoreOf(score, track.id), rides: score.rides },
        limiter: false,
      });
      current = job;
      const channels = await job.done;
      current = null;
      if (cancelled) return new Blob();
      const wav = encodeWav(channels, song.sampleRate, 32);
      const number = String(i + 1).padStart(2, '0');
      zip.add(`${number} ${fileName(track.name)}.wav`, new Uint8Array(wav));
      finished += 1;
    }
    return zip.finish();
  };

  return {
    done: make(),
    progress: () => (finished + (current?.progress() ?? 0)) / Math.max(1, tracks.length),
    cancel: () => {
      cancelled = true;
      current?.cancel();
    },
  };
}

interface Sound {
  readonly sampleRate: number;
  readonly channels: readonly Float32Array[];
}

/** The song as one file, its takes read one at a time. */
function packSong(song: SongDoc, audioOf: (id: string) => Promise<Sound | null>): Job<Blob> {
  let read = 0;
  let cancelled = false;
  const done = packProject(song, async (id) => {
    if (cancelled) throw new Error('Cancelled');
    const sound = await audioOf(id).catch(() => null);
    read += 1;
    return sound;
  });
  return {
    done,
    progress: () => read / Math.max(1, song.takes.length),
    cancel: () => void (cancelled = true),
  };
}

/** The device's file picker, for a song file. null when nothing was chosen. */
function pickProjectFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    // No `accept`: phones that do not know the extension would grey the file out.
    input.hidden = true;
    const finish = (file: File | null): void => {
      input.remove();
      resolve(file);
    };
    input.addEventListener('change', () => finish(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

/** Whether the device has, as far as it can tell, this many bytes to spare. */
async function hasRoom(bytes: number): Promise<boolean> {
  try {
    const { quota, usage = 0 } = (await navigator.storage?.estimate?.()) ?? {};
    return quota === undefined || quota - usage >= bytes;
  } catch {
    return true;
  }
}

/** What the render of a song needs, gathered by the store. */
export interface SoundForRender {
  readonly song: SongDoc;
  readonly project: StudioProject;
  readonly score: SongScore;
  readonly strips: SongRender['strips'];
  readonly buffers: SongRender['buffers'];
  /** What to say, once it is done, about recordings in it that are not changed as their tracks ask. */
  readonly note?: string;
}

/** What these need from the store that holds the open song. */
export interface SongFilesHost {
  engine(): AudioEngine | null;
  store(): SongStore | null;
  song(): SongDoc;
  songNames(): string[];
  beat(): StudioProject;
  notify(message: string): void;
  /** Ready, not recording, and nothing else being made into a file. */
  free(): boolean;
  stopPlaying(): void;
  /** Show what is going on. The result says whether it is still wanted: Cancel says no. */
  begin(what: 'project' | 'deck'): () => boolean;
  end(wanted: () => boolean): void;
  /** Make `job` the one whose progress is shown and which Cancel calls off. */
  follow<T>(job: Job<T>): Promise<T>;
  soundForRender(wanted: () => boolean): Promise<SoundForRender | null>;
  /** A take that is already in memory. */
  takeInMemory(id: string): Sound | null;
  /** The device was full: it has the beginning of this take at most. */
  notStored(id: string): boolean;
  storeTake(take: Take, channels: readonly Float32Array[]): Promise<void>;
  /** After whatever else is being done about songs: opened, copied, deleted. */
  inTurn<T>(work: () => Promise<T>): Promise<T>;
  /** Stop recording and playing, save the open song. False when leaving it would lose something. */
  finishWithSong(): Promise<boolean>;
  settle(): Promise<void>;
  saveAll(): Promise<boolean>;
  /** Save a song that is not the open one, and keep the takes it lists. */
  addSong(song: SongDoc): Promise<boolean>;
  show(song: SongDoc): void;
}

export function songFiles(host: SongFilesHost) {
  async function saveProject(): Promise<boolean> {
    const store = host.store();
    if (!store || !host.free()) return false;
    const wanted = host.begin('project');
    try {
      // A device with no room left is a good reason to save to a file: carry on if this fails.
      await host.saveAll();
      if (!wanted()) return false;
      const song: SongDoc = { ...host.song(), beat: beatToWrite(host.beat()) };
      const job = packSong(
        song,
        // The device's copy, or the one in memory for a take it would not keep.
        async (id) =>
          (host.notStored(id) ? host.takeInMemory(id) : null) ??
          (await store.loadTake(id).catch(() => null)) ??
          host.takeInMemory(id),
      );
      const file = await host.follow(job);
      if (!wanted()) return false;
      // As plain bytes: some phones rename a file that says it is a zip.
      download(
        new Blob([file], { type: 'application/octet-stream' }),
        `${fileName(song.name)}${PROJECT_EXTENSION}`,
      );
      return true;
    } catch (error) {
      if (wanted()) {
        host.notify(
          error instanceof MissingAudioError
            ? `“${error.takeName}” could not be read from this device, so no file was saved. Delete its clip and the recording, then try again.`
            : 'The song could not be saved as a file. It may need more memory than this device has free.',
        );
      }
      return false;
    } finally {
      host.end(wanted);
    }
  }

  async function openProject(given?: File): Promise<boolean> {
    if (!host.free()) {
      host.notify(WAIT_TO_OPEN);
      return false;
    }
    // Before anything is waited for: browsers only open the picker straight from a press.
    const file = given ?? (await pickProjectFile());
    return file ? host.inTurn(() => openFile(file)) : false;
  }

  async function openFile(file: File): Promise<boolean> {
    const store = host.store();
    if (!store) return false;
    if (!host.free()) {
      // It was, when the file was chosen.
      host.notify(WAIT_TO_OPEN);
      return false;
    }
    const wanted = host.begin('project');
    const stored: string[] = [];
    let added = false;
    try {
      let bytes: Uint8Array;
      try {
        bytes = new Uint8Array(await file.arrayBuffer());
      } catch {
        host.notify('That file could not be read. Try choosing it again.');
        return false;
      }
      const opened = unpackProject(bytes);
      if (!wanted()) return false;
      if (!opened) {
        host.notify(
          `That file is not a ${BRAND.name} song, or it is damaged. Choose a ${PROJECT_EXTENSION} file.`,
        );
        return false;
      }
      const size = [...opened.audio.values()].reduce(
        (sum, { channels }) => sum + channels.length * (channels[0]?.length ?? 0) * 4,
        0,
      );
      if (store.lasting && !(await hasRoom(size))) throw new StoreFullError();
      if (!wanted() || !(await host.finishWithSong())) return false;

      for (const take of opened.song.takes) {
        const sound = opened.audio.get(take.id);
        if (!sound || !wanted()) return false;
        await host.storeTake(take, sound.channels);
        stored.push(take.id);
      }
      if (!wanted()) return false;
      const song: SongDoc = {
        ...opened.song,
        name: freeName(opened.song.name, host.songNames()),
        updatedAt: Date.now(),
      };
      // In the library before it is shown, so that a full device leaves the old song open.
      if (!(await host.addSong(song))) throw new StoreFullError();
      added = true;
      // The open song may have been touched while this was going on.
      await host.settle();
      if (!(await host.saveAll())) {
        host.notify(
          `“${song.name}” is in your songs. The song that was open is not saved, so it is still here.`,
        );
        return false;
      }
      if (!wanted()) {
        host.notify(`“${song.name}” was not opened. It is in your songs.`);
        return false;
      }
      host.show(song);
      host.notify(`“${song.name}” is open.`);
      return true;
    } catch (error) {
      if (wanted()) {
        host.notify(
          error instanceof StoreFullError
            ? 'There is not enough room on this device for that song. Delete a song or free some space, then try again.'
            : 'That song could not be opened. It may need more memory than this device has free.',
        );
      }
      return false;
    } finally {
      if (!added) {
        for (const id of stored) await store.discardTake(id).catch(() => undefined);
      }
      host.end(wanted);
    }
  }

  async function sendToDeck(deck: DeckId): Promise<boolean> {
    const engine = host.engine();
    if (!engine || !host.free()) return false;
    if (songEnd(host.song().tracks, host.beat().bpm) === 0) {
      host.notify('There is nothing in the song to put on a deck yet.');
      return false;
    }
    host.stopPlaying();
    const wanted = host.begin('deck');
    try {
      const sound = await host.soundForRender(wanted);
      if (!sound) return false;
      const { song, project } = sound;
      const sampleRate = engine.context.sampleRate;
      const { channels } = await host.follow(renderWith(sound, sampleRate, renderFinished));
      if (!wanted()) return false;
      const ref = { source: 'local', id: `studio:${song.id}:${Date.now()}` } as const;
      await useBooth.getState().putOnDeck(deck, {
        meta: {
          ref,
          title: song.name,
          artist: 'Studio',
          durationSec: (channels[0]?.length ?? 0) / sampleRate,
          bpm: project.bpm,
        },
        // Copies: the deck takes them for its own.
        audio: { sampleRate, channels: channels.map((samples) => samples.slice()) },
        loop: false,
      });
      // Something else may have been put on it meanwhile, or it could not be: that has been said.
      if (useBooth.getState().tracks[deck]?.ref.id !== ref.id) return false;
      const note = sound.note ? ` In it, ${sound.note}` : '';
      host.notify(`“${song.name}” is on deck ${deck}, in Decks. Press play there.${note}`);
      return true;
    } catch {
      if (wanted()) {
        host.notify(
          'The song could not be put on a deck. It may need more memory than this device has free.',
        );
      }
      return false;
    } finally {
      host.end(wanted);
    }
  }

  return { saveProject, openProject, sendToDeck };
}
