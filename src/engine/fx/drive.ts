/**
 * Drive: the warmth of an amplifier that is turned up, and further up a rasp.
 * Pure, no Web Audio, nothing allocated per block.
 *
 * What comes in goes straight through, not a sample late. Added to it is only
 * what the amplifier would change: overtones of everything below about 3 kHz.
 * Higher up, an "s" or a cymbal stays as clean as it was. The bending is done
 * at four times the sample rate, or the overtones that do not fit under half
 * of it would come back down as notes that nobody played.
 *
 * To use it: one `createDriveState` for each pair of sides, `driveBlock` for
 * every block as it comes, of any size, and `setDrive` whenever the knob is
 * turned: the change is gradual. At 0 the sound passes as it is, to the bit.
 */
import { sound, tidy, within } from './guard';
import { DRIVE_RANGE } from './types';

/** Only what is below this is bent. */
const TOP_HZ = 3000;
/** How far the sound is turned up into the bend when the knob is all the way up. */
const MOST_GAIN = 25;
/** Off centre, so that there are even overtones as well as odd: that is the warm part. */
const LEAN = 0.15;
const LEAN_AT = LEAN / Math.sqrt(1 + LEAN * LEAN);
/** The slope of the bend where it is quiet. */
const LEAN_SLOPE = (1 + LEAN * LEAN) ** -1.5;
/** Bending makes loud sound softer. It is measured over about this long and given back. */
const LOUDNESS_SEC = 0.1;
/** What is much softer than what was measured counts at once, or a room would be lifted after every phrase. */
const RECENT_SEC = 0.012;
/** How many times as strong as the sound of just now the measured one may be. Twice is what any note does. */
const MOST_OLD = 4;
/** The measured levels are never taken as less than this (squared, -80 dB): silence has no loudness. */
const QUIET = 1e-8;
const NOTHING = 1e-20;
/** Slower than any note: what leaning leaves behind. */
const DC_HZ = 8;
/** How quickly a changed setting takes hold. */
const SETTLE_SEC = 0.01;
const TINY = 1e-5;

/**
 * Two filters that halve or double the sample rate, each made of two chains
 * of all-passes. The first keeps what is below 22 kHz and takes 74 dB off what
 * would fold; the second has more room, and takes 89 dB off with half as many.
 */
const NEAR_EVEN = [0.06820407604505636, 0.44867623592608163, 0.799997563689929] as const;
const NEAR_ODD = [0.24027035797224575, 0.6411223671455488, 0.9344822355347644] as const;
const FAR_EVEN = [0.07022405925320405, 0.6845413589235864] as const;
const FAR_ODD = [0.2850862804444172] as const;

/** Where each chain keeps what it needs, in the memory of one side: one place more than it has all-passes. */
const UP_NEAR_EVEN = 0;
const UP_NEAR_ODD = 4;
const UP_FAR_EVEN = 8;
const UP_FAR_ODD = 11;
const DOWN_FAR_EVEN = 13;
const DOWN_FAR_ODD = 16;
const DOWN_NEAR_EVEN = 18;
const DOWN_NEAR_ODD = 22;
const LOW = 26;
const MIDDLE = 28;
const LAST = 29;
const MEMORY = 30;

/** The gains are worked out once for this many samples, with a straight line between. */
const STEP = 32;
/** Room for one step at the sample rate, at twice and at four times that. */
const single = new Float64Array(STEP);
const double = new Float64Array(STEP * 2);
const fourfold = new Float64Array(STEP * 4);

export interface DriveState {
  /** What the knob asks for, and how far there it is. */
  amountTo: number;
  amount: number;
  /** How much of the change is added, 0..1: this fades it in and out. */
  added: number;
  /** How much of the difference is left after one step, for the knob and for the measured levels. */
  readonly settle: number;
  readonly forget: number;
  readonly fall: number;
  readonly leak: number;
  /** The filter that keeps the highs out of it. */
  readonly b: number;
  readonly a1: number;
  readonly a2: number;
  /** The level that goes into the bend and the one that comes out, squared, of both sides together. */
  before: number;
  after: number;
  /** The strongest step of just now, squared like them. */
  recent: number;
  /** At the end of the last step: how far the sound is turned up into the bend, and up again after it. */
  into: number;
  gain: number;
  readonly left: Float64Array;
  readonly right: Float64Array;
}

