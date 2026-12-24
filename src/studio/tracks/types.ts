/**
 * A song on the timeline: tracks of clips, laid over a beat. Plain data.
 *
 * Places on the timeline are in beats (quarter notes, 0 is the first beat of
 * bar 1), so they follow the tempo. How much of a recording a clip plays is in
 * seconds, so a recording always sounds at the speed it was made.
 */
import type { RideParam, SongSpace, TrackEffects } from '@/engine/fx/types';
import type { InstrumentId } from '@/engine/keys/types';
import type { Master } from '@/engine/master/types';
import type { OwnPad, StudioProject } from '../types';

export const BEATS_PER_BAR = 4;
/** One drum track, and fifteen more for recordings and instruments. */
export const MAX_ADDED_TRACKS = 15;
export const MAX_SONG_SEC = 15 * 60;
export const MAX_TAKE_SEC = 10 * 60;
/** Audio one song may use, in seconds of mono. Stereo counts double. It is all held in memory. */
export const MAX_SONG_AUDIO_SEC = 30 * 60;
/** Fader travel a new track starts at: the level the drums have always had. */
export const DEFAULT_VOLUME = 0.85;
/** The shortest a clip can be, in beats (drums and notes) and seconds (audio). */
export const MIN_DRUM_CLIP_BEATS = 0.25;
export const MIN_AUDIO_CLIP_SEC = 0.05;
/** The shortest a note can be, in beats: a sixty-fourth. */
export const MIN_NOTE_BEATS = 1 / 16;
/** Far more than anyone plays; keeps a damaged song from filling the memory. */
export const MAX_CLIP_NOTES = 5000;

/** A stretch of one of the beat's loops, going round for as long as the clip lasts. */
export interface DrumClip {
  readonly id: string;
  readonly start: number;
  readonly length: number;
  /** Beats into the loop where the clip begins. */
  readonly offset: number;
  /** Which of the beat's eight loops. Editing the loop changes the clip. */
  readonly slot: number;
}

/** A recording that lines up with a clip: another try at the same part, or the one that is heard. */
export interface ClipLayer {
  readonly id: string;
  readonly takeId: string;
  /** Where its audio for the clip's start is, in seconds from the clip's own `offsetSec`. 0 for the one heard. */
  readonly shiftSec: number;
}

/** A stretch of a recording or an imported file. */
export interface AudioClip {
  readonly id: string;
  readonly start: number;
  readonly takeId: string;
  /** Seconds into the take where the clip begins. */
  readonly offsetSec: number;
  readonly lengthSec: number;
  readonly fadeInSec: number;
  readonly fadeOutSec: number;
  /** Everything that could be heard here, what is heard included. Missing when there is only that. */
  readonly layers?: readonly ClipLayer[];
  /**
   * Set where a choice among layers was made for good: what it touches at its
   * start is the same part from another try, and the cut is still smoothed over.
   */
  readonly blend?: true;
}

export interface Note {
  readonly id: string;
  /** 60 is middle C. */
  readonly midi: number;
  /** Beats from the beginning of the clip's notes, which is `offset` before the clip's start. */
  readonly start: number;
  readonly length: number;
  /** How hard it is struck, above 0 and up to 1. */
  readonly velocity: number;
}

/** A stretch of written or played notes. */
export interface NoteClip {
  readonly id: string;
  readonly start: number;
  readonly length: number;
  /** Beats of its notes hidden before its start, by trimming or splitting. */
  readonly offset: number;
  /** In order. Those outside the clip's length are kept but not heard. */
  readonly notes: readonly Note[];
}

export interface AutomationPoint {
  readonly id: string;
  readonly beat: number;
  /** See StripRides. */
  readonly value: number;
}

/** Lines along the song, their points in order. No points, no line. */
export type Automation = Partial<Record<RideParam, readonly AutomationPoint[]>>;

/** Pulls a voice onto the notes of the song's scale. */
export interface Tuning {
  readonly on: boolean;
  /** How far towards the note, 0..1. */
  readonly strength: number;
  /** How long it takes to get there. 0 is the hard, robotic sound. */
  readonly speedMs: number;
  /** The notes to go to, 0 (C) to 11 (B), in order. Null for those of the song's scale. */
  readonly notes: readonly number[] | null;
  /** How much of a voice's own wavering stays, 0..1. */
  readonly vibrato: number;
  /** Semitones the whole voice is moved by, -12..12. */
  readonly shift: number;
  /** A bigger or a smaller singer at the same notes, in semitones, -12..12. */
  readonly formant: number;
}

export const NO_TUNING: Tuning = {
  on: false,
  strength: 0.8,
  speedMs: 80,
  notes: null,
  vibrato: 1,
  shift: 0,
  formant: 0,
};
export const MAX_SHIFT = 12;

