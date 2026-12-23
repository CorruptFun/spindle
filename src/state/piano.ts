import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { BRAND } from '@/config/brand';
import { midiSupported, openMidiInputs, type MidiConnection, type MidiEvent } from '@/controllers';
import type { AudioEngine } from '@/engine/AudioEngine';
import { DEFAULT_VELOCITY, KEYS_VOICE_IDS, type KeysVoiceId } from '@/engine/keys/types';
import {
  clampShift,
  findLesson,
  pressNote,
  starsFor,
  startFollow,
  timelineOf,
  type FollowState,
  type Lesson,
} from '@/piano';

/** Where the keyboard sits in the mix: a full chord then stays just under the limiter. */
const KEYS_LEVEL = 0.9;
/** A tune the app plays starts this long after the button, so its first note is never late. */
const LISTEN_LEAD_SEC = 0.12;
/** How hard the app strikes the keys when it plays a tune. */
const LISTEN_VELOCITY = 0.75;
/** The little run of notes that says "you did it": how hard, how far apart, how long after the last key. */
const FLOURISH_VELOCITY = 0.5;
const FLOURISH_STEP_SEC = 0.09;
const FLOURISH_AFTER_SEC = 0.45;
/** Root, fifth, octave, fifth, two octaves: no third, so it suits a tune in major or minor. */
const FLOURISH_SEMITONES: readonly number[] = [12, 19, 24, 31, 36];

export type MidiStatus = 'off' | 'asking' | 'on' | 'refused';

interface PianoState {
  // Kept on the device between visits.
  voice: KeysVoiceId;
  /** The sustain switch on screen. A pedal on a MIDI keyboard works as well as, not instead of, it. */
  sustain: boolean;
  /** Letters on the keys. */
  noteNames: boolean;
  /** How many octaves the keyboard has been moved up (or, below zero, down). */
  shift: number;
  /** The most stars earned in each lesson, by lesson id. */
  stars: Readonly<Record<string, number>>;
  /** MIDI was on last time, so it is switched on again without being asked. */
  midiWanted: boolean;

  // This visit only.
  /** The lesson being followed, or null when just playing. */
  lessonId: string | null;
  /** Where in the lesson the player is. null when there is no lesson. */
  follow: FollowState | null;
  /** When the app began playing the lesson, on the audio clock, or null when it is not. */
  listenStart: number | null;
  /** What the lesson just finished earned. null until it is finished, and again once restarted. */
  finished: { stars: 1 | 2 | 3 } | null;
  midi: MidiStatus;
  /** The names of the MIDI keyboards being listened to. */
  midiDevices: readonly string[];

  /** Connect to the audio engine once it exists. */
  attach: (engine: AudioEngine) => void;
  /** A key went down, on screen or anywhere else. */
  keyDown: (midi: number, velocity?: number) => void;
  keyUp: (midi: number) => void;
  /** Follow a lesson from its start; null goes back to just playing. */
  pickLesson: (id: string | null) => void;
  /** Start the lesson again from the top. */
  restart: () => void;
  /** Have the app play the lesson, or stop it playing. */
  toggleListen: () => void;
  /** The tune the app was playing has run its course. */
  endListen: () => void;
  setVoice: (voice: KeysVoiceId) => void;
  toggleSustain: () => void;
  toggleNoteNames: () => void;
  shiftOctave: (by: number) => void;
  /** Start or stop listening for MIDI keyboards. Starting may make the browser ask for permission. */
  toggleMidi: () => Promise<void>;
  /** Silence the keyboard and stop any tune. Used when the room leaves the screen. */
  stop: () => void;
  /** Sustain off. Used when the sustain switch leaves the screen. */
  dropSustain: () => void;
}

let engine: AudioEngine | null = null;
let connection: MidiConnection | null = null;
/** The sustain pedal of a MIDI keyboard is down. */
let pedalDown = false;

/** Those who want to know when a key is moved by something other than the screen (a MIDI keyboard). */
const outsideListeners = new Set<(midi: number, down: boolean) => void>();

/**
 * Hear about keys moved by a MIDI keyboard, to show them going down on screen.
 * Returns the way to stop hearing.
 */
export function onOutsideKey(listener: (midi: number, down: boolean) => void): () => void {
  outsideListeners.add(listener);
  return () => outsideListeners.delete(listener);
}

/** Whoever is asked first about a MIDI keyboard's keys, before the Piano room. */
let midiTaker: ((event: MidiEvent) => boolean) | null = null;

/**
 * Have a MIDI keyboard play something else than the Piano room's instrument.
 * The taker says whether it did. Returns the way to give the keyboard back.
 */
