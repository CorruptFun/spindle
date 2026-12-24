import { guessRoot } from '@/analysis/root';
import type { AudioEngine } from '@/engine/AudioEngine';
import type { PcmAudio } from '@/engine/core/types';
import { StoreFullError, type KeptSound, type SongStore } from '@/library/song-store-types';
import { cutPadAside } from '@/studio/pad-work';
import { normalizePad } from '@/studio/pads';
import {
  addNoteTrack,
  addSampleTrack,
  newId,
  partOfTake,
  PLAIN_ROOT,
  takeSeconds,
  type SongDoc,
  type Take,
  type Tracks,
} from '@/studio/tracks';
import type { OwnPad, StudioProject } from '@/studio/types';
import type { PadDesk } from './pads';

/** What these need from the store that holds the open song. */
export interface SongSoundsHost {
  engine(): AudioEngine | null;
  store(): SongStore | null;
  song(): SongDoc;
  beat(): StudioProject;
  notify(message: string): void;
  ready(): boolean;
  recording(): boolean;
  desk: Pick<PadDesk, 'audioOf' | 'loadAudio' | 'holds' | 'roomSec' | 'addTake' | 'save'>;
  /** A sound is on its way to a pad. */
  deskBusy(): boolean;
  /** Have the app wait for this before it goes to a new version of itself. */
  hold<T>(work: Promise<T>): Promise<T>;
  /** Take a recording that nothing uses out of the song, and off the device. */
  dropTake(takeId: string): void;
  /** One edit of the song, to be undone as one. */
  change(tracks: Tracks): boolean;
  selectTrack(trackId: string): void;
  tooMuchAudio: string;
}

export interface KeptAudio {
  readonly sound: KeptSound;
  readonly audio: PcmAudio;
  /** The song it was wanted for. */
  readonly songId: string;
}

/** What the sounds kept for every song need of the open one. See state/sounds. */
export interface SoundDesk {
  engine: () => AudioEngine | null;
  store: () => SongStore | null;
  /** Hear about it when the device's sounds are there to be read. */
  onStore: (listener: () => void) => void;
  /**
   * Do something with the open song's recordings. Only one thing at a time, and
   * not into a song that is being recorded: false then, or when it did not
   * work, and the person has been told.
   */
  work: (task: () => Promise<boolean>) => Promise<boolean>;
  /** Such a thing is going on. */
  busy: () => boolean;
  /** A sound that is kept, with its audio. Null when it cannot be read, which has been said. */
  fetch: (soundId: string) => Promise<KeptAudio | null>;
  /**
   * The same as a sound of the open song: its audio is copied into it, unless
   * it is there already. Null when it could not be, which has been said.
   */
  copyIn: (kept: KeptAudio) => Promise<OwnPad | null>;
  /** A recording of the open song, to be read. Null when it cannot be, which has been said. */
  read: (takeId: string) => Promise<{ take: Take; audio: PcmAudio } | null>;
  /** Write the song down with what was added to it. */
  save: () => Promise<void>;
}

const NOT_READY = 'The songs on this device are still being read. Try again in a moment.';
const RECORDING = 'The song is being recorded. Stop that first.';
/** Two sounds could be meant for one pad, and the later one would take the place of the other. */
export const NOT_YET = 'Another sound is still on its way. Try again in a moment.';
const NO_ROOM = 'That is as many tracks as a song can have. Remove one, then try again.';
const LEFT =
  'The sound was not added, because another song was opened meanwhile. Choose it again to have it in this one.';
const KIT_SOUND =
  'That is a sound of the kit, not one of your own. Record one on the pad, or choose a file for it, first.';

/** A sound that is kept, as it would be on a pad that plays this take. */
export function padOf(kept: KeptSound, takeId: string): OwnPad {
  const { name, startSec, lengthSec, settings } = kept;
  const sound = { ...settings, takeId, name, startSec, lengthSec };
  return normalizePad(sound) ?? sound;
}

/** Whether a take is a copy of a sound. No two recordings are begun in the same moment and as long to the sample. */
function isCopy(take: Take, sound: KeptSound): boolean {
  return (
    take.createdAt === sound.createdAt &&
    take.frames === sound.frames &&
    take.sampleRate === sound.sampleRate &&
    take.channels === sound.channels
  );
}

/** The key a sound is at, to the cent. */
export async function rootOf(sound: OwnPad, audio: PcmAudio): Promise<number> {
  try {
    const plain: OwnPad = { ...sound, mode: 'once', fitBeats: null };
    const { channels, sampleRate } = (await cutPadAside(plain, audio, audio.sampleRate)).audio;
    const root = guessRoot(channels, sampleRate);
    return root === null ? PLAIN_ROOT : Math.round(root * 100) / 100;
  } catch {
    return PLAIN_ROOT;
  }
}

