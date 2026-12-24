/**
 * The compressor's maths: pure, no Web Audio, nothing allocated per block, so
 * that it can run on the audio thread and be tested without one.
 *
 * It looks at the sound as it goes in (feed-forward), at the louder of the two
 * sides, so that both are turned down alike and the picture between the
 * speakers stays put. It never looks ahead, so it adds no delay.
 */
import { COMPRESSOR_RANGE, type Compressor } from './types';

/** The bend at the threshold is spread over this many dB. */
export const KNEE_DB = 6;

/**
 * The level is looked at and the gain worked out once for this many samples,
 * with a straight line between. Logarithms are the greater part of the cost.
 */
const STEP = 4;
const DB_PER_NEPER = 20 / Math.LN10;
/** Below this a change cannot be heard. Settling there exactly makes silence and quiet sound cost nothing. */
const TINY_DB = 1e-3;
/** How quickly a changed setting takes hold. */
const SETTLE_SEC = 0.01;
/** A sample this large is a fault somewhere, not sound. */
const NOT_SOUND = 1e6;

export interface CompressorState {
  readonly sampleRate: number;
  /** What the settings ask for, and, next to it, how far there it is. */
  thresholdTo: number;
  slopeTo: number;
  makeupTo: number;
  threshold: number;
  /** How much of what is over the threshold is taken away: 0 at 1:1, 1 at a wall. */
  slope: number;
  makeup: number;
  /** Any of the three is still on its way. */
  settling: boolean;
  /** How much of the difference is left after one step. */
  settle: number;
  attack: number;
  fall: number;
  release: number;
  /** The reduction the loudest recent sound asks for, dying away at the speed of the release. */
  held: number;
  /** The reduction now, in dB from 0 up. */
  reduction: number;
  /** The gain at the end of the last step, makeup included. */
  gain: number;
  /** The most reduction since someone last put this back to 0. */
  most: number;
}

/** What the curve takes off a steady level, in dB from 0 up. */
export function reductionFor(levelDb: number, thresholdDb: number, ratio: number): number {
  return bend(levelDb - thresholdDb, 1 - 1 / ratio);
}

function bend(over: number, slope: number): number {
  if (over <= -KNEE_DB / 2) return 0;
  if (over >= KNEE_DB / 2) return slope * over;
  const into = over + KNEE_DB / 2;
  return (slope * into * into) / (2 * KNEE_DB);
}

export function createCompressorState(sampleRate: number, settings: Compressor): CompressorState {
  const state: CompressorState = {
    sampleRate,
    thresholdTo: 0,
    slopeTo: 0,
    makeupTo: 0,
    threshold: 0,
    slope: 0,
    makeup: 0,
    settling: false,
    settle: leftAfterStep(SETTLE_SEC, sampleRate),
    attack: 0,
    fall: 0,
    release: 0,
    held: 0,
    reduction: 0,
    gain: 1,
    most: 0,
  };
  setCompressor(state, settings);
  // Nothing has been heard yet, so there is nothing to change smoothly from.
  state.threshold = state.thresholdTo;
  state.slope = state.slopeTo;
  state.makeup = state.makeupTo;
  state.settling = false;
  state.gain = gainOf(state.makeup);
  return state;
}

export function setCompressor(state: CompressorState, settings: Compressor): void {
  const { thresholdDb, ratio, attackMs, releaseMs, makeupDb } = COMPRESSOR_RANGE;
  const attackSec = within(settings.attackMs, attackMs) / 1000;
  const releaseSec = within(settings.releaseMs, releaseMs) / 1000;
  state.thresholdTo = within(settings.thresholdDb, thresholdDb);
  state.slopeTo = 1 - 1 / within(settings.ratio, ratio);
  state.makeupTo = within(settings.makeupDb, makeupDb);
  state.settling = true;
  state.attack = leftAfterStep(attackSec, state.sampleRate);
  state.release = leftAfterStep(releaseSec, state.sampleRate);
  // The attack smooths the way down too, which keeps low notes clean, but a slow attack must
  // not hold up a fast release.
  state.fall = leftAfterStep(Math.min(attackSec, releaseSec / 8), state.sampleRate);
}