export function takeMidi(taker: (event: MidiEvent) => boolean): () => void {
  midiTaker = taker;
  return () => {
    if (midiTaker === taker) midiTaker = null;
  };
}

type Kept = Pick<PianoState, 'voice' | 'sustain' | 'noteNames' | 'shift' | 'stars' | 'midiWanted'>;

/** What was saved, with anything that is not what it should be left out. Exported for its tests. */
export function readKept(saved: unknown): Partial<Kept> {
  if (typeof saved !== 'object' || saved === null) return {};
  const raw = saved as Record<string, unknown>;
  const kept: Partial<Kept> = {};
  if (KEYS_VOICE_IDS.includes(raw.voice as KeysVoiceId)) kept.voice = raw.voice as KeysVoiceId;
  if (typeof raw.sustain === 'boolean') kept.sustain = raw.sustain;
  if (typeof raw.noteNames === 'boolean') kept.noteNames = raw.noteNames;
  if (typeof raw.shift === 'number') kept.shift = clampShift(raw.shift);
  if (typeof raw.midiWanted === 'boolean') kept.midiWanted = raw.midiWanted;
  if (typeof raw.stars === 'object' && raw.stars !== null) {
    const stars: Record<string, number> = {};
    for (const [id, count] of Object.entries(raw.stars)) {
      if (findLesson(id) && (count === 1 || count === 2 || count === 3)) stars[id] = count;
    }
    kept.stars = stars;
  }
  return kept;
}

/**
 * The Piano room at human speed. The keyboard instrument in the engine makes
 * the sound; this store knows which lesson is being followed and how far along
 * it is, keeps the stars, and listens to MIDI keyboards.
 */