export function createDriveState(sampleRate: number, amount: number): DriveState {
  const w = Math.tan((Math.PI * TOP_HZ) / sampleRate);
  const norm = 1 / (1 + Math.SQRT2 * w + w * w);
  const state: DriveState = {
    amountTo: 0,
    amount: 0,
    added: 0,
    settle: Math.exp(-STEP / (SETTLE_SEC * sampleRate)),
    forget: Math.exp(-STEP / (LOUDNESS_SEC * sampleRate)),
    fall: Math.exp(-STEP / (RECENT_SEC * sampleRate)),
    leak: 1 - Math.exp((-2 * Math.PI * DC_HZ) / sampleRate),
    b: w * w * norm,
    a1: 2 * (w * w - 1) * norm,
    a2: (1 - Math.SQRT2 * w + w * w) * norm,
    before: 0,
    after: 0,
    recent: 0,
    into: 1,
    gain: 1,
    left: new Float64Array(MEMORY),
    right: new Float64Array(MEMORY),
  };
  setDrive(state, amount);
  // Nothing has been heard yet, so there is nothing to change smoothly from.
  if (state.amountTo > 0) state.added = 1;
  return state;
}

/** 0 is off, 1 all the way up. */
export function setDrive(state: DriveState, amount: number): void {
  state.amountTo = within(amount, DRIVE_RANGE.amount);
  if (state.added > 0 || state.amountTo === 0) return;
  // It has been off: it begins afresh, at the new setting, and is faded in.
  state.amount = state.amountTo;
  state.into = intoFor(state.amount);
  state.gain = 1;
  state.before = 0;
  state.after = 0;
  state.recent = 0;
  state.left.fill(0);
  state.right.fill(0);
}

/** Whether nothing is added, now and until it is set again. */
export function driveIsIdle({ added, amountTo }: DriveState): boolean {
  return added === 0 && amountTo === 0;
}

/** Drive `frames` samples. The outputs may be the inputs. */
export function driveBlock(
  state: DriveState,
  inLeft: Float32Array,
  inRight: Float32Array,
  outLeft: Float32Array,
  outRight: Float32Array,
  frames: number,
): void {
  for (let at = 0; at < frames; at += STEP) {
    const end = Math.min(at + STEP, frames);
    if (driveIsIdle(state)) {
      for (let i = at; i < end; i += 1) {
        outLeft[i] = inLeft[i]!;
        outRight[i] = inRight[i]!;
      }
      continue;
    }
    const { added, into, gain } = state;
    settle(state);
    state.into = intoFor(state.amount);
    state.gain = Math.sqrt((state.before + QUIET) / (state.after + QUIET));
    state.before *= state.forget;
    state.after *= state.forget;
    const old = state.before;
    driveSide(state, state.left, inLeft, outLeft, at, end, added, into, gain);
    driveSide(state, state.right, inRight, outRight, at, end, added, into, gain);
    letGoOfLoud(state, state.before - old);
  }
  tidy(state.left);
  tidy(state.right);
  if (state.before < NOTHING) state.before = 0;
  if (state.after < NOTHING) state.after = 0;
  if (state.recent < NOTHING) state.recent = 0;
}

/**
 * After a loud sound the measured levels take a while to come down, and until
 * then something soft would be made up for as if it were loud. Both are let go
 * of alike, so that what is made up for does not jump.
 */
function letGoOfLoud(state: DriveState, step: number): void {
  state.recent = Math.max(step, state.recent * state.fall);
  const most = (MOST_OLD * state.recent) / (1 - state.forget);
  if (state.before <= most) return;
  state.after *= most / state.before;
  state.before = most;
}

function driveSide(
  state: DriveState,
  memory: Float64Array,
  input: Float32Array,
  output: Float32Array,
  at: number,
  end: number,
  added: number,
  into: number,
  gain: number,
): void {
  const { b, a1, a2, leak } = state;
  const frames = end - at;
  let low1 = memory[LOW]!;
  let low2 = memory[LOW + 1]!;
  for (let i = 0; i < frames; i += 1) {
    const x = sound(input[at + i]!);
    const low = b * x + low1;
    low1 = 2 * b * x - a1 * low + low2;
    low2 = b * x - a2 * low;
    single[i] = low;
  }
  memory[LOW] = low1;
  memory[LOW + 1] = low2;

  chain3(memory, UP_NEAR_EVEN, NEAR_EVEN, single, 0, 1, double, 0, 2, frames);
  chain3(memory, UP_NEAR_ODD, NEAR_ODD, single, 0, 1, double, 1, 2, frames);
  chain2(memory, UP_FAR_EVEN, FAR_EVEN, double, 0, 1, fourfold, 0, 2, frames * 2);
  chain1(memory, UP_FAR_ODD, FAR_ODD, double, 0, 1, fourfold, 1, 2, frames * 2);

  // Only the difference comes back down, so what was there to begin with is not filtered twice.
  const each = 1 / (frames * 4);
  const intoStep = (state.into - into) * each;
  const gainStep = (state.gain - gain) * each;
  // What makes up for being turned up, so that quiet sound comes out as loud as it went in.
  let back = 1 / (into * LEAN_SLOPE);
  const backStep = (1 / (state.into * LEAN_SLOPE) - back) * each;
  let { before, after } = state;
  for (let i = 0; i < frames * 4; i += 1) {
    into += intoStep;
    gain += gainStep;
    back += backStep;
    const x = fourfold[i]!;
    const v = x * into + LEAN;
    // Straight in the middle, and never beyond a certain height.
    const bent = (v / Math.sqrt(1 + v * v) - LEAN_AT) * back;
    before += x * x;
    after += bent * bent;
    fourfold[i] = bent * gain - x;
  }
  state.before = before;
  state.after = after;

  chain2(memory, DOWN_FAR_EVEN, FAR_EVEN, fourfold, 1, 2, double, 0, 1, frames * 2);
  chain1(memory, DOWN_FAR_ODD, FAR_ODD, fourfold, 0, 2, fourfold, 0, 2, frames * 2);
  for (let i = 0; i < frames * 2; i += 1) double[i] = double[i]! + fourfold[i * 2]!;
  chain3(memory, DOWN_NEAR_EVEN, NEAR_EVEN, double, 1, 2, double, 1, 2, frames);
  chain3(memory, DOWN_NEAR_ODD, NEAR_ODD, double, 0, 2, double, 0, 2, frames);

  const addedStep = (state.added - added) / frames;
  let middle = memory[MIDDLE]!;
  let last = memory[LAST]!;
  for (let i = 0; i < frames; i += 1) {
    added += addedStep;
    const now = (double[i * 2]! + double[i * 2 + 1]!) / 8;
    // The mean of two neighbours: nothing is left at the very top, where the filters still let through.
    const change = now + last;
    last = now;
    middle += (change - middle) * leak;
    output[at + i] = sound(input[at + i]!) + (change - middle) * added;
  }
  memory[MIDDLE] = middle;
  memory[LAST] = last;
}

