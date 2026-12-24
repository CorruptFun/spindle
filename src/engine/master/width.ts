/** How far apart left and right are. What both share is never touched, so a mono speaker plays the same as before. */
import { clamp } from '@/lib/audio-math';
import { Glide, PIECE, settled, tuned } from './filter';
import { MASTER_RANGE } from './types';

const K = Math.SQRT2;

/**
 * Narrower turns the difference between the sides down. Wider turns it up, but
 * only above the split: there the lows go towards the middle by as much, where a
 * big speaker, a record and a phone all want them.
 */
export class Width {
  private readonly sampleRate: number;
  private readonly width: Glide;
  /** Where the lows end, in octaves. */
  private readonly split: Glide;
  private s1 = 0;
  private s2 = 0;
  private asleep = true;

  constructor(sampleRate: number, width: number, splitHz: number) {
    this.sampleRate = sampleRate;
    this.width = new Glide(within(width), sampleRate);
    this.split = new Glide(Math.log2(splitHz), sampleRate);
  }

  set(width: number, splitHz: number): void {
    this.width.set(within(width));
    this.split.set(Math.log2(splitHz));
  }

  /** In place. */
  run(left: Float32Array, right: Float32Array, frames: number): void {
    for (let at = 0; at < frames; at += PIECE) {
      this.piece(left, right, at, Math.min(PIECE, frames - at));
    }
  }

  private piece(left: Float32Array, right: Float32Array, from: number, frames: number): void {
    const { width, split } = this;
    width.step();
    if (width.rests(1)) {
      this.asleep = true;
      return;
    }
    if (this.asleep) {
      this.asleep = false;
      split.jump();
      this.s1 = 0;
      this.s2 = 0;
    }
    split.step();
    const g = tuned(2 ** split.now, this.sampleRate);
    const a1 = 1 / (1 + g * (g + K));
    const a2 = g * a1;
    const a3 = g * a2;
    let { s1, s2 } = this;
    let all = shareOfAll(width.was);
    let above = shareAbove(width.was);
    const allStep = (shareOfAll(width.now) - all) / frames;
    const aboveStep = (shareAbove(width.now) - above) / frames;
    for (let i = from; i < from + frames; i += 1) {
      all += allStep;
      above += aboveStep;
      const l = left[i]!;
      const r = right[i]!;
      const both = (l + r) / 2;
      const apart = (l - r) / 2;
      const over = apart - s2;
      const middle = a1 * s1 + a2 * over;
      const low = s2 + a2 * s1 + a3 * over;
      s1 = 2 * middle - s1;
      s2 = 2 * low - s2;
      const now = apart * all + (apart - K * middle - low) * above;
      left[i] = both + now;
      right[i] = both - now;
    }
    this.s1 = settled(s1);
    this.s2 = settled(s2);
  }
}

function within(width: number): number {
  return clamp(width, MASTER_RANGE.width.min, MASTER_RANGE.width.max);
}
/** How much of the difference stays as it is, and how much more there is of its part above the split. */
function shareOfAll(width: number): number {
  return width <= 1 ? width : 2 - width;
}
function shareAbove(width: number): number {
  return width <= 1 ? 0 : 2 * (width - 1);
}
