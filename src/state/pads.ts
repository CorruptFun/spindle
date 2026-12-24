import { create } from 'zustand';
import type { DetailPeaks } from '@/analysis/peaks';
import type { PcmAudio } from '@/engine/core/types';
import type { CaptureChunk } from '@/engine/recorder/types';
import { BANK_SIZE, PAD_COUNT } from '@/engine/sampler/types';
import { clamp } from '@/lib/audio-math';
import { StoreFullError } from '@/library/song-store-types';
import { pickAudioFiles } from '@/sources/local';
import { TrackLoadError } from '@/sources/types';
import { KITS } from '@/studio';
import { chop, freeGroup, tidyCuts, type ChopSource } from '@/studio/chop';
import { MAX_PAD_SEC, MIN_PAD_SEC, nextFreePad, soundEnd, soundStart } from '@/studio/pads';
import { findClip, freeName, isAudioClip, newId, takeSeconds, type Take } from '@/studio/tracks';
import { PLAIN_PAD, type OwnPad } from '@/studio/types';
import { useBooth } from './booth';
import { missingPads, onPadSounds, padSettled } from './pad-sounds';
import { useStudio } from './studio';
import { NOT_YET } from './song-sounds';
import { importProblem, padDesk, soundDesk, TOO_MUCH_AUDIO, useTracks } from './tracks';

type Audio = readonly Float32Array[];

/** What a sound for a pad needs of the open song: its takes, where they are kept, and its microphone. */
export interface PadDesk {
  /** A take of the open song, once it is in memory. */
  audioOf: (takeId: string) => PcmAudio | null;
  /** Bring a take in from the device. Resolves to whether it is there. */
  loadAudio: (takeId: string) => Promise<boolean>;
  /** Whether a take is held for the song already, and so counted for what it can hold. */
  holds: (takeId: string) => boolean;
  /** How much more the song can hold, in seconds of mono. */
  roomSec: () => number;
  /** A sound file as a take, not kept anywhere yet. */
  readFile: (file: File) => Promise<{ take: Take; channels: Audio }>;
  /** Keep a whole take on the device and in the song. False when another song was opened meanwhile. */
  addTake: (take: Take, channels: Audio) => Promise<boolean>;
  /** Have a take that the device refused in the song all the same, as long as the app is open. */
  holdTake: (take: Take, channels: Audio) => void;
  save: () => Promise<void>;
  /**
   * Have the microphone, with everything quiet. Resolves to the sample rate it
   * is heard at, or to null when it cannot be had, which the person has been
   * told. `finish` is called when the recording has to end: the song is closed,
   * the microphone is gone, a call comes in.
   */
  openLine: (finish: () => Promise<void>) => Promise<number | null>;
  startCapture: (onChunk: (chunk: CaptureChunk) => void) => void;
  /** Resolves when all that was heard has been handed over. */
  closeLine: () => Promise<void>;
  /** The recording is over and put away. */
  release: () => void;
}

export interface PadsState {
  /** The pad a sound is being recorded for. */
  recordingPad: number | null;
  /** Pads whose own sound is not there to be played yet, or could not be read: they have the kit's. */
  missing: ReadonlySet<number>;
  /** The pad a file or a recording is being read for. */
  busyPad: number | null;
  /** Asks for the microphone. Stops by itself after MAX_PAD_SEC. */
  recordPad: (pad: number) => Promise<void>;
  /**
   * Record onto the next free pad of the person's own banks, from the one being
   * shown on. Its bank is shown when the sound is there. Ends as recordPad does.
   */
  samplePad: () => Promise<void>;
  stopRecordingPad: () => Promise<void>;
  /** Stop, and throw away what was heard. */
  cancelRecordingPad: () => Promise<void>;
  /** Asks for a file when none is given. */
  importPad: (pad: number, file?: File) => Promise<void>;
  /** A stretch of a recording of the song, from the first sound in it. */
  padFromTake: (
    pad: number,
    takeId: string,
    startSec: number,
    lengthSec: number,
    name?: string,
  ) => Promise<void>;
  clipToPad: (clipId: string, pad: number) => Promise<void>;
  /**
   * Put the parts of a sound between the cuts on one pad after another, and
   * show the first. Cuts are seconds into its recording, one more than there
   * are parts. Whatever is on those pads is replaced: ask first.
   */
  chopToPads: (source: ChopSource, cuts: readonly number[], firstPad: number) => Promise<void>;
  /** A pad's own sound with its settings on another pad. What was there comes here in its place. */
  movePad: (from: number, to: number) => void;
  /** The same sound on another pad as well, without going there. Whatever is there is replaced: ask first. */
  copyPad: (from: number, to: number) => void;
  /** Heard as soon as it settles. */
  changePad: (pad: number, change: Partial<Omit<OwnPad, 'takeId'>>) => void;
  /** Back to the kit's sound. The recording stays with the song. */
  clearPad: (pad: number) => void;
  hearPad: (pad: number) => Promise<void>;

