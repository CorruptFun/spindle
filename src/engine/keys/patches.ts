/**
 * The keyboard's sounds, as plain data, and the maths that goes with them. No
 * Web Audio types here, so the tests run without a browser; KeysSynth turns a
 * patch into oscillators when a key goes down.
 *
 * Voicing follows the starter songs: warm and soft-edged. Nothing starts on a
 * click, and the bright part of a struck note fades much faster than its body,
 * which is most of what makes a string sound struck.
 */
import { clamp } from '@/lib/audio-math';
import type { InstrumentId } from './types';

/** A second oscillator bending the pitch of the first, very fast: bell and tine colours. */
export interface PatchFm {
  /** The bending oscillator's pitch, as a multiple of the layer's own. */
  readonly ratio: number;
  /** How far it bends at the start of the note. More is brighter. */
  readonly index: number;
  /** What the bend settles at while the note rings. */
  readonly indexSustain: number;
  /** Time constant of the fall from one to the other. */
  readonly indexDecaySec: number;
}

/** One oscillator of a note, with its own loudness curve. A sound is a few of these together. */
export interface PatchLayer {
  /** Levels of the harmonics of one cycle, fundamental first. null is a pure sine. */
  readonly harmonics: readonly number[] | null;
  /** The layer's pitch as a multiple of the note's own. */
  readonly ratio: number;
  /** Fine tuning in cents. Two layers a few cents apart beat slowly, like two strings of one key. */
  readonly cents: number;
  /** Peak level for a note struck as hard as possible. */
  readonly level: number;
  readonly attackSec: number;
  /** Time constant of the fall from the peak towards `sustain`, at middle C. */
  readonly decaySec: number;
  /** Where the layer settles while the key is held, as a share of its peak. 0 for a struck sound. */
  readonly sustain: number;
  /**
   * How much a soft touch takes away: the level goes with velocity to this
   * power. Above 1 for the bright part, so soft notes are rounder, not just quieter.
   */
  readonly touch: number;
  readonly fm?: PatchFm;
}

export interface KeysPatch {
  readonly id: InstrumentId;
  readonly layers: readonly PatchLayer[];
  /**
   * The whole sound's level. Set by measuring: one key at an ordinary touch
   * peaks at about a quarter of full scale, a three-note chord stays under the
   * limiter, and only a big chord struck hard leans on it.
   */
  readonly gain: number;
  /** Lifting the key stops the note. False for sounds that ring until they die away. */
  readonly damped: boolean;
  /** How long a damped note takes to fall silent once its key is up. */
  readonly releaseSec: number;
  /** A note lasts at least this long, however short the tap: a small child's tap is very short. */
  readonly minHoldSec: number;
  /**
   * How much faster high notes die away. Per octave above middle C a decay is
   * multiplied by 2 to the power of minus this; below, low notes ring longer.
   */
  readonly decayTracking: number;
  /** How far low and high notes are set apart between the speakers. 1 if left out; a bass stays in the middle. */
  readonly spread?: number;
}

/** Harmonic levels falling away as 1 / n^power: a smaller power is a brighter wave. */
function rolloff(count: number, power: number): number[] {
  return Array.from({ length: count }, (_, index) => 1 / (index + 1) ** power);
}

const PIANO: KeysPatch = {
  id: 'piano',
  gain: 0.56,
  damped: true,
  releaseSec: 0.2,
  minHoldSec: 0.14,
  decayTracking: 0.5,
  layers: [
    // The body of the string: full, and falling at a walking pace.
    {
      harmonics: rolloff(12, 1.35),
      ratio: 1,
      cents: 0,
      level: 0.5,
      attackSec: 0.004,
      decaySec: 0.9,
      sustain: 0,
      touch: 1.3,
    },
    // A second, rounder string a hair sharp: the long after-ring, and a slow shimmer.
    {
      harmonics: rolloff(5, 2.1),
      ratio: 1,
      cents: 4,
      level: 0.3,
      attackSec: 0.006,
      decaySec: 2.6,
      sustain: 0,
      touch: 1.2,
    },
    // The hammer: only upper harmonics, gone in a blink.
    {
      harmonics: [0, 0.45, 0.7, 0.62, 0.55, 0.45, 0.36, 0.3, 0.22, 0.17, 0.12, 0.09],
      ratio: 1,
      cents: -3,
      level: 0.34,
      attackSec: 0.002,
      decaySec: 0.17,
      sustain: 0,
      touch: 2.4,
    },
  ],
};