/** Takes away what goes on behind a voice: hiss, hum, a fan. */
export interface Clean {
  readonly on: boolean;
  /** 0..1 */
  readonly amount: number;
}

export const NO_CLEAN: Clean = { on: false, amount: 0.6 };

/** A voice added to a recorded one, made out of it. */
export interface BackingVoice {
  readonly id: string;
  /** Steps of the scale above or below what is sung, -7..7. 0 sings the same again, a little differently. */
  readonly steps: number;
  /** Fader travel, 0..1. */
  readonly level: number;
  /** -1..1 */
  readonly pan: number;
}

export const MAX_BACKING = 4;
export const MAX_BACKING_STEPS = 7;

/** One sung note put on a pitch by hand. It goes there whatever the rest of the tuning does. */
export interface NotePin {
  readonly id: string;
  /** The note as it lies in the take, in seconds. */
  readonly startSec: number;
  readonly lengthSec: number;
  readonly midi: number;
}

/** Far more than anyone sings in one take. */
export const MAX_PINS = 2000;
export const MAX_TUNING_MS = 1000;
/** Far more than anyone draws. */
export const MAX_LINE_POINTS = 1000;

interface TrackSettings {
  readonly id: string;
  readonly name: string;
  /** Fader travel, 0..1. */
  readonly volume: number;
  /** -1 hard left, 0 centre, 1 hard right. */
  readonly pan: number;
  readonly muted: boolean;
  readonly soloed: boolean;
  readonly effects: TrackEffects;
  readonly automation: Automation;
}

export interface DrumTrack extends TrackSettings {
  readonly kind: 'drums';
  readonly clips: readonly DrumClip[];
}

export interface AudioTrack extends TrackSettings {
  readonly kind: 'audio';
  readonly clean: Clean;
  readonly tuning: Tuning;
  readonly backing: readonly BackingVoice[];
  /** Notes moved by hand, by take, in order. */
  readonly pins: Readonly<Record<string, readonly NotePin[]>>;
  readonly clips: readonly AudioClip[];
}

/** A recording played as an instrument. */
export interface TrackSample {
  /** How it is cut. `fitBeats` and `group` mean nothing here. */
  readonly sound: OwnPad;
  /** The key at which it sounds as it was recorded. */
  readonly rootMidi: number;
}

export interface NoteTrack extends TrackSettings {
  readonly kind: 'notes';
  readonly voice: InstrumentId;
  /** Played instead of `voice`. */
  readonly sample: TrackSample | null;
  readonly clips: readonly NoteClip[];
}

export type Track = DrumTrack | AudioTrack | NoteTrack;
export type Clip = DrumClip | AudioClip | NoteClip;
/** The drum track is always first and there is always exactly one. Clips are in order and never overlap. */
export type Tracks = readonly Track[];

/** A recording or an imported file. The sound itself is kept by the library, under the same id. */
export interface Take {
  readonly id: string;
  readonly name: string;
  readonly kind: 'recording' | 'import';
  readonly sampleRate: number;
  readonly frames: number;
  readonly channels: 1 | 2;
  readonly createdAt: number;
  /** Where the song began in it: what comes before was the count-in. Missing for files, and for older recordings. */
  readonly startSec?: number;
}

export function takeSeconds(take: Take): number {
  return take.frames / take.sampleRate;
}

/** The stretch that repeats while playing, in beats. */
export interface Cycle {
  readonly on: boolean;
  readonly start: number;
  readonly end: number;
}

/** Every kind of scale: its steps in semitones from the root. */
export const SCALE_STEPS = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  'harmonic-minor': [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  'major-pentatonic': [0, 2, 4, 7, 9],
  'minor-pentatonic': [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
} as const satisfies Record<string, readonly number[]>;
export type ScaleMode = keyof typeof SCALE_STEPS;
export const SCALE_MODES = Object.keys(SCALE_STEPS) as readonly ScaleMode[];

/** The notes a song keeps to. */
export interface Scale {
  /** 0 is C, up to 11 for B. */
  readonly root: number;
  readonly mode: ScaleMode;
}

export interface SongDoc {
  /**
   * 1 had no instrument tracks and no scale; 2 no effects, automation, tuning or layers; 3 no
   * mastering, only one bank of pads, and of the work on a voice no more than its tuning.
   */
  readonly version: 4;
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Kit, tempo, swing and the eight loops: what the Beat view edits. */
  readonly beat: StudioProject;
  readonly tracks: Tracks;
  readonly cycle: Cycle;
  readonly scale: Scale | null;
  readonly space: SongSpace;
  readonly master: Master;
  /** Every take made or imported in this song, used by a clip or not. Newest last. */
  readonly takes: readonly Take[];
}

export type SnapUnit = 'bar' | 'beat' | 'step' | 'off';