  /** The recording a pad's sound is cut from, for drawing and trimming. */
  peaksOf: (pad: number) => DetailPeaks | null;
  /** Frame-loop readers: never put these in React state. */
  readInputLevel: () => number;
  /** How long the recording for a pad is by now, in seconds. */
  readRecorded: () => number;
}

/** A knob being turned is heard once it has been still for this long. */
const HEAR_AFTER_MS = 150;
/** Quieter than this everywhere is a microphone that heard nothing. */
const HEARD_LEVEL = 0.002;

/** What is turned, dragged or typed: changes of one of these in a row are one step for Undo. */
const TURNED: readonly string[] = ['name', 'startSec', 'lengthSec', 'semitones', 'level'];

const NOT_READY = 'The songs on this device are still being read. Try again in a moment.';

const NO_ROOM_FOR_IT =
  'There is no room left on this device. The sound is on its pad but not kept: it is gone when the app closes. Delete a song you do not need and it is kept, or save this one as a file, in Songs.';
const NOT_WRITTEN =
  'That sound could not be saved on this device. It is on its pad, but gone when the app closes. Save the song as a file, in Songs, before that.';

interface Recording {
  readonly pad: number;
  /** Go to the pad when its sound is there: it was not chosen by the person. */
  readonly show: boolean;
  readonly maxSec: number;
  readonly chunks: CaptureChunk[];
  frames: number;
  sampleRate: number;
  /** On the page's clock. Null while the browser is asking for the microphone. */
  startedAt: number | null;
  finishing: Promise<void> | null;
  /** Nobody wants it: nothing of it is kept. */
  dropped: boolean;
}

let current: Recording | null = null;
let hearTimer: ReturnType<typeof setTimeout> | undefined;

const notify = (message: string): void => useBooth.getState().notify(message);
const isPad = (pad: number): boolean => Number.isInteger(pad) && pad >= 0 && pad < PAD_COUNT;
const takeOf = (takeId: string): Take | undefined =>
  useTracks.getState().song.takes.find((each) => each.id === takeId);
const ownPad = (pad: number): OwnPad | null => useStudio.getState().project.pads?.[pad] ?? null;

function isHeard(channels: Audio): boolean {
  return channels.some((samples) => samples.some((v) => Math.abs(v) >= HEARD_LEVEL));
}

function whole({ chunks, frames, maxSec, sampleRate }: Recording): Float32Array {
  const samples = new Float32Array(Math.min(frames, Math.round(maxSec * sampleRate)));
  let at = 0;
  for (const chunk of chunks) {
    samples.set(chunk.samples.subarray(0, samples.length - at), at);
    at = Math.min(samples.length, at + chunk.samples.length);
  }
  return samples;
}

/** "My kick", after what the kit has there. In the banks where it has nothing, "Sound", "Sound 2". */
function nameFor(pad: number): string {
  const { kitId, pads } = useStudio.getState().project;
  if (pad >= BANK_SIZE) {
    const names = pads?.flatMap((own) => (own ? [own.name] : [])) ?? [];
    return freeName('Sound', names);
  }
  const kit = KITS.find((known) => known.id === kitId) ?? KITS[0]!;
  return `My ${kit.pads[pad]!.name.toLowerCase()}`;
}

