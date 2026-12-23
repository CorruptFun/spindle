/**
 * A song on the timeline: tracks of clips, laid over a beat. Plain data.
 *
 * Places on the timeline are in beats (quarter notes, 0 is the first beat of
 * bar 1), so they follow the tempo. How much of a recording a clip plays is in
 * seconds, so a recording always sounds at the speed it was made.
 */
import type { InstrumentId } from '@/engine/keys/types';
import type { StudioProject } from '../types';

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

interface TrackSettings {
  readonly id: string;
  readonly name: string;
  /** Fader travel, 0..1. */
  readonly volume: number;
  /** -1 hard left, 0 centre, 1 hard right. */
  readonly pan: number;
  readonly muted: boolean;
  readonly soloed: boolean;
}

export interface DrumTrack extends TrackSettings {
  readonly kind: 'drums';
  readonly clips: readonly DrumClip[];
}

export interface AudioTrack extends TrackSettings {
  readonly kind: 'audio';
  readonly clips: readonly AudioClip[];
}

export interface NoteTrack extends TrackSettings {
  readonly kind: 'notes';
  readonly voice: InstrumentId;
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

/** The notes a song keeps to. */
export interface Scale {
  /** 0 is C, up to 11 for B. */
  readonly root: number;
  readonly mode: 'major' | 'minor';
}

export interface SongDoc {
  /** 1 had no instrument tracks and no scale. */
  readonly version: 2;
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  /** Kit, tempo, swing and the eight loops: what the Beat view edits. */
  readonly beat: StudioProject;
  readonly tracks: Tracks;
  readonly cycle: Cycle;
  readonly scale: Scale | null;
  /** Every take made or imported in this song, used by a clip or not. Newest last. */
  readonly takes: readonly Take[];
}

export type SnapUnit = 'bar' | 'beat' | 'step' | 'off';