export const usePiano = create<PianoState>()(
  persist(
    (set, get) => {
      const currentLesson = (): Lesson | null => findLesson(get().lessonId);

      const applySustain = (): void => {
        engine?.keys.setSustain(get().sustain || pedalDown);
      };

      /** Stop the app's own playing of the tune, if it is playing. */
      const stopListening = (): void => {
        if (get().listenStart === null) return;
        engine?.keys.silence();
        const lesson = currentLesson();
        set({ listenStart: null, follow: lesson ? startFollow(lesson) : null });
      };

      /** A few rising notes after the last key of a lesson. */
      const flourish = (lastKey: number): void => {
        if (!engine) return;
        const start = engine.context.currentTime + FLOURISH_AFTER_SEC;
        FLOURISH_SEMITONES.forEach((semitones, index) => {
          const midi = lastKey + semitones;
          const at = start + index * FLOURISH_STEP_SEC;
          engine?.keys.noteOn(midi, FLOURISH_VELOCITY, at);
          engine?.keys.noteOff(midi, at + FLOURISH_STEP_SEC * 3);
        });
      };

      /** Keys of a MIDI keyboard that are down. */
      const midiHeld = new Set<number>();
      /** Its keys cannot come up any more: it is unplugged, or not listened to. */
      const letGoOfMidi = (): void => {
        for (const midi of [...midiHeld]) onMidi({ kind: 'off', midi });
      };

      const onMidi = (event: MidiEvent): void => {
        if (event.kind === 'sustain') {
          pedalDown = event.on;
          applySustain();
          return;
        }
        if (event.kind === 'on') midiHeld.add(event.midi);
        else midiHeld.delete(event.midi);
        if (midiTaker?.(event)) {
          // The Piano room has nothing to play.
        } else if (event.kind === 'on') get().keyDown(event.midi, event.velocity);
        else get().keyUp(event.midi);
        for (const listener of outsideListeners) listener(event.midi, event.kind === 'on');
      };

      const connectMidi = async (): Promise<void> => {
        if (connection || get().midi === 'asking') return;
        set({ midi: 'asking' });
        try {
          connection = await openMidiInputs(onMidi, (midiDevices) => {
            if (midiDevices.length < get().midiDevices.length) letGoOfMidi();
            set({ midiDevices });
          });
          set({ midi: 'on', midiWanted: true });
        } catch {
          set({ midi: 'refused', midiDevices: [], midiWanted: false });
        }
      };

      const disconnectMidi = (): void => {
        connection?.close();
        connection = null;
        letGoOfMidi();
        pedalDown = false;
        applySustain();
        set({ midi: 'off', midiDevices: [], midiWanted: false });
      };

      /**
       * MIDI was on last visit: switch it on again, but only where the browser
       * already has the person's permission, so opening the app never brings up
       * a question nobody asked for.
       */
      const reconnectMidi = async (): Promise<void> => {
        if (!get().midiWanted || connection || !midiSupported()) return;
        try {
          const permission = await navigator.permissions.query({
            name: 'midi' as PermissionName,
          });
          if (permission.state === 'granted') await connectMidi();
        } catch {
          // This browser cannot say whether it has permission: wait for the button.
        }
      };

      return {
        voice: 'piano',
        sustain: false,
        noteNames: true,
        shift: 0,
        stars: {},
        midiWanted: false,

        lessonId: null,
        follow: null,
        listenStart: null,
        finished: null,
        midi: 'off',
        midiDevices: [],

        attach(nextEngine) {
          if (engine === nextEngine) return;
          engine = nextEngine;
          engine.mixer.setKeysLevel(KEYS_LEVEL);
          engine.keys.setVoice(get().voice);
          applySustain();
          // A tune the old engine was playing went with it.
          if (get().listenStart !== null) {
            const lesson = currentLesson();
            set({ listenStart: null, follow: lesson ? startFollow(lesson) : null });
          }
          void reconnectMidi();
        },

        keyDown(midi, velocity = DEFAULT_VELOCITY) {
          if (!engine) return;
          void engine.resume();
          engine.keys.noteOn(midi, velocity);

          const { follow, listenStart } = get();
          const lesson = currentLesson();
          // While the app plays the tune, playing along is just playing.
          if (!lesson || !follow || follow.done || listenStart !== null) return;
          const pressed = pressNote(lesson, follow, midi);
          if (pressed.state === follow) return;
          if (pressed.result !== 'done') {
            set({ follow: pressed.state });
            return;
          }
          const earned = starsFor(lesson, pressed.state.mistakes);
          const best = Math.max(earned, get().stars[lesson.id] ?? 0);
          set({
            follow: pressed.state,
            finished: { stars: earned },
            stars: { ...get().stars, [lesson.id]: best },
          });
          flourish(midi);
        },

        keyUp(midi) {
          engine?.keys.noteOff(midi);
        },

        pickLesson(id) {
          stopListening();
          const lesson = findLesson(id);
          set({
            lessonId: lesson?.id ?? null,
            follow: lesson ? startFollow(lesson) : null,
            finished: null,
          });
        },

        restart() {
          stopListening();
          const lesson = currentLesson();
          if (lesson) set({ follow: startFollow(lesson), finished: null });
        },

        toggleListen() {
          if (get().listenStart !== null) {
            stopListening();
            return;
          }
          const lesson = currentLesson();
          if (!engine || !lesson) return;
          void engine.resume();
          // Whatever was ringing stops, so the tune starts on a clean slate.
          engine.keys.silence();
          const start = engine.context.currentTime + LISTEN_LEAD_SEC;
          for (const note of timelineOf(lesson, lesson.bpm).notes) {
            const at = start + note.atSec;
            engine.keys.noteOn(note.midi, LISTEN_VELOCITY, at);
            engine.keys.noteOff(note.midi, at + note.holdSec);
          }
          set({ listenStart: start, follow: startFollow(lesson), finished: null });
        },

        endListen() {
          if (get().listenStart === null) return;
          const lesson = currentLesson();
          // The notes have all been played; nothing to silence. The lesson waits at its start.
          set({ listenStart: null, follow: lesson ? startFollow(lesson) : null });
        },

        setVoice(voice) {
          if (!KEYS_VOICE_IDS.includes(voice)) return;
          engine?.keys.setVoice(voice);
          set({ voice });
        },

        toggleSustain() {
          set({ sustain: !get().sustain });
          applySustain();
        },

        toggleNoteNames() {
          set({ noteNames: !get().noteNames });
        },

        shiftOctave(by) {
          set({ shift: clampShift(get().shift + by) });
        },

        async toggleMidi() {
          if (get().midi === 'asking') return;
          if (connection) disconnectMidi();
          else await connectMidi();
        },

        stop() {
          if (get().listenStart !== null) stopListening();
          else engine?.keys.silence();
        },

        dropSustain() {
          if (!get().sustain) return;
          set({ sustain: false });
          applySustain();
        },
      };
    },
    {
      name: `${BRAND.storagePrefix}.piano.v1`,
      partialize: (state): Kept => ({
        voice: state.voice,
        sustain: state.sustain,
        noteNames: state.noteNames,
        shift: state.shift,
        stars: state.stars,
        midiWanted: state.midiWanted,
      }),
      merge: (saved, current) => ({ ...current, ...readKept(saved) }),
    },
  ),
);

// Development only: reach the live Piano room from the browser console as `__piano`.
if (import.meta.env.DEV) {
  Object.assign(globalThis, { __piano: usePiano });
}