const ELECTRIC: KeysPatch = {
  id: 'electric',
  gain: 0.56,
  damped: true,
  releaseSec: 0.22,
  minHoldSec: 0.14,
  decayTracking: 0.35,
  layers: [
    // The bar: a sine that starts a little reedy and clears as it rings.
    {
      harmonics: null,
      ratio: 1,
      cents: 0,
      level: 0.7,
      attackSec: 0.004,
      decaySec: 1.7,
      sustain: 0,
      touch: 1.3,
      fm: { ratio: 1, index: 1.5, indexSustain: 0.2, indexDecaySec: 0.3 },
    },
    // The tine: a small bright ping on the front of the note.
    {
      harmonics: null,
      ratio: 1,
      cents: 3,
      level: 0.22,
      attackSec: 0.002,
      decaySec: 0.45,
      sustain: 0,
      touch: 2.2,
      fm: { ratio: 14, index: 0.55, indexSustain: 0, indexDecaySec: 0.07 },
    },
  ],
};

const ORGAN: KeysPatch = {
  id: 'organ',
  gain: 0.42,
  damped: true,
  releaseSec: 0.07,
  minHoldSec: 0.1,
  decayTracking: 0,
  layers: [
    // The pipes at pitch: a mix of drawbars, kept mellow.
    {
      harmonics: [1, 0.7, 0.45, 0.3, 0, 0.2, 0, 0.14],
      ratio: 1,
      cents: 0,
      level: 0.6,
      attackSec: 0.012,
      decaySec: 0.2,
      sustain: 1,
      touch: 0.4,
    },
    // The deep drawbar, an octave below.
    {
      harmonics: null,
      ratio: 0.5,
      cents: 0,
      level: 0.3,
      attackSec: 0.016,
      decaySec: 0.2,
      sustain: 1,
      touch: 0.4,
    },
  ],
};

const BELLS: KeysPatch = {
  id: 'bells',
  gain: 0.6,
  damped: false,
  releaseSec: 0.3,
  minHoldSec: 0,
  decayTracking: 0.3,
  layers: [
    // A struck metal bar: its note, and two overtones that are not in tune with it and die fast.
    {
      harmonics: null,
      ratio: 1,
      cents: 0,
      level: 0.6,
      attackSec: 0.002,
      decaySec: 1.1,
      sustain: 0,
      touch: 1.2,
    },
    {
      harmonics: null,
      ratio: 2.76,
      cents: 0,
      level: 0.2,
      attackSec: 0.001,
      decaySec: 0.3,
      sustain: 0,
      touch: 1.8,
    },
    {
      harmonics: null,
      ratio: 5.4,
      cents: 0,
      level: 0.1,
      attackSec: 0.001,
      decaySec: 0.09,
      sustain: 0,
      touch: 2.2,
    },
  ],
};

const BASS: KeysPatch = {
  id: 'bass',
  gain: 0.62,
  damped: true,
  releaseSec: 0.09,
  minHoldSec: 0.06,
  decayTracking: 0.3,
  spread: 0,
  layers: [
    // A plucked string: nearly all fundamental, with enough above it to be heard on a phone.
    {
      harmonics: [1, 0.5, 0.26, 0.14, 0.08, 0.05],
      ratio: 1,
      cents: 0,
      level: 0.68,
      attackSec: 0.005,
      decaySec: 1.1,
      sustain: 0,
      touch: 1.1,
    },
    // The finger leaving the string.
    {
      harmonics: [0, 0.4, 0.6, 0.7, 0.6, 0.5, 0.35, 0.25, 0.2, 0.12],
      ratio: 1,
      cents: 0,
      level: 0.3,
      attackSec: 0.002,
      decaySec: 0.06,
      sustain: 0,
      touch: 1.9,
    },
  ],
};

