/** Filters for a stereo sound that can be turned while it plays. Pure, nothing allocated while running. */

/** Work is done in pieces of this many frames. A knob that is being turned moves on once for each. */
export const PIECE = 64;
/** How quickly a changed setting takes hold. A whole song in motion needs a softer hand than one track. */
const SETTLE_SEC = 0.02;
/** Below this a filter's memory is as good as empty. Numbers much smaller are slow to work with. */
const EMPTY = 1e-20;

/** A setting on its way to where it was put. */
export class Glide {
  /** Where it is at the end of this piece, and where it was at the end of the last. */
  now: number;
  was: number;
  private to: number;
  private readonly left: number;
  private readonly tiny: number;

  constructor(value: number, sampleRate: number, tiny = 1e-4) {
    this.now = value;
    this.was = value;
    this.to = value;
    this.left = Math.exp(-PIECE / (SETTLE_SEC * sampleRate));
    this.tiny = tiny;
  }

  set(to: number): void {
    this.to = to;
  }

  /** Go there at once: nobody hears it. */
  jump(): void {
    this.now = this.to;
    this.was = this.to;
  }

  /** One piece further. */
  step(): void {
    this.was = this.now;
    if (this.now === this.to) return;
    const next = this.to + (this.now - this.to) * this.left;
    this.now = Math.abs(next - this.to) < this.tiny ? this.to : next;
  }

  /** It was there before this piece began, and still is. */
  get still(): boolean {
    return this.was === this.to && this.now === this.to;
  }

  /** It is at `value` and staying there. */
  rests(value: number): boolean {
    return this.still && this.to === value;
  }
}

/** Where the five numbers of a filter's two poles and the three of its mix are. */
const A1 = 0;
const A2 = 1;
const A3 = 2;
const M0 = 3;
const M1 = 4;
const M2 = 5;
const SIZE = 6;

/**
 * One filter with two poles over both sides, in the form that keeps the
 * energy in its memory when it is retuned: moving it never thumps. What comes
 * out is a mix of the sound itself, its middle and its lows, which is enough to
 * make every shape an equaliser needs.
 */
export class StereoFilter {
  private readonly now = new Float64Array(SIZE);
  private readonly to = new Float64Array(SIZE);
  private readonly memory = new Float64Array(4);
  private moving = false;

  /**
   * `g` is how high it is tuned (see `tuned`), `k` one over its Q, the rest how
   * much there is of the sound, its middle and its lows. Reached at the end of
   * the next run.
   */
  shape(g: number, k: number, m0: number, m1: number, m2: number): void {
    const { to } = this;
    to[A1] = 1 / (1 + g * (g + k));
    to[A2] = g * to[A1];
    to[A3] = g * to[A2];
    to[M0] = m0;
    to[M1] = m1;
    to[M2] = m2;
    this.moving = true;
  }

  /** Begin afresh, already in the shape it was given. */
  restart(): void {
    this.memory.fill(0);
    this.now.set(this.to);
    this.moving = false;
  }

  /** In place. */
  run(left: Float32Array, right: Float32Array, from: number, frames: number): void {
    this.side(left, 0, from, frames);
    this.side(right, 2, from, frames);
    if (this.moving) this.now.set(this.to);
    this.moving = false;
  }

  private side(samples: Float32Array, place: number, from: number, frames: number): void {
    const { now, to, memory, moving } = this;
    let a1 = now[A1]!;
    let a2 = now[A2]!;
    let a3 = now[A3]!;
    let m0 = now[M0]!;
    let m1 = now[M1]!;
    let m2 = now[M2]!;
    let s1 = memory[place]!;
    let s2 = memory[place + 1]!;
    const each = moving ? 1 / frames : 0;
    const a1Step = (to[A1]! - a1) * each;
    const a2Step = (to[A2]! - a2) * each;
    const a3Step = (to[A3]! - a3) * each;
    const m0Step = (to[M0]! - m0) * each;
    const m1Step = (to[M1]! - m1) * each;
    const m2Step = (to[M2]! - m2) * each;
    for (let i = from; i < from + frames; i += 1) {
      if (moving) {
        a1 += a1Step;
        a2 += a2Step;
        a3 += a3Step;
        m0 += m0Step;
        m1 += m1Step;
        m2 += m2Step;
      }
      const x = samples[i]!;
      const v3 = x - s2;
      const middle = a1 * s1 + a2 * v3;
      const low = s2 + a2 * s1 + a3 * v3;
      s1 = 2 * middle - s1;
      s2 = 2 * low - s2;
      samples[i] = m0 * x + m1 * middle + m2 * low;
    }
    memory[place] = settled(s1);
    memory[place + 1] = settled(s2);
  }
}

/** How high a filter is tuned, as the filters here want it. */
export function tuned(hz: number, sampleRate: number): number {
  return Math.tan(Math.PI * Math.min(0.49, hz / sampleRate));
}

export function settled(value: number): number {
  return Math.abs(value) < EMPTY ? 0 : value;
}
