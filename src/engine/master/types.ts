/** What is done to a whole song at the very end: mastering. Plain data. */
import { NO_EFFECTS, type Compressor, type Equaliser } from '../fx/types';

/** One of the three parts the sound is split into, held on its own. */
export interface MasterBand {
  readonly thresholdDb: number;
  readonly ratio: number;
  /** This part louder or softer afterwards. */
  readonly gainDb: number;
}

/** A compressor for the lows, the middle and the highs, so that a kick does not pull the voice down. */
export interface MasterBands {
  readonly on: boolean;
  /** Where the lows end and where the highs begin. */
  readonly lowHz: number;
  readonly highHz: number;
  readonly attackMs: number;
  readonly releaseMs: number;
  readonly low: MasterBand;
  readonly mid: MasterBand;
  readonly high: MasterBand;
}

/** In the order the song goes through it. The limiter is always the last thing. */
export interface Master {
  /** Off, a song sounds exactly as it is mixed. */
  readonly on: boolean;
  readonly eq: Equaliser;
  readonly bands: MasterBands;
  /** The whole song at once, gently: what makes tracks sound like one record. */
  readonly compressor: Compressor;
  /** Warmth, 0..1. */
  readonly drive: number;
  /** 0 is mono, 1 as mixed, 2 as wide as it goes. The lowest notes stay in the middle. */
  readonly width: number;
  /** Turned up by this much into the limiter: how loud the song is. */
  readonly gainDb: number;
  /** No peak goes over this, between the samples included (dBTP). */
  readonly ceilingDb: number;
}

export const MASTER_RANGE = {
  drive: { min: 0, max: 1 },
  width: { min: 0, max: 2 },
  gainDb: { min: -12, max: 24 },
  ceilingDb: { min: -6, max: -0.1 },
} as const;
export const BANDS_RANGE = {
  lowHz: { min: 60, max: 400 },
  highHz: { min: 1500, max: 8000 },
  attackMs: { min: 1, max: 100 },
  releaseMs: { min: 20, max: 1000 },
} as const;
export const BAND_RANGE = {
  thresholdDb: { min: -60, max: 0 },
  ratio: { min: 1, max: 10 },
  gainDb: { min: -12, max: 12 },
} as const;

const BAND: MasterBand = { thresholdDb: -20, ratio: 2, gainDb: 0 };

export const NO_MASTER: Master = {
  on: false,
  eq: NO_EFFECTS.eq,
  bands: {
    on: false,
    lowHz: 140,
    highHz: 4000,
    attackMs: 15,
    releaseMs: 150,
    low: BAND,
    mid: BAND,
    high: BAND,
  },
  compressor: {
    on: false,
    thresholdDb: -14,
    ratio: 2,
    attackMs: 30,
    releaseMs: 200,
    makeupDb: 1,
    kneeDb: 8,
    mix: 1,
  },
  drive: 0,
  width: 1,
  gainDb: 0,
  ceilingDb: -1,
};

/** How loud a song is, measured the way streaming services do it (ITU-R BS.1770, EBU R 128). */
export interface Loudness {
  /** The whole song, in LUFS. -Infinity for silence. */
  readonly integrated: number;
  /** The highest it gets between the samples, in dBTP. */
  readonly truePeakDb: number;
  /** From its soft parts to its loud ones, in LU. */
  readonly range: number;
}

/** What the master is doing just now, for a meter. */
export interface MasterMeter {
  /** The loudness of the last three seconds, in LUFS, as a file would have it. -Infinity for silence. */
  readonly shortTerm: number;
  /** How much the limiter is taking off, in dB from 0 up. */
  readonly limiting: number;
}