const SYNTH_BASS: KeysPatch = {
  id: 'synth-bass',
  gain: 0.5,
  damped: true,
  releaseSec: 0.06,
  minHoldSec: 0.05,
  decayTracking: 0,
  spread: 0,
  layers: [
    {
      harmonics: rolloff(10, 1.5),
      ratio: 1,
      cents: 0,
      level: 0.55,
      attackSec: 0.004,
      decaySec: 0.3,
      sustain: 0.75,
      touch: 1,
    },
    // The bite at the front, where a filter would be closing.
    {
      harmonics: rolloff(24, 0.85),
      ratio: 1,
      cents: 5,
      level: 0.3,
      attackSec: 0.003,
      decaySec: 0.11,
      sustain: 0.1,
      touch: 1.7,
    },
    {
      harmonics: null,
      ratio: 0.5,
      cents: 0,
      level: 0.3,
      attackSec: 0.006,
      decaySec: 0.3,
      sustain: 0.8,
      touch: 0.8,
    },
  ],
};

const LEAD: KeysPatch = {
  id: 'lead',
  gain: 0.42,
  damped: true,
  releaseSec: 0.12,
  minHoldSec: 0.06,
  decayTracking: 0,
  spread: 0.4,
  layers: [
    // Two bright waves a little apart, which is what makes one voice sound wide.
    {
      harmonics: rolloff(22, 1.1),
      ratio: 1,
      cents: -6,
      level: 0.42,
      attackSec: 0.008,
      decaySec: 0.4,
      sustain: 0.8,
      touch: 1,
    },
    {
      harmonics: rolloff(22, 1.1),
      ratio: 1,
      cents: 6,
      level: 0.42,
      attackSec: 0.008,
      decaySec: 0.4,
      sustain: 0.8,
      touch: 1,
    },
  ],
};

const PAD: KeysPatch = {
  id: 'pad',
  gain: 0.42,
  damped: true,
  releaseSec: 0.9,
  minHoldSec: 0.3,
  decayTracking: 0,
  layers: [
    {
      harmonics: rolloff(9, 1.7),
      ratio: 1,
      cents: -7,
      level: 0.4,
      attackSec: 0.35,
      decaySec: 1.5,
      sustain: 0.85,
      touch: 0.8,
    },
    {
      harmonics: rolloff(9, 1.7),
      ratio: 1,
      cents: 7,
      level: 0.4,
      attackSec: 0.45,
      decaySec: 1.5,
      sustain: 0.85,
      touch: 0.8,
    },
    {
      harmonics: null,
      ratio: 2,
      cents: 3,
      level: 0.12,
      attackSec: 0.8,
      decaySec: 2,
      sustain: 0.7,
      touch: 1.2,
    },
  ],
};

export const KEYS_PATCHES: Readonly<Record<InstrumentId, KeysPatch>> = {
  piano: PIANO,
  electric: ELECTRIC,
  organ: ORGAN,
  bells: BELLS,
  bass: BASS,
  'synth-bass': SYNTH_BASS,
  lead: LEAD,
  pad: PAD,
};

const MIDDLE_C = 60;
/** A decaying level is treated as silent after this many time constants (about 60 dB down). */
const SILENT_AFTER_TIME_CONSTANTS = 7;
/** The keyboard is spread a little across the speakers: low notes to the left, as the player hears them. */
const PAN_WIDTH = 0.35;
const PAN_SPAN_SEMITONES = 30;

/** A layer's decay time constant for one note: high notes die away faster than low ones. */
export function decayAt(patch: KeysPatch, layer: PatchLayer, midi: number): number {
  return layer.decaySec * 2 ** ((-(midi - MIDDLE_C) / 12) * patch.decayTracking);
}

/** A layer's peak level for a note struck this hard (0 to 1). */
export function layerPeak(layer: PatchLayer, velocity: number): number {
  if (!Number.isFinite(velocity)) return 0;
  return layer.level * clamp(velocity, 0, 1) ** layer.touch;
}

/**
 * How long after it starts a note has died away by itself, in seconds, or
 * Infinity for a sound that holds for as long as its key is down.
 */
export function ringsOutAfter(patch: KeysPatch, midi: number): number {
  let longest = 0;
  for (const layer of patch.layers) {
    if (layer.sustain > 0) return Infinity;
    longest = Math.max(
      longest,
      layer.attackSec + decayAt(patch, layer, midi) * SILENT_AFTER_TIME_CONSTANTS,
    );
  }
  return longest;
}

/** Where a note sits between the speakers: -1 left, 0 centre, 1 right. Middle C is in the middle. */
export function panOf(midi: number): number {
  return clamp(((midi - MIDDLE_C) / PAN_SPAN_SEMITONES) * PAN_WIDTH, -PAN_WIDTH, PAN_WIDTH);
}
