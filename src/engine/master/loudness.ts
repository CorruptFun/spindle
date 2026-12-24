/**
 * How loud something sounds: ITU-R BS.1770-4 with its two gates, the range by
 * EBU Tech 3342 and the true peak. Pure, no Web Audio.
 */
import type { Loudness } from './types';
import { PEAK_DELAY, PeakReader } from './true-peak';

/** Loudness is worked out from pieces of 100 ms: four make a block, thirty the short-term window. */
const HOP_SEC = 0.1;
const BLOCK_HOPS = 4;
const SHORT_HOPS = 30;
/** Quieter than this does not count at all, in LUFS. */
const SILENCE_LUFS = -70;
/** Nor does what is this much quieter than the rest: for the loudness, and for the range. */
const LOUDNESS_GATE_LU = -10;
const RANGE_GATE_LU = -20;
/** The softest and the loudest moments that count for the range. */
const RANGE_LOW = 0.1;
const RANGE_HIGH = 0.95;
/** A sample this large is a fault somewhere, not sound. */
const NOT_SOUND = 1e6;

/** Mean square of the weighted sound, both sides added, to LUFS and back. */
function toLufs(power: number): number {
  return power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity;
}
function toPower(lufs: number): number {
  return 10 ** ((lufs + 0.691) / 10);
}

/**
 * The two filters that make a level into a loudness: highs up by 4 dB, as the
 * head does, and lows taken away. BS.1770 gives them as numbers for 48 kHz;
 * these are the analogue filters behind those numbers, so that any rate will do.
 */
function weighting(sampleRate: number): Float64Array {
  const shelf = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  const shelfQ = 0.7071752369554196;
  const high = 10 ** (3.999843853973347 / 20);
  const mid = high ** 0.4996667741545416;
  const s0 = 1 + shelf / shelfQ + shelf * shelf;
  const cut = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  const cutQ = 0.5003270373238773;
  const c0 = 1 + cut / cutQ + cut * cut;
  return Float64Array.of(
    (high + (mid * shelf) / shelfQ + shelf * shelf) / s0,
    (2 * (shelf * shelf - high)) / s0,
    (high - (mid * shelf) / shelfQ + shelf * shelf) / s0,
    (2 * (shelf * shelf - 1)) / s0,
    (1 - shelf / shelfQ + shelf * shelf) / s0,
    (2 * (cut * cut - 1)) / c0,
    (1 - cut / cutQ + cut * cut) / c0,
  );
}

/** One side, weighted. Adds up the squares of what comes out. */
class Weighing {
  private readonly weights: Float64Array;
  private readonly state = new Float64Array(4);

  constructor(weights: Float64Array) {
    this.weights = weights;
  }

  power(samples: Float32Array, from: number, to: number): number {
    const { weights, state } = this;
    const b0 = weights[0]!;
    const b1 = weights[1]!;
    const b2 = weights[2]!;
    const a1 = weights[3]!;
    const a2 = weights[4]!;
    const c1 = weights[5]!;
    const c2 = weights[6]!;
    let s1 = state[0]!;
    let s2 = state[1]!;
    let t1 = state[2]!;
    let t2 = state[3]!;
    let sum = 0;
    for (let i = from; i < to; i += 1) {
      let x = samples[i]!;
      if (!(x < NOT_SOUND && x > -NOT_SOUND)) x = 0;
      const y = b0 * x + s1;
      s1 = b1 * x - a1 * y + s2;
      s2 = b2 * x - a2 * y;
      const z = y + t1;
      t1 = -2 * y - c1 * z + t2;
      t2 = y - c2 * z;
      sum += z * z;
    }
    // Left alone in silence these would shrink for ever, through numbers that are slow to work with.
    state[0] = settled(s1);
    state[1] = settled(s2);
    state[2] = settled(t1);
    state[3] = settled(t2);
    return sum;
  }
}

function settled(value: number): number {
  return Math.abs(value) < 1e-20 ? 0 : value;
}

/** Cuts what comes in into hops, and hands over the mean square of each. */
class Hops {
  readonly frames: number;
  /** Frames of the hop being filled, and their squares so far. */
  filled = 0;
  sum = 0;
  private readonly left: Weighing;
  private readonly right: Weighing;
  private readonly onHop: (power: number) => void;

  constructor(sampleRate: number, onHop: (power: number) => void) {
    this.frames = Math.round(HOP_SEC * sampleRate);
    const weights = weighting(sampleRate);
    this.left = new Weighing(weights);
    this.right = new Weighing(weights);
    this.onHop = onHop;
  }

  push(left: Float32Array, right: Float32Array, frames: number): void {
    for (let at = 0; at < frames;) {
      const to = Math.min(frames, at + this.frames - this.filled);
      this.sum += this.left.power(left, at, to) + this.right.power(right, at, to);
      this.filled += to - at;
      at = to;
      if (this.filled < this.frames) continue;
      this.onHop(this.sum / this.frames);
      this.filled = 0;
      this.sum = 0;
    }
  }
}