/** Sounds on their way into the open song, and what of it becomes an instrument. */
export function songSounds(host: SongSoundsHost) {
  const { desk } = host;
  const listeners = new Set<() => void>();
  let busy = false;

  const work: SoundDesk['work'] = async (task) => {
    if (busy) return false;
    if (!host.ready() || host.recording() || host.deskBusy()) {
      host.notify(!host.ready() ? NOT_READY : host.recording() ? RECORDING : NOT_YET);
      return false;
    }
    busy = true;
    try {
      return await host.hold(task());
    } finally {
      busy = false;
    }
  };

  /** Whether the song can hold a take as well. What it holds already costs nothing more. */
  const fits = (take: Take): boolean => {
    if (desk.holds(take.id) || takeSeconds(take) * take.channels <= desk.roomSec()) return true;
    host.notify(host.tooMuchAudio);
    return false;
  };

  const read: SoundDesk['read'] = async (takeId) => {
    const song = host.song();
    const take = song.takes.find((each) => each.id === takeId);
    if (!take || !fits(take)) return null;
    const there = await desk.loadAudio(takeId);
    if (host.song().id !== song.id) {
      host.notify(LEFT);
      return null;
    }
    const audio = there ? desk.audioOf(takeId) : null;
    if (!audio) host.notify(`“${take.name}” could not be read from this device.`);
    return audio && { take, audio };
  };

  const fetch: SoundDesk['fetch'] = async (soundId) => {
    const songId = host.song().id;
    let name = 'That sound';
    try {
      const store = host.store();
      const sound = (await store?.sounds())?.find(({ id }) => id === soundId);
      if (!store || !sound) {
        host.notify('That sound is not on this device any more.');
        return null;
      }
      name = `“${sound.name}”`;
      const audio = await store.loadSound(soundId);
      if (audio?.channels[0]?.length) return { sound, audio, songId };
    } catch (error) {
      console.warn('A sound could not be read:', error);
    }
    host.notify(`${name} could not be read from this device.`);
    return null;
  };

  const copyIn: SoundDesk['copyIn'] = async ({ sound, audio, songId }) => {
    const left = (): boolean => host.song().id !== songId;
    const copy = host.song().takes.find((take) => isCopy(take, sound));
    if (copy && !left()) {
      if (!fits(copy)) return null;
      const there = await desk.loadAudio(copy.id);
      if (!left() && there) return padOf(sound, copy.id);
    }
    const { name, kind, sampleRate, frames, channels, createdAt } = sound;
    const take: Take = { id: newId(), name, kind, sampleRate, frames, channels, createdAt };
    if (!left() && !fits(take)) return null;
    try {
      if (!left() && (await desk.addTake(take, audio.channels))) return padOf(sound, take.id);
      host.notify(LEFT);
    } catch (error) {
      host.notify(
        error instanceof StoreFullError
          ? `There is no room left on this device. “${name}” was not added to the song.`
          : `“${name}” could not be added to the song. Try again.`,
      );
    }
    return null;
  };

  const isFull = (): boolean => {
    const { tracks } = host.song();
    if (addNoteTrack(tracks) !== tracks) return false;
    host.notify(NO_ROOM);
    return true;
  };

  /** A track of its own for a sound of the song. */
  const makeTrack = (sound: OwnPad, rootMidi: number): boolean => {
    if (host.recording()) {
      host.notify(RECORDING);
      return false;
    }
    if (isFull()) return false;
    const { tracks, takes } = host.song();
    const next = addSampleTrack(tracks, { sound, rootMidi }, takes);
    if (!host.change(next)) return false;
    host.selectTrack(next.at(-1)!.id);
    return true;
  };

  /** The same for one that has been read. */
  const play = async (sound: OwnPad, audio: PcmAudio): Promise<boolean> => {
    const songId = host.song().id;
    const rootMidi = await rootOf(sound, audio);
    if (host.song().id === songId) return makeTrack(sound, rootMidi);
    host.notify(LEFT);
    return false;
  };

  return {
    /** The library is there, or another one is. */
    storeChanged(): void {
      for (const listener of listeners) listener();
    },

    desk: {
      engine: () => host.engine(),
      store: () => host.store(),
      onStore: (listener) => void listeners.add(listener),
      work,
      busy: () => busy,
      fetch,
      copyIn,
      read,
      save: () => desk.save(),
    } satisfies SoundDesk,

    padToInstrument: (pad: number): Promise<boolean> =>
      work(async () => {
        if (isFull()) return false;
        const own = host.beat().pads?.[pad];
        if (!own) host.notify(KIT_SOUND);
        const found = own && (await read(own.takeId));
        return found ? play(own, found.audio) : false;
      }),

    soundToInstrument: (soundId: string): Promise<boolean> =>
      work(async () => {
        if (isFull()) return false;
        const found = await fetch(soundId);
        if (!found) return false;
        // Before it is copied: then nothing has to be waited for between the copy and its track.
        const rootMidi = await rootOf(padOf(found.sound, soundId), found.audio);
        const before = host.song().takes;
        const sound = await copyIn(found);
        if (!sound) return false;
        const made = makeTrack(sound, rootMidi);
        // Not a copy that nobody plays.
        if (!made && !before.some(({ id }) => id === sound.takeId)) host.dropTake(sound.takeId);
        if (made) await desk.save();
        return made;
      }),

    takeToInstrument: (
      takeId: string,
      startSec?: number,
      lengthSec?: number,
      name?: string,
    ): Promise<boolean> =>
      work(async () => {
        if (isFull()) return false;
        const found = await read(takeId);
        if (!found) return false;
        const { take, audio } = found;
        const from = startSec ?? take.startSec ?? 0;
        const sound = partOfTake(take, audio, from, lengthSec ?? takeSeconds(take) - from, name);
        return play(sound, audio);
      }),
  };
}
