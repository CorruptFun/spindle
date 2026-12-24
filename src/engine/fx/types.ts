/** What each track's effects are set to, and the song's shared reverb and delay. Plain data. */

export interface Equaliser {
  readonly on: boolean;
  /** Everything below this is taken away: rumble, handling, breath. 0 is off. */
  readonly lowCutHz: number;
  /** Boost or cut in dB: below about 120 Hz, around `midHz`, and above about 8 kHz. */
  readonly lowDb: number;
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
}

export interface TrackEffects {
  readonly eq: Equaliser;
  readonly compressor: Compressor;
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
export const COMPRESSOR_RANGE = {
  thresholdDb: { min: -60, max: 0 },
  ratio: { min: 1, max: 20 },
  attackMs: { min: 0.1, max: 200 },
  releaseMs: { min: 10, max: 1000 },
  makeupDb: { min: 0, max: 24 },
} as const;

export const NO_EFFECTS: TrackEffects = {
  eq: { on: false, lowCutHz: 0, lowDb: 0, midDb: 0, midHz: 1000, highDb: 0 },
  compressor: {
    on: false,
    thresholdDb: -24,
    ratio: 4,
    attackMs: 10,
    releaseMs: 120,
    makeupDb: 4,
  },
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