/** Compress `frames` samples. The outputs may be the inputs. */
export function compressBlock(
  state: CompressorState,
  inLeft: Float32Array,
  inRight: Float32Array,
  outLeft: Float32Array,
  outRight: Float32Array,
  frames: number,
): void {
  let { held, reduction, gain, most } = state;
  const { attack, fall, release } = state;
  let kneeStarts = gainOf(state.threshold - KNEE_DB / 2);

  for (let at = 0; at < frames; at += STEP) {
    const end = Math.min(at + STEP, frames);
    if (state.settling) {
      settle(state);
      kneeStarts = gainOf(state.threshold - KNEE_DB / 2);
    }

    let peak = 0;
    let sum = 0;
    for (let i = at; i < end; i += 1) {
      const left = Math.abs(inLeft[i]!);
      const right = Math.abs(inRight[i]!);
      sum += left + right;
      if (left > peak) peak = left;
      if (right > peak) peak = right;
    }
    // Written so that a sum that is not a number lands here as well.
    const faulty = !(sum < NOT_SOUND);
    if (faulty) peak = 0;

    const wanted =
      peak > kneeStarts ? bend(Math.log(peak) * DB_PER_NEPER - state.threshold, state.slope) : 0;
    held = wanted > held ? wanted : wanted + (held - wanted) * release;
    reduction = held + (reduction - held) * (held > reduction ? attack : fall);
    if (held < TINY_DB && reduction < TINY_DB) {
      held = 0;
      reduction = 0;
    }
    if (reduction > most) most = reduction;

    const change = state.makeup - reduction;
    const next = change === 0 ? 1 : gainOf(change);
    if (faulty) {
      for (let i = at; i < end; i += 1) {
        outLeft[i] = Math.abs(inLeft[i]!) < NOT_SOUND ? inLeft[i]! * next : 0;
        outRight[i] = Math.abs(inRight[i]!) < NOT_SOUND ? inRight[i]! * next : 0;
      }
    } else if (gain === 1 && next === 1) {
      for (let i = at; i < end; i += 1) {
        outLeft[i] = inLeft[i]!;
        outRight[i] = inRight[i]!;
      }
    } else {
      const step = (next - gain) / (end - at);
      for (let i = at; i < end; i += 1) {
        gain += step;
        outLeft[i] = inLeft[i]! * gain;
        outRight[i] = inRight[i]! * gain;
      }
    }
    gain = next;
  }

  state.held = held;
  state.reduction = reduction;
  state.gain = gain;
  state.most = most;
}

function settle(state: CompressorState): void {
  const { settle: left } = state;
  state.threshold = state.thresholdTo + (state.threshold - state.thresholdTo) * left;
  state.slope = state.slopeTo + (state.slope - state.slopeTo) * left;
  state.makeup = state.makeupTo + (state.makeup - state.makeupTo) * left;
  if (
    Math.abs(state.threshold - state.thresholdTo) < TINY_DB &&
    Math.abs(state.slope - state.slopeTo) < TINY_DB &&
    Math.abs(state.makeup - state.makeupTo) < TINY_DB
  ) {
    state.threshold = state.thresholdTo;
    state.slope = state.slopeTo;
    state.makeup = state.makeupTo;
    state.settling = false;
  }
}

function gainOf(db: number): number {
  return Math.exp(db / DB_PER_NEPER);
}

function leftAfterStep(seconds: number, sampleRate: number): number {
  return Math.exp(-STEP / (seconds * sampleRate));
}

/** Not a number counts as too small. */
function within(value: number, { min, max }: { readonly min: number; readonly max: number }) {
  return value > min ? Math.min(value, max) : min;
}