/**
 * All-passes one after another. Each remembers what last went in, which is
 * also what last came out of the one before. It reads every `skip`th sample
 * from `at` on, and writes likewise; both may be the same array and places.
 */
function chain3(
  memory: Float64Array,
  place: number,
  coefficients: readonly [number, number, number],
  from: Float64Array,
  at: number,
  skip: number,
  to: Float64Array,
  toAt: number,
  toSkip: number,
  count: number,
): void {
  const a = coefficients[0];
  const b = coefficients[1];
  const c = coefficients[2];
  let m0 = memory[place]!;
  let m1 = memory[place + 1]!;
  let m2 = memory[place + 2]!;
  let m3 = memory[place + 3]!;
  for (let i = 0; i < count; i += 1) {
    const x = from[at + i * skip]!;
    const y = (x - m1) * a + m0;
    const z = (y - m2) * b + m1;
    m3 = (z - m3) * c + m2;
    m0 = x;
    m1 = y;
    m2 = z;
    to[toAt + i * toSkip] = m3;
  }
  memory[place] = m0;
  memory[place + 1] = m1;
  memory[place + 2] = m2;
  memory[place + 3] = m3;
}

function chain2(
  memory: Float64Array,
  place: number,
  coefficients: readonly [number, number],
  from: Float64Array,
  at: number,
  skip: number,
  to: Float64Array,
  toAt: number,
  toSkip: number,
  count: number,
): void {
  const a = coefficients[0];
  const b = coefficients[1];
  let m0 = memory[place]!;
  let m1 = memory[place + 1]!;
  let m2 = memory[place + 2]!;
  for (let i = 0; i < count; i += 1) {
    const x = from[at + i * skip]!;
    const y = (x - m1) * a + m0;
    m2 = (y - m2) * b + m1;
    m0 = x;
    m1 = y;
    to[toAt + i * toSkip] = m2;
  }
  memory[place] = m0;
  memory[place + 1] = m1;
  memory[place + 2] = m2;
}

function chain1(
  memory: Float64Array,
  place: number,
  coefficients: readonly [number],
  from: Float64Array,
  at: number,
  skip: number,
  to: Float64Array,
  toAt: number,
  toSkip: number,
  count: number,
): void {
  const a = coefficients[0];
  let m0 = memory[place]!;
  let m1 = memory[place + 1]!;
  for (let i = 0; i < count; i += 1) {
    const x = from[at + i * skip]!;
    m1 = (x - m1) * a + m0;
    m0 = x;
    to[toAt + i * toSkip] = m1;
  }
  memory[place] = m0;
  memory[place + 1] = m1;
}

/** The knob is finer at the bottom, where a little is a lot. */
function intoFor(amount: number): number {
  return Math.max(1e-3, MOST_GAIN * amount * amount);
}

function settle(state: DriveState): void {
  const { amountTo, settle: left } = state;
  // On its way out it stays as it is, and is only faded.
  if (amountTo > 0) state.amount = amountTo + (state.amount - amountTo) * left;
  const to = amountTo > 0 ? 1 : 0;
  state.added = to + (state.added - to) * left;
  if (Math.abs(state.added - to) < TINY) state.added = to;
  if (Math.abs(state.amount - amountTo) < TINY) state.amount = amountTo;
}
