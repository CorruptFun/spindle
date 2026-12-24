/**
 * Three compressors, for the lows, the middle and the highs.
 *
 * The sound is split by filters whose parts add up again to every pitch at
 * the level it had (Linkwitz-Riley, 24 dB an octave). Only its phase is turned,
 * as in any such split, so while the bands are off none of it is there at all.
 */
import { dbToGain } from '@/lib/audio-math';
import {
  compressBlock,
  createCompressorState,
  setCompressor,
  type CompressorState,
} from '../fx/compressor';
import { Glide, PIECE, settled, tuned } from './filter';
import type { MasterBand, MasterBands } from './types';

/** How gradually each band sets in around its threshold. */
const KNEE_DB = 6;
/** One over the Q of the filters the splits are made of. */
const K = Math.SQRT2;
/** Two numbers for each of the five filters of a side. */
const MEMORY = 10;

const PARTS = ['low', 'mid', 'high'] as const;

/** One of the three, after the split. */
class Part {
  readonly left = new Float32Array(PIECE);
  readonly right = new Float32Array(PIECE);
  readonly gain: Glide;
  readonly compressor: CompressorState;

  constructor(sampleRate: number, settings: MasterBands, band: MasterBand) {
    this.gain = new Glide(dbToGain(band.gainDb), sampleRate, 1e-6);
    this.compressor = createCompressorState(sampleRate, forCompressor(settings, band));
  }

  set(settings: MasterBands, band: MasterBand): void {
    this.gain.set(dbToGain(band.gainDb));
    setCompressor(this.compressor, forCompressor(settings, band));
  }

  /** Let go of what it was holding when it was last heard. */
  restart(): void {
    this.compressor.held = 0;
    this.compressor.reduction = 0;
  }

  squeeze(frames: number): void {
    const { compressor, left, right } = this;
    compressBlock(compressor, left, right, left, right, frames);
  }
}

function forCompressor({ attackMs, releaseMs }: MasterBands, { thresholdDb, ratio }: MasterBand) {
  return {
    on: true,
    thresholdDb,
    ratio,
    attackMs,
    releaseMs,
    makeupDb: 0,
    kneeDb: KNEE_DB,
    mix: 1,
  };
}

export class ThreeBands {
  private readonly sampleRate: number;
  private readonly low: Part;
  private readonly mid: Part;
  private readonly high: Part;
  private readonly parts: readonly Part[];
  /** Where the splits are, in octaves. */
  private readonly lowSplit: Glide;
  private readonly highSplit: Glide;
  /** How much of the split sound is heard, and how much of it as it came in. */
  private readonly heard: Glide;
  private readonly memory = [new Float64Array(MEMORY), new Float64Array(MEMORY)] as const;
  private asleep = true;

  constructor(sampleRate: number, settings: MasterBands) {
    this.sampleRate = sampleRate;
    this.low = new Part(sampleRate, settings, settings.low);
    this.mid = new Part(sampleRate, settings, settings.mid);
    this.high = new Part(sampleRate, settings, settings.high);
    this.parts = [this.low, this.mid, this.high];
    this.lowSplit = new Glide(Math.log2(settings.lowHz), sampleRate);
    this.highSplit = new Glide(Math.log2(settings.highHz), sampleRate);
    this.heard = new Glide(settings.on ? 1 : 0, sampleRate);
  }

  set(settings: MasterBands): void {
    PARTS.forEach((name) => this[name].set(settings, settings[name]));
    this.lowSplit.set(Math.log2(settings.lowHz));
    this.highSplit.set(Math.log2(settings.highHz));
    this.heard.set(settings.on ? 1 : 0);
  }

  /** In place. */
  run(left: Float32Array, right: Float32Array, frames: number): void {
    for (let at = 0; at < frames; at += PIECE) {
      this.piece(left, right, at, Math.min(PIECE, frames - at));
    }
  }

  private piece(left: Float32Array, right: Float32Array, from: number, frames: number): void {
    const { heard, low, mid, high, memory, lowSplit, highSplit } = this;
    heard.step();
    if (heard.rests(0)) {
      this.asleep = true;
      return;
    }
    if (this.asleep) {
      this.asleep = false;
      lowSplit.jump();
      highSplit.jump();
      memory[0].fill(0);
      memory[1].fill(0);
      for (const part of this.parts) {
        part.restart();
        part.gain.jump();
      }
    }
    lowSplit.step();
    highSplit.step();
    for (const part of this.parts) part.gain.step();
    const lowG = tuned(2 ** lowSplit.now, this.sampleRate);
    const highG = tuned(2 ** highSplit.now, this.sampleRate);
    split(left, from, frames, memory[0], lowG, highG, low.left, mid.left, high.left);
    split(right, from, frames, memory[1], lowG, highG, low.right, mid.right, high.right);
    for (const part of this.parts) part.squeeze(frames);
    this.add(left, from, frames, low.left, mid.left, high.left);
    this.add(right, from, frames, low.right, mid.right, high.right);
  }