/**
 * The person's own sounds on the pads: recorded, taken from a file or cut from
 * a recording of the song. Each is a take of the song that is open, and how it
 * is cut is kept with the beat. What the pads then play is up to pad-sounds.
 */
export const usePads = create<PadsState>()((set, get) => {
  /** A recording of the open song, brought into memory for a pad. Null when it cannot be had, which the person has been told. */
  const audioFor = async (take: Take, pad: number): Promise<PcmAudio | null> => {
    const desk = padDesk();
    const songId = useTracks.getState().song.id;
    if (!desk.holds(take.id) && takeSeconds(take) * take.channels > desk.roomSec()) {
      notify(TOO_MUCH_AUDIO);
      return null;
    }
    set({ busyPad: pad });
    const there = await desk.loadAudio(take.id);
    set({ busyPad: null });
    if (useTracks.getState().song.id !== songId) return null;
    const audio = there ? desk.audioOf(take.id) : null;
    if (!audio) notify('That recording could not be read from this device.');
    return audio;
  };

  /** Nothing is being put on a pad just now, and it can be. */
  const free = (): boolean => {
    if (current || get().busyPad !== null) return false;
    const { ready, recording } = useTracks.getState();
    if (!ready) notify(NOT_READY);
    else if (recording !== 'off') notify('The song is being recorded. Stop that first.');
    else if (soundDesk().busy()) notify(NOT_YET);
    else return true;
    return false;
  };

  const put = (
    pad: number,
    sound: Pick<OwnPad, 'takeId' | 'name' | 'startSec' | 'lengthSec'>,
  ): void => {
    useStudio.getState().setPad(pad, { ...PLAIN_PAD, ...sound });
    void get().hearPad(pad);
  };

  const finish = async (mine: Recording): Promise<void> => {
    const desk = padDesk();
    try {
      await desk.closeLine();
      if (mine.startedAt === null || mine.dropped) return;
      const songId = useTracks.getState().song.id;
      const { sampleRate } = mine;
      const samples = whole(mine);
      if (!isHeard([samples])) {
        notify('Nothing was heard. Check the microphone, and try again closer to it.');
        return;
      }
      const name = nameFor(mine.pad);
      const names = useTracks.getState().song.takes.map((take) => take.name);
      const take: Take = {
        id: newId(),
        name: freeName(name, names),
        kind: 'recording',
        sampleRate,
        frames: samples.length,
        channels: 1,
        createdAt: Date.now(),
      };
      let problem: string | null = null;
      try {
        if (!(await desk.addTake(take, [samples]))) return;
      } catch (error) {
        if (useTracks.getState().song.id !== songId) throw error;
        // It cannot be played again just like that, so it is on its pad for as long as that goes.
        desk.holdTake(take, [samples]);
        problem = error instanceof StoreFullError ? NO_ROOM_FOR_IT : NOT_WRITTEN;
      }
      const startSec = soundStart([samples], sampleRate);
      const lengthSec = Math.max(MIN_PAD_SEC, soundEnd([samples], sampleRate) - startSec);
      put(mine.pad, { takeId: take.id, name, startSec, lengthSec });
      if (mine.show) useStudio.getState().selectPad(mine.pad);
      await desk.save();
      // Last, for it says the most.
      if (problem !== null) notify(problem);
    } catch {
      notify('That sound could not be kept. Try recording it again.');
    } finally {
      current = null;
      desk.release();
      set({ recordingPad: null });
    }
  };

  const updateMissing = (): void => {
    const missing = missingPads(useStudio.getState().project);
    const before = get().missing;
    if (missing.size === before.size && [...missing].every((pad) => before.has(pad))) return;
    set({ missing });
  };
  onPadSounds(updateMissing);
  useStudio.subscribe((now, before) => {
    if (now.project.pads !== before.project.pads) updateMissing();
  });

  const record = async (pad: number, show: boolean): Promise<void> => {
    const desk = padDesk();
    const maxSec = Math.min(MAX_PAD_SEC, desk.roomSec());
    if (maxSec < 1) {
      notify(TOO_MUCH_AUDIO);
      return;
    }
    const mine: Recording = {
      pad,
      show,
      maxSec,
      chunks: [],
      frames: 0,
      sampleRate: 0,
      startedAt: null,
      finishing: null,
      dropped: false,
    };
    current = mine;
    set({ recordingPad: pad });
    // It would be heard in the recording.
    useStudio.getState().stop();
    const sampleRate = await desk.openLine(get().stopRecordingPad);
    // Stopped while the browser was asking.
    if (current !== mine || mine.finishing) return;
    if (sampleRate === null) {
      await get().stopRecordingPad();
      return;
    }
    mine.sampleRate = sampleRate;
    mine.startedAt = performance.now();
    desk.startCapture((chunk) => {
      mine.chunks.push(chunk);
      mine.frames += chunk.samples.length;
      if (mine.frames >= maxSec * sampleRate) void get().stopRecordingPad();
    });
  };

  return {
    recordingPad: null,
    missing: missingPads(useStudio.getState().project),
    busyPad: null,

    async recordPad(pad) {
      if (isPad(pad) && free()) await record(pad, false);
    },

    async samplePad() {
      if (!free()) return;
      const { project, bank } = useStudio.getState();
      const pad = nextFreePad(project.pads, bank);
      if (pad === null) {
        notify('Every pad has a sound. Take one off a pad you do not need, then sample again.');
        return;
      }
      await record(pad, true);
    },

    stopRecordingPad() {
      if (!current) return Promise.resolve();
      current.finishing ??= finish(current);
      return current.finishing;
    },

    cancelRecordingPad() {
      // Once it has been stopped it is on its way to the pad: from there Undo takes it off.
      if (current && !current.finishing) current.dropped = true;
      return get().stopRecordingPad();
    },

    async importPad(pad, file) {
      const chosen = file ?? (await pickAudioFiles())[0];
      if (!chosen || !isPad(pad) || !free()) return;
      const desk = padDesk();
      const songId = useTracks.getState().song.id;
      set({ busyPad: pad });
      try {
        const { take: long, channels: all } = await desk.readFile(chosen);
        if (!isHeard(all)) {
          notify('There is no sound in that file.');
          return;
        }
        // No more of it is kept than a pad can play.
        const from = Math.floor(soundStart(all, long.sampleRate) * long.sampleRate);
        const channels = all.map((samples) =>
          samples.slice(from, from + MAX_PAD_SEC * long.sampleRate),
        );
        const take: Take = { ...long, frames: channels[0]!.length };
        if (takeSeconds(take) * take.channels > desk.roomSec()) {
          notify(TOO_MUCH_AUDIO);
          return;
        }
        const sameSong = useTracks.getState().song.id === songId;
        if (!sameSong || !(await desk.addTake(take, channels))) {
          notify(
            'The file was not added, because another song was opened while it was being read.',
          );
          return;
        }
        put(pad, { takeId: take.id, name: take.name, startSec: 0, lengthSec: takeSeconds(take) });
        await desk.save();
      } catch (error) {
        notify(
          error instanceof TrackLoadError || error instanceof StoreFullError
            ? importProblem(error)
            : 'That file could not be put on the pad. Try another one.',
        );
      } finally {
        set({ busyPad: null });
      }
    },

    async padFromTake(pad, takeId, startSec, lengthSec, name) {
      const take = takeOf(takeId);
      if (!take || !isPad(pad) || !free()) return;
      const audio = await audioFor(take, pad);
      if (!audio) return;
      const end = clamp(startSec + lengthSec, 0, takeSeconds(take));
      const from = clamp(startSec, 0, Math.max(0, end - MIN_PAD_SEC));
      const part = audio.channels.map((samples) =>
        samples.subarray(Math.round(from * audio.sampleRate), Math.round(end * audio.sampleRate)),
      );
      // A pad that answers late feels broken: it begins with the sound, not with the breath before it.
      const start = from + soundStart(part, audio.sampleRate);
      put(pad, {
        takeId,
        name: name ?? take.name,
        startSec: start,
        lengthSec: Math.min(end - start, MAX_PAD_SEC),
      });
    },

    async clipToPad(clipId, pad) {
      const clip = findClip(useTracks.getState().song.tracks, clipId)?.clip;
      if (!clip || !isAudioClip(clip)) return;
      await get().padFromTake(pad, clip.takeId, clip.offsetSec, clip.lengthSec);
    },

    async chopToPads(source, cuts, firstPad) {
      const take = takeOf(source.takeId);
      if (!take || !isPad(firstPad) || !free()) return;
      const audio = await audioFor(take, firstPad);
      if (!audio) return;
      const { project, setPads, selectPad } = useStudio.getState();
      const end = takeSeconds(take);
      const inside = tidyCuts(cuts.map((sec) => clamp(sec, 0, end)));
      const last = firstPad + inside.length - 2;
      const others = project.pads?.filter((_, index) => index < firstPad || index > last);
      const parts = chop(source, inside, freeGroup(others), audio);
      if (parts.length === 0) {
        notify('There is no part long enough for a pad. Move the cuts further apart.');
        return;
      }
      const room = parts.slice(0, PAD_COUNT - firstPad);
      setPads(new Map(room.map((part, i) => [firstPad + i, part])));
      if (room.length < parts.length) {
        notify(
          `Only the first ${room.length} of ${parts.length} parts fit on the pads. Start on an earlier pad, or make fewer parts.`,
        );
      }
      selectPad(firstPad);
      await get().hearPad(firstPad);
    },

    movePad(from, to) {
      const own = ownPad(from);
      if (!own || !isPad(to) || from === to) return;
      const { setPads, selectPad } = useStudio.getState();
      setPads(
        new Map([
          [from, ownPad(to)],
          [to, own],
        ]),
      );
      selectPad(to);
      void get().hearPad(to);
    },

    copyPad(from, to) {
      const own = ownPad(from);
      if (!own || !isPad(to) || from === to) return;
      useStudio.getState().setPad(to, own);
      void get().hearPad(to);
    },

    changePad(pad, change) {
      const own = ownPad(pad);
      if (!own) return;
      const next = { ...own, ...change };
      const take = takeOf(own.takeId);
      if (take && (change.startSec !== undefined || change.lengthSec !== undefined)) {
        const end = takeSeconds(take);
        next.startSec = clamp(next.startSec, 0, Math.max(0, end - MIN_PAD_SEC));
        next.lengthSec = clamp(next.lengthSec, MIN_PAD_SEC, end - next.startSec);
      }
      const what = Object.keys(change);
      const isTurned = what.every((each) => TURNED.includes(each));
      useStudio.getState().setPad(pad, next, isTurned ? `pad ${pad} ${what.join()}` : undefined);
      // Neither can be heard on the pad alone.
      if (what.every((each) => each === 'name' || each === 'group')) return;
      clearTimeout(hearTimer);
      hearTimer = setTimeout(() => void get().hearPad(pad), HEAR_AFTER_MS);
    },

    clearPad(pad) {
      if (!ownPad(pad)) return;
      useStudio.getState().setPad(pad, null);
      void get().hearPad(pad);
    },

    async hearPad(pad) {
      await padSettled(pad);
      // Not into a microphone that is listening.
      if (!current || current.finishing) useStudio.getState().soundPad(pad);
    },

    peaksOf: (pad) => useTracks.getState().peaks.get(ownPad(pad)?.takeId ?? '') ?? null,
    readInputLevel: () => useTracks.getState().readInputLevel(),
    readRecorded: () =>
      current?.startedAt == null
        ? 0
        : Math.min(current.maxSec, (performance.now() - current.startedAt) / 1000),
  };
});

// Development only: reach the pads from the browser console as `__pads`.
if (import.meta.env.DEV) {
  Object.assign(globalThis, { __pads: usePads });
}
