/** What each track's effects are set to, and the song's shared reverb and delay. Plain data. */

export interface Equaliser {
  readonly on: boolean;
  /** Everything below this is taken away: rumble, handling, breath. 0 is off. */
  readonly lowCutHz: number;
  /** Boost or cut in dB: below about 120 Hz, around `bodyHz` and `midHz`, and above about 8 kHz. */
  readonly lowDb: number;
  /** Where a voice is boxy or muddy. */
  readonly bodyDb: number;
  readonly bodyHz: number;
  readonly midDb: number;
  readonly midHz: number;
  readonly highDb: number;
}

export interface Compressor {
  readonly on: boolean;
  readonly thresholdDb: number;
  readonly ratio: number;
  readonly attackMs: number;
  readonly releaseMs: number;
  /** Turned up again by this much afterwards. */
  readonly makeupDb: number;
  /** How gradually it sets in around the threshold. 0 is a corner. */
  readonly kneeDb: number;
  /** How much of what comes out is compressed, 0..1. The rest is as it came in. */
  readonly mix: number;
}

/** Shuts between words, so the room is only heard while somebody sings. */
export interface Gate {
  readonly on: boolean;
  /** Quieter than this is taken away. */
  readonly thresholdDb: number;
  readonly releaseMs: number;
}

/** Turns down sharp "s" sounds while they last, and only the part above `hz`. */
export interface DeEsser {
  readonly on: boolean;
  /** 0..1 */
  readonly amount: number;
  readonly hz: number;
}

/** Warmth, and further up a rasp. About as loud after it as before. */
export interface Drive {
  readonly on: boolean;
  /** 0..1 */
  readonly amount: number;
}

/** In the order a track's sound goes through them. */
export interface TrackEffects {
  readonly gate: Gate;
  readonly eq: Equaliser;
  readonly deEsser: DeEsser;
  readonly compressor: Compressor;
  readonly drive: Drive;
  /** How much goes to the song's reverb and delay, 0..1 (fader travel). */
  readonly reverb: number;
  readonly delay: number;
}

export const REVERBS = ['room', 'plate', 'hall'] as const;
export type ReverbKind = (typeof REVERBS)[number];

/** The space the whole song is in. */
export interface SongSpace {
  readonly reverb: ReverbKind;
  /** Time between echoes, in beats. */
  readonly delayBeats: number;
  /** How much of each echo comes round again, 0..MAX_REPEATS. */
  readonly delayRepeats: number;
}

export const MAX_REPEATS = 0.85;
export const EQ_DB = 15;
export const EQ_LOW_CUT_HZ = { min: 20, max: 500 } as const;
/** Where the two shelves turn, and the middle band's width: wide enough to colour a voice, narrow enough to take out one thing. */
export const EQ_LOW_HZ = 120;
export const EQ_HIGH_HZ = 8000;
export const EQ_MID_Q = 0.9;
export const EQ_MID_HZ = { min: 200, max: 8000 } as const;
export const EQ_BODY_HZ = { min: 80, max: 1200 } as const;
export const EQ_BODY_Q = 1;
export const COMPRESSOR_RANGE = {
  thresholdDb: { min: -60, max: 0 },
  ratio: { min: 1, max: 20 },
  attackMs: { min: 0.1, max: 200 },
  releaseMs: { min: 10, max: 1000 },
  makeupDb: { min: 0, max: 24 },
  kneeDb: { min: 0, max: 24 },
  mix: { min: 0, max: 1 },
} as const;
export const GATE_RANGE = {
  thresholdDb: { min: -80, max: -10 },
  releaseMs: { min: 20, max: 1000 },
} as const;
export const DE_ESSER_RANGE = {
  amount: { min: 0, max: 1 },
  hz: { min: 3000, max: 10_000 },
} as const;
export const DRIVE_RANGE = { amount: { min: 0, max: 1 } } as const;

export const NO_EFFECTS: TrackEffects = {
  gate: { on: false, thresholdDb: -45, releaseMs: 150 },
  eq: {
    on: false,
    lowCutHz: 0,
    lowDb: 0,
    bodyDb: 0,
    bodyHz: 300,
    midDb: 0,
    midHz: 1000,
    highDb: 0,
  },
  deEsser: { on: false, amount: 0.5, hz: 6000 },
  compressor: {
    on: false,
    thresholdDb: -24,
    ratio: 4,
    attackMs: 10,
    releaseMs: 120,
    makeupDb: 4,
    kneeDb: 6,
    mix: 1,
  },
  drive: { on: false, amount: 0.3 },
  reverb: 0,
  delay: 0,
};

export const DEFAULT_SPACE: SongSpace = { reverb: 'plate', delayBeats: 0.75, delayRepeats: 0.35 };

/** What can be made to change along the song. */
export const RIDE_PARAMS = ['volume', 'pan', 'reverb', 'delay'] as const;
export type RideParam = (typeof RIDE_PARAMS)[number];

export interface RidePoint {
  readonly atSec: number;
  readonly value: number;
}

/**
 * Lines in order of time, straight between their points and level before the
 * first and after the last. Volume is on top of the fader: see rideGain. The
 * others stand in for their knob: pan -1..1, sends 0..1.
 */
export type StripRides = Partial<Record<RideParam, readonly RidePoint[]>>;

/** Where a volume line changes nothing. */
export const RIDE_UNITY = Math.SQRT1_2;

/** A volume line's height, 0..1, as gain: silence, as it was at RIDE_UNITY, and +6 dB at the top. */
export function rideGain(value: number): number {
  const v = Math.min(1, Math.max(0, value));
  return 2 * v * v;
}
