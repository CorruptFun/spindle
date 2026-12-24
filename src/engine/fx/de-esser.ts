/**
 * The de-esser: turns down sharp "s" sounds while they last, and only their
 * highs. Pure, no Web Audio, nothing allocated per block.
 *
 * An "s" is not known by how loud it is but by where it lies: almost all of it
 * is high up, while a sung vowel is almost all below. So it works alike on a
 * loud recording and on a soft one, and a bright voice is left alone. What
 * turns the highs down is a shelf that is flat, and changes not a bit, until
 * there is something to do. It does not look ahead, so it adds no delay.
 */
import { sound, tidy, within } from './guard';
import { DE_ESSER_RANGE, type DeEsser } from './types';

/** The gain is worked out once for this many samples, with a straight line between. */
const STEP = 8;
/** What the knob takes off the highs of a clear "s" all the way up. */
const MOST_DB = 20;
/** Where the shelf turns and where the highs begin that it listens for, against the knob. */
const SHELF = 0.8;
const LISTEN = 0.8;
/** How much of the sound's energy is in the highs: up to here it is no "s", and from there on nothing else. */
const NO_ESS = 0.12;
const ESS = 0.45;
/** Over how long that is judged. */
const JUDGE_SEC = 0.003;
const ATTACK_SEC = 0.001;
const RELEASE_SEC = 0.04;
const SETTLE_SEC = 0.01;
/** Below this (squared, -100 dB) there is nothing to judge. */
const QUIET = 1e-10;
/** Less than this cannot be heard. */
const TINY_DB = 1e-3;
const NEPERS = Math.LN10 / 40;

export interface DeEsserState {
  readonly sampleRate: number;
  /** What the settings ask for in dB, and how far there it is. */
  mostTo: number;
  most: number;
  /** The shelf's corner and the listening filter's, as the filters want them. */
  corner: number;
  listen: number;
  readonly settle: number;
  readonly judge: number;
  readonly attack: number;
  readonly release: number;
  /** The energy of the highs and of everything, of both sides together. */
  highs: number;
  all: number;
  /** What is taken off just now, in dB from 0 up. */
  reduction: number;
  /** For each side what the shelf remembers, and then what the listening filter does. */
  readonly left: Float64Array;
  readonly right: Float64Array;
}

export function createDeEsserState(sampleRate: number, settings: DeEsser): DeEsserState {
  const left = (seconds: number) => Math.exp(-STEP / (seconds * sampleRate));
  const state: DeEsserState = {
    sampleRate,
    mostTo: 0,
    most: 0,
    corner: 0,
    listen: 0,
    settle: left(SETTLE_SEC),
    judge: Math.exp(-1 / (JUDGE_SEC * sampleRate)),
    attack: left(ATTACK_SEC),
    release: left(RELEASE_SEC),
    highs: 0,
    all: 0,
    reduction: 0,
    left: new Float64Array(4),
    right: new Float64Array(4),
  };
  setDeEsser(state, settings);
  state.most = state.mostTo;
  return state;
}

export function setDeEsser(state: DeEsserState, { on, amount, hz }: DeEsser): void {
  const { sampleRate } = state;
  const at = within(hz, DE_ESSER_RANGE.hz);
  // The knob goes higher than the slowest recordings do.
  const tuned = (share: number) => Math.tan(Math.PI * Math.min(0.45, (at * share) / sampleRate));
  state.mostTo = on ? MOST_DB * within(amount, DE_ESSER_RANGE.amount) : 0;
  state.corner = tuned(SHELF);
  state.listen = tuned(LISTEN);
}

/** Whether it changes nothing, now and until it is set again. */
export function deEsserIsIdle({ mostTo, most, reduction }: DeEsserState): boolean {
  return mostTo === 0 && most === 0 && reduction === 0;
}

