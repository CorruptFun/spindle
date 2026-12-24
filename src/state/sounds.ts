import { create } from 'zustand';
import type { PcmAudio } from '@/engine/core/types';
import { PAD_COUNT } from '@/engine/sampler/types';
import { StoreFullError, type KeptSound } from '@/library/song-store-types';
import { cutPadAside } from '@/studio/pad-work';
import { MAX_PAD_SEC, PAD_MARGIN_SEC } from '@/studio/pads';
import { freeName, newId, partOfTake, takeSeconds, tidyName, type Take } from '@/studio/tracks';
import type { OwnPad } from '@/studio/types';
import { useBooth } from './booth';
import { usePads } from './pads';
import { padOf } from './song-sounds';
import { useStudio } from './studio';
import { soundDesk, useTracks } from './tracks';

export interface SoundsState {
  /** Newest first. */
  list: readonly KeptSound[];
  /** A sound is being kept, or copied into the song. */
  busy: boolean;
  /** The one that is being heard, by id. */
  hearing: string | null;

  /** Keep the sound of a pad for every song. Resolves to whether it is kept, as the others do. */
  keepPad: (pad: number) => Promise<boolean>;
  /** The same for a stretch of a recording, from the first sound in it. */
  keepTake: (
    takeId: string,
    startSec: number,
    lengthSec: number,
    name?: string,
  ) => Promise<boolean>;
  /** The song gets a copy, so that it needs nothing from here. For a track of its own: useTracks.soundToInstrument. */
  putOnPad: (soundId: string, pad: number) => Promise<boolean>;
  rename: (soundId: string, name: string) => Promise<void>;
  /** Songs that use it have their own copy. */
  remove: (soundId: string) => Promise<void>;
  /** Hear a sound by itself, or stop it. */
  hear: (soundId: string) => Promise<void>;
  stop: () => void;
}

const KIT_SOUND =
  'That is a sound of the kit, which every song has. Only sounds of your own can be kept.';
/** One that goes round is heard often enough to tell how it does. */
const ROUNDS = 2;

const notify = (message: string): void => useBooth.getState().notify(message);

/** The part of a recording that a sound plays, with the little around it that a loop needs, and how it is played. */
function cutOut(sound: OwnPad, { channels, sampleRate }: PcmAudio) {
  const from = Math.max(0, Math.round((sound.startSec - PAD_MARGIN_SEC) * sampleRate));
  const to = Math.round((sound.startSec + sound.lengthSec + PAD_MARGIN_SEC) * sampleRate);
  const { semitones, level, mode, reverse, fitBeats } = sound;
  return {
    part: channels.map((samples) => samples.slice(from, to)),
    startSec: sound.startSec - from / sampleRate,
    lengthSec: sound.lengthSec,
    // What it silences is a matter of the pads around it, and those are another song's.
    settings: { semitones, level, mode, reverse, fitBeats, group: 0 },
  };
}

/**
 * The sounds kept outside any song, for all of them. A song that uses one has a
 * copy: whatever becomes of the sound here, the song still plays.
 */