/** The loudness of the last three seconds. For a meter: nothing is allocated while it runs. */
export class ShortTermMeter {
  private readonly ring = new Float64Array(SHORT_HOPS);
  private at = 0;
  private readonly hops: Hops;

  constructor(sampleRate: number) {
    this.hops = new Hops(sampleRate, (power) => {
      this.ring[this.at] = power;
      this.at = (this.at + 1) % SHORT_HOPS;
    });
  }

  push(left: Float32Array, right: Float32Array, frames: number): void {
    this.hops.push(left, right, frames);
  }

  /** In LUFS, and -Infinity below what counts as sound. */
  shortTerm(): number {
    let sum = 0;
    for (let i = 0; i < SHORT_HOPS; i += 1) sum += this.ring[i]!;
    const lufs = toLufs(sum / SHORT_HOPS);
    return lufs > SILENCE_LUFS ? lufs : -Infinity;
  }
}

/** Measures a whole song as it goes by. */
export class LoudnessMeter {
  private readonly hops: Hops;
  private readonly powers: number[] = [];
  private readonly readers = [new PeakReader(), new PeakReader()] as const;
  private readonly readings = new Float32Array(1024);
  private readonly silence = new Float32Array(PEAK_DELAY);
  private peak = 0;

  constructor(sampleRate: number) {
    this.hops = new Hops(sampleRate, (power) => void this.powers.push(power));
  }

  push(left: Float32Array, right: Float32Array, frames: number): void {
    this.hops.push(left, right, frames);
    this.readPeaks(this.readers[0], left, frames);
    // The same samples on both sides are the same peaks. Its reader is then never used at all.
    if (right !== left) this.readPeaks(this.readers[1], right, frames);
  }

  /** All that has gone by. Nothing can be added after this. */
  result(): Loudness {
    // The readings trail the sound a little: silence brings the last ones out.
    for (const reader of this.readers) this.readPeaks(reader, this.silence, PEAK_DELAY);
    return {
      integrated: this.integrated(),
      truePeakDb: this.peak > 0 ? 20 * Math.log10(this.peak) : -Infinity,
      range: this.range(),
    };
  }

  private readPeaks(reader: PeakReader, samples: Float32Array, frames: number): void {
    const { readings } = this;
    for (let at = 0; at < frames; at += readings.length) {
      const part = samples.subarray(at, Math.min(frames, at + readings.length));
      // Only what is higher than anything before it is of interest.
      reader.read(part, part.length, this.peak, readings);
      for (let i = 0; i < part.length; i += 1) {
        const reading = readings[i]!;
        if (reading > this.peak && reading < NOT_SOUND) this.peak = reading;
      }
    }
  }

  private integrated(): number {
    const { powers, hops } = this;
    if (powers.length < BLOCK_HOPS) {
      // Shorter than one block. There is no rule for that; as loud as what there is will do.
      const frames = powers.length * hops.frames + hops.filled;
      const sum = powers.reduce((a, b) => a + b, 0) * hops.frames + hops.sum;
      const lufs = frames > 0 ? toLufs(sum / frames) : -Infinity;
      return lufs > SILENCE_LUFS ? lufs : -Infinity;
    }
    const blocks = means(powers, BLOCK_HOPS);
    const heard = blocks.filter((power) => power > toPower(SILENCE_LUFS));
    if (heard.length === 0) return -Infinity;
    const gate = mean(heard) * 10 ** (LOUDNESS_GATE_LU / 10);
    return toLufs(mean(heard.filter((power) => power > gate)));
  }

  private range(): number {
    const heard = means(this.powers, SHORT_HOPS).filter((power) => power > toPower(SILENCE_LUFS));
    if (heard.length === 0) return 0;
    const gate = mean(heard) * 10 ** (RANGE_GATE_LU / 10);
    const kept = heard.filter((power) => power > gate).sort((a, b) => a - b);
    const at = (share: number) => toLufs(kept[Math.round((kept.length - 1) * share)]!);
    return kept.length > 0 ? at(RANGE_HIGH) - at(RANGE_LOW) : 0;
  }
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** The mean of every `length` values in a row. */
function means(values: readonly number[], length: number): number[] {
  const result: number[] = [];
  for (let from = 0; from + length <= values.length; from += 1) {
    let sum = 0;
    for (let i = from; i < from + length; i += 1) sum += values[i]!;
    result.push(sum / length);
  }
  return result;
}

/** All of a song at once: one channel, or left and right. */
export function measure(channels: readonly Float32Array[], sampleRate: number): Loudness {
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const meter = new LoudnessMeter(sampleRate);
  meter.push(left, right, left.length);
  return meter.result();
}