/** De-ess `frames` samples. The outputs may be the inputs. */
export function deEssBlock(
  state: DeEsserState,
  inLeft: Float32Array,
  inRight: Float32Array,
  outLeft: Float32Array,
  outRight: Float32Array,
  frames: number,
): void {
  if (deEsserIsIdle(state)) {
    for (let i = 0; i < frames; i += 1) {
      outLeft[i] = inLeft[i]!;
      outRight[i] = inRight[i]!;
    }
    return;
  }
  for (let at = 0; at < frames; at += STEP) {
    const end = Math.min(at + STEP, frames);
    listen(state, state.left, inLeft, at, end);
    listen(state, state.right, inRight, at, end);
    const share = state.highs / (state.all + QUIET);
    const ess = Math.min(1, Math.max(0, (share - NO_ESS) / (ESS - NO_ESS)));
    const forget = state.judge ** (end - at);
    state.highs *= forget;
    state.all *= forget;

    state.most = state.mostTo + (state.most - state.mostTo) * state.settle;
    if (Math.abs(state.most - state.mostTo) < TINY_DB) state.most = state.mostTo;
    const from = state.reduction;
    const wanted = ess * state.most;
    const left = wanted > from ? state.attack : state.release;
    state.reduction = wanted + (from - wanted) * left;
    if (wanted === 0 && state.reduction < TINY_DB) state.reduction = 0;

    shelve(state, state.left, inLeft, outLeft, at, end, from);
    shelve(state, state.right, inRight, outRight, at, end, from);
  }
  tidy(state.left);
  tidy(state.right);
}

/** Add to what is known of the sound's energy, high up and altogether. */
function listen(
  state: DeEsserState,
  memory: Float64Array,
  input: Float32Array,
  at: number,
  end: number,
): void {
  const { listen: g } = state;
  const a1 = 1 / (1 + g * (g + Math.SQRT2));
  const a2 = g * a1;
  const a3 = g * a2;
  let s1 = memory[2]!;
  let s2 = memory[3]!;
  let { highs, all } = state;
  for (let i = at; i < end; i += 1) {
    const x = sound(input[i]!);
    const v3 = x - s2;
    const v1 = a1 * s1 + a2 * v3;
    const v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1;
    s2 = 2 * v2 - s2;
    const high = x - Math.SQRT2 * v1 - v2;
    highs += high * high;
    all += x * x;
  }
  memory[2] = s1;
  memory[3] = s2;
  state.highs = highs;
  state.all = all;
}

/** Turn the highs down, from `from` dB at the beginning to what is taken off now. */
function shelve(
  state: DeEsserState,
  memory: Float64Array,
  input: Float32Array,
  output: Float32Array,
  at: number,
  end: number,
  from: number,
): void {
  const { corner, reduction } = state;
  const start = Math.exp(-from * NEPERS);
  const stop = Math.exp(-reduction * NEPERS);
  const g = corner * Math.sqrt(stop);
  const a1 = 1 / (1 + g * (g + Math.SQRT2));
  const a2 = g * a1;
  const a3 = g * a2;
  const each = 1 / (end - at);
  // How much of the sound itself, of its middle and of its lows make up what comes out.
  let m0 = start * start;
  let m1 = Math.SQRT2 * (1 - start) * start;
  let m2 = 1 - start * start;
  const step0 = (stop * stop - m0) * each;
  const step1 = (Math.SQRT2 * (1 - stop) * stop - m1) * each;
  const step2 = (1 - stop * stop - m2) * each;
  const flat = from === 0 && reduction === 0;
  let s1 = memory[0]!;
  let s2 = memory[1]!;
  for (let i = at; i < end; i += 1) {
    const x = sound(input[i]!);
    const v3 = x - s2;
    const v1 = a1 * s1 + a2 * v3;
    const v2 = s2 + a2 * s1 + a3 * v3;
    s1 = 2 * v1 - s1;
    s2 = 2 * v2 - s2;
    m0 += step0;
    m1 += step1;
    m2 += step2;
    output[i] = flat ? x : m0 * x + m1 * v1 + m2 * v2;
  }
  memory[0] = s1;
  memory[1] = s2;
}