export const useSounds = create<SoundsState>()((set, get) => {
  let source: AudioBufferSourceNode | null = null;
  /** Counts up whenever what is being heard changes. */
  let turn = 0;

  const refresh = async (): Promise<void> => {
    const store = soundDesk().store();
    try {
      const list = (await store?.sounds()) ?? [];
      if (soundDesk().store() === store) set({ list });
    } catch (error) {
      console.warn('The sounds on this device could not be read:', error);
    }
  };

  const work = async (task: () => Promise<boolean>): Promise<boolean> =>
    soundDesk().work(async () => {
      set({ busy: true });
      try {
        return await task();
      } finally {
        set({ busy: false });
      }
    });

  const keep = async (sound: OwnPad, take: Take, audio: PcmAudio): Promise<boolean> => {
    const store = soundDesk().store();
    if (!store) return false;
    const { part, startSec, lengthSec, settings } = cutOut(sound, audio);
    if (!part[0]?.length) {
      notify(`There is nothing to be heard in “${sound.name}”. Choose another part of it.`);
      return false;
    }
    const kept: KeptSound = {
      id: newId(),
      name: freeName(
        sound.name,
        get().list.map(({ name }) => name),
      ),
      kind: take.kind,
      sampleRate: audio.sampleRate,
      frames: part[0].length,
      channels: part.length === 2 ? 2 : 1,
      createdAt: Date.now(),
      startSec,
      lengthSec,
      settings,
    };
    try {
      await store.keepSound(kept, part);
    } catch (error) {
      notify(
        error instanceof StoreFullError
          ? `There is no room left on this device. “${kept.name}” was not kept.`
          : `“${kept.name}” could not be kept. Try again.`,
      );
      return false;
    }
    await refresh();
    notify(
      store.lasting
        ? `“${kept.name}” is kept, for all your songs.`
        : `“${kept.name}” is there for all your songs until the app is closed: nothing made now is kept on this device. To keep it, put it on a pad and save that song as a file.`,
    );
    return true;
  };

  soundDesk().onStore(() => {
    get().stop();
    void refresh();
  });
  if (soundDesk().store()) void refresh();

  // Not into a microphone that is listening.
  useTracks.subscribe((now, before) => {
    if (now.recording !== before.recording && now.recording !== 'off') get().stop();
  });

  return {
    list: [],
    busy: false,
    hearing: null,

    keepPad: (pad) =>
      work(async () => {
        const own = useStudio.getState().project.pads?.[pad];
        if (!own) notify(KIT_SOUND);
        const found = own && (await soundDesk().read(own.takeId));
        return found ? keep(own, found.take, found.audio) : false;
      }),

    keepTake: (takeId, startSec, lengthSec, name) =>
      work(async () => {
        const found = await soundDesk().read(takeId);
        if (!found) return false;
        const { take, audio } = found;
        const sound = partOfTake(take, audio, startSec, lengthSec, name);
        const cut = Math.min(startSec + lengthSec, takeSeconds(take)) - sound.startSec;
        const kept = await keep(sound, take, audio);
        if (kept && cut > sound.lengthSec + 0.01) {
          notify(
            `Only the first ${MAX_PAD_SEC} seconds of “${sound.name}” are kept, the most a sound can have. Choose a shorter part to keep another.`,
          );
        }
        return kept;
      }),

    putOnPad: (soundId, pad) =>
      work(async () => {
        if (!Number.isInteger(pad) || pad < 0 || pad >= PAD_COUNT) return false;
        const desk = soundDesk();
        const found = await desk.fetch(soundId);
        const sound = found && (await desk.copyIn(found));
        if (!sound) return false;
        useStudio.getState().setPad(pad, sound);
        void usePads.getState().hearPad(pad);
        await desk.save();
        return true;
      }),

    async rename(soundId, name) {
      const tidy = tidyName(name);
      if (tidy === null) return;
      try {
        await soundDesk().store()?.renameSound(soundId, tidy);
      } catch {
        notify('That sound could not be renamed. Try again.');
      }
      await refresh();
    },

    async remove(soundId) {
      if (get().hearing === soundId) get().stop();
      try {
        await soundDesk().store()?.deleteSound(soundId);
      } catch {
        notify('That sound could not be deleted. Try again.');
      }
      await refresh();
    },

    async hear(soundId) {
      const again = get().hearing === soundId;
      get().stop();
      const engine = soundDesk().engine();
      if (again || !engine || useTracks.getState().recording !== 'off') return;
      const mine = turn;
      set({ hearing: soundId });
      // Before anything is waited for: browsers only let sound begin from a press.
      void engine.resume();
      const found = await soundDesk().fetch(soundId);
      if (turn !== mine) return;
      if (!found) {
        get().stop();
        return;
      }
      const { context, mixer } = engine;
      const plain: OwnPad = { ...padOf(found.sound, soundId), fitBeats: null };
      const made = await cutPadAside(plain, found.audio, context.sampleRate).catch(() => null);
      if (turn !== mine) return;
      if (!made) {
        notify(`“${found.sound.name}” could not be played. Try again.`);
        get().stop();
        return;
      }
      const { channels, sampleRate } = made.audio;
      const length = channels[0]!.length;
      const buffer = new AudioBuffer({ length, numberOfChannels: channels.length, sampleRate });
      channels.forEach((samples, channel) => buffer.getChannelData(channel).set(samples));
      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = plain.mode === 'loop';
      source.connect(mixer.songInput);
      source.onended = () => {
        if (turn === mine) get().stop();
      };
      source.start();
      if (source.loop) source.stop(context.currentTime + (ROUNDS * length) / sampleRate);
    },

    stop() {
      turn += 1;
      if (source) {
        source.onended = null;
        source.stop();
        source.disconnect();
        source = null;
      }
      if (get().hearing !== null) set({ hearing: null });
    },
  };
});

// Development only: reach the sounds from the browser console as `__sounds`.
if (import.meta.env.DEV) {
  Object.assign(globalThis, { __sounds: useSounds });
}