  /** The parts back together, with as much of the sound as it came in as there should be. */
  private add(
    samples: Float32Array,
    from: number,
    frames: number,
    low: Float32Array,
    mid: Float32Array,
    high: Float32Array,
  ): void {
    const { heard } = this;
    const each = 1 / frames;
    let lowGain = this.low.gain.was;
    let midGain = this.mid.gain.was;
    let highGain = this.high.gain.was;
    let share = heard.was;
    const lowStep = (this.low.gain.now - lowGain) * each;
    const midStep = (this.mid.gain.now - midGain) * each;
    const highStep = (this.high.gain.now - highGain) * each;
    const shareStep = (heard.now - share) * each;
    for (let i = 0; i < frames; i += 1) {
      lowGain += lowStep;
      midGain += midStep;
      highGain += highStep;
      share += shareStep;
      const parts = low[i]! * lowGain + mid[i]! * midGain + high[i]! * highGain;
      samples[from + i] = samples[from + i]! * (1 - share) + parts * share;
    }
  }
}

/**
 * One side into three. Two filters with two poles in a row give the lows; what
 * the first of them turned in phase, less the lows, is all the rest. The lows
 * then go through the turn of the second split too, or they would no longer fit
 * the others.
 */
function split(
  input: Float32Array,
  from: number,
  frames: number,
  memory: Float64Array,
  lowG: number,
  highG: number,
  low: Float32Array,
  mid: Float32Array,
  high: Float32Array,
): void {
  const a1 = 1 / (1 + lowG * (lowG + K));
  const a2 = lowG * a1;
  const a3 = lowG * a2;
  const b1 = 1 / (1 + highG * (highG + K));
  const b2 = highG * b1;
  const b3 = highG * b2;
  let s0 = memory[0]!;
  let s1 = memory[1]!;
  let s2 = memory[2]!;
  let s3 = memory[3]!;
  let s4 = memory[4]!;
  let s5 = memory[5]!;
  let s6 = memory[6]!;
  let s7 = memory[7]!;
  let s8 = memory[8]!;
  let s9 = memory[9]!;
  for (let i = 0; i < frames; i += 1) {
    const x = input[from + i]!;

    // The low split.
    let over = x - s1;
    let middle = a1 * s0 + a2 * over;
    let lows = s1 + a2 * s0 + a3 * over;
    s0 = 2 * middle - s0;
    s1 = 2 * lows - s1;
    const turned = x - 2 * K * middle;
    over = lows - s3;
    middle = a1 * s2 + a2 * over;
    lows = s3 + a2 * s2 + a3 * over;
    s2 = 2 * middle - s2;
    s3 = 2 * lows - s3;
    const rest = turned - lows;

    // The high split, of what is above the lows.
    over = rest - s5;
    middle = b1 * s4 + b2 * over;
    let mids = s5 + b2 * s4 + b3 * over;
    s4 = 2 * middle - s4;
    s5 = 2 * mids - s5;
    const turnedRest = rest - 2 * K * middle;
    over = mids - s7;
    middle = b1 * s6 + b2 * over;
    mids = s7 + b2 * s6 + b3 * over;
    s6 = 2 * middle - s6;
    s7 = 2 * mids - s7;

    // The lows, turned as the others were.
    over = lows - s9;
    middle = b1 * s8 + b2 * over;
    const under = s9 + b2 * s8 + b3 * over;
    s8 = 2 * middle - s8;
    s9 = 2 * under - s9;

    low[i] = lows - 2 * K * middle;
    mid[i] = mids;
    high[i] = turnedRest - mids;
  }
  memory[0] = settled(s0);
  memory[1] = settled(s1);
  memory[2] = settled(s2);
  memory[3] = settled(s3);
  memory[4] = settled(s4);
  memory[5] = settled(s5);
  memory[6] = settled(s6);
  memory[7] = settled(s7);
  memory[8] = settled(s8);
  memory[9] = settled(s9);
}
