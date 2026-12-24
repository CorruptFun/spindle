/**
 * The last thing a mastered song goes through: a wall that no peak gets over,
 * not even between the samples. It hears every peak a few milliseconds before
 * letting it out, so it can turn the song down smoothly in time and never has
 * to cut a wave off. That delay is the same whatever comes in.
 */
import { dbToGain } from '@/lib/audio-math';
import { PEAK_DELAY, PeakReader } from './true-peak';

/** How long the song is held back. Shorter is rougher, longer softens drums before they strike. */
const DELAY_SEC = 0.004;
/** After one peak it lets go this fast. */
const FAST_RELEASE_SEC = 0.07;
/** What it has been taking off for a while it lets go of more slowly, or loud songs would pump and low notes growl. */
const SLOW_RELEASE_SEC = 0.5;
/** Taking off less than this, a thousandth of a dB, it stops altogether. */
const TINY = 1e-4;
/** Longest block worked on at once. */
const PIECE = 128;
/**
 * What is taken off is counted in whole steps of this size, always rounded
 * up. Sums of whole numbers are exact, so after any amount of work the limiter
 * comes back to exactly nothing.
 */
const STEPS = 2 ** 28;
/** A sample this large is a fault somewhere, not sound. */
const NOT_SOUND = 1e6;

export function limiterDelayFrames(sampleRate: number): number {
  return Math.round(DELAY_SEC * sampleRate);
}

export class Limiter {
  /** The most it has taken off, in dB from 0 up, since someone last put this back to 0. */
  most = 0;

  private ceiling: number;
  private readonly readers = [new PeakReader(), new PeakReader()] as const;
  private readonly peaks = [new Float32Array(PIECE), new Float32Array(PIECE)] as const;
  private lastPeak = 0;

  /** The song, held back. */
  private readonly delay: number;
  private readonly held: readonly [Float32Array, Float32Array];
  private at = 0;

  /**
   * How much must be taken off, for as long as any of the peaks in sight needs it: a queue of
   * values that only fall, each with the frame it came in with.
   */
  private readonly window: number;
  private readonly queue: Float64Array;
  private readonly cameAt: Float64Array;
  private head = 0;
  private length = 0;
  private frame = 0;

  private readonly fast: number;
  private readonly slow: number;
  private reduction = 0;
  private lasting = 0;

  /** Two running means after each other turn every step into a soft bend. As sums, divided once. */
  private readonly first: RunningSum;
  private readonly second: RunningSum;
  private readonly whole: number;

  constructor(sampleRate: number, ceilingDb: number) {
    this.ceiling = dbToGain(ceilingDb);
    this.delay = limiterDelayFrames(sampleRate);
    this.held = [new Float32Array(this.delay), new Float32Array(this.delay)];
    // A peak is known PEAK_DELAY frames after its sample came in. What is left is for turning down.
    const ahead = this.delay - PEAK_DELAY;
    const half = ahead >> 1;
    this.first = new RunningSum(half + 1);
    this.second = new RunningSum(ahead - half + 1);
    this.whole = 1 / ((half + 1) * (ahead - half + 1) * STEPS);
    this.window = ahead + 1;
    this.queue = new Float64Array(this.window);
    this.cameAt = new Float64Array(this.window);
    this.fast = Math.exp(-1 / (FAST_RELEASE_SEC * sampleRate));
    this.slow = Math.exp(-1 / (SLOW_RELEASE_SEC * sampleRate));
  }

  setCeiling(ceilingDb: number): void {
    this.ceiling = dbToGain(ceilingDb);
  }

  /** In place. What comes out is what went in `limiterDelayFrames` ago. */
  run(left: Float32Array, right: Float32Array, frames: number): void {
    for (let at = 0; at < frames; at += PIECE) {
      this.piece(left, right, at, Math.min(PIECE, frames - at));
    }
  }

  private piece(left: Float32Array, right: Float32Array, from: number, frames: number): void {
    const { peaks, readers, held, ceiling, delay, first, second, whole } = this;
    for (let i = from; i < from + frames; i += 1) {
      if (!(Math.abs(left[i]!) < NOT_SOUND)) left[i] = 0;
      if (!(Math.abs(right[i]!) < NOT_SOUND)) right[i] = 0;
    }
    readers[0].read(left.subarray(from, from + frames), frames, ceiling, peaks[0]);
    readers[1].read(right.subarray(from, from + frames), frames, ceiling, peaks[1]);
    let { at, lastPeak } = this;
    let deepest = 0;
    for (let i = 0; i < frames; i += 1) {
      const peak = Math.max(peaks[0][i]!, peaks[1][i]!);
      // A peak between two samples belongs to both of them.
      const top = peak > lastPeak ? peak : lastPeak;
      lastPeak = peak;
      const wanted = this.inSight(top > ceiling ? 1 - ceiling / top : 0);
      const taken = second.push(first.push(this.release(wanted))) * whole;
      if (taken > deepest) deepest = taken;
      const gain = 1 - taken;
      const l = held[0][at]!;
      const r = held[1][at]!;
      held[0][at] = left[from + i]!;
      held[1][at] = right[from + i]!;
      at += 1;
      if (at === delay) at = 0;
      left[from + i] = l * gain;
      right[from + i] = r * gain;
    }
    this.at = at;
    this.lastPeak = lastPeak;
    if (deepest > 0) this.most = Math.max(this.most, -20 * Math.log10(1 - deepest));
  }

  /** The most that any peak still in the window asks for. */
  private inSight(value: number): number {
    const { queue, cameAt, window } = this;
    this.frame += 1;
    if (this.length > 0 && cameAt[this.head]! <= this.frame - window) {
      this.head = this.head + 1 === window ? 0 : this.head + 1;
      this.length -= 1;
    }
    if (value === 0 && this.length === 0) return 0;
    // What asks for less than this and came before it will never be needed.
    while (this.length > 0) {
      let last = this.head + this.length - 1;
      if (last >= window) last -= window;
      if (queue[last]! > value) break;
      this.length -= 1;
    }
    let next = this.head + this.length;
    if (next >= window) next -= window;
    queue[next] = value;
    cameAt[next] = this.frame;
    this.length += 1;
    return queue[this.head]!;
  }

  /** Never less than is wanted, and back to that quickly at first, then slowly. In whole steps. */
  private release(wanted: number): number {
    if (wanted === 0 && this.reduction === 0 && this.lasting === 0) return 0;
    const lasting = wanted + (this.lasting - wanted) * this.slow;
    const falling = lasting + (this.reduction - lasting) * this.fast;
    // Too little to be heard: done.
    const rest = wanted === 0 && falling < TINY && lasting < TINY;
    this.lasting = rest ? 0 : lasting;
    this.reduction = rest ? 0 : Math.max(wanted, Math.min(falling, this.reduction));
    return Math.ceil(this.reduction * STEPS);
  }
}

/** The last `length` values added up. Exact, as long as they are whole numbers. */
class RunningSum {
  private readonly values: Float64Array;
  private at = 0;
  private sum = 0;

  constructor(length: number) {
    this.values = new Float64Array(length);
  }

  push(value: number): number {
    const { values, at } = this;
    this.sum += value - values[at]!;
    values[at] = value;
    this.at = at + 1 === values.length ? 0 : at + 1;
    return this.sum;
  }
}
