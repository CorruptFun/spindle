/**
 * Where sounds begin in a recording: the hits of a drum loop, the words of a
 * phrase, the notes of a riff. For cutting it into parts, and for keeping hits
 * sharp when it is stretched.
 *
 * Something begins where many pitches get louder at once. How much louder is
 * judged as the ear does, by ratio, so that a quiet hat between two loud drums
 * counts for something; and a pitch that only slides, as in a sung vibrato,
 * does not count at all.
 */
import { clamp } from '@/lib/audio-math';
import { Fourier } from './fourier';

/** How long a moment is listened to for its pitches. */
const FRAME_SEC = 0.021;
const HOPS_PER_FRAME = 4;
/** Louder than this many frames ago. */
const LAG = 2;
/** Three to the octave, about what the ear tells apart. */
const BANDS = 24;
const LOWEST_HZ = 40;
const HIGHEST_HZ = 16_000;
/** This much below the loud parts a sound starts to count for little: 40 dB. */
const RANGE = 100;
/** How much has to begin at once, from the least sensitive to the most. */
const FEWEST = 0.5;
const MOST = 0.025;
/** Two beginnings this close are one. */
const LEAST_GAP_SEC = 0.05;
/** This close to the end there is nothing left to begin, only the cut to be heard. */
const LEAST_REST_SEC = 0.03;
/** The average around a place, which it has to stand out from. */
const AROUND_SEC = 0.1;

/** The beginnings of the sounds in a recording, in seconds, in order. */
export type Hits = (sensitivity: number) => number[];

/** The beginnings of the sounds in it, in seconds, in order. `sensitivity` is 0..1: how small a sound still counts. */
export function findHits(
  channels: readonly Float32Array[],
  sampleRate: number,
  sensitivity = 0.5,
): number[] {
  return listenForHits(channels, sampleRate)(sensitivity);
}

/** The same, listened to once and then asked for any sensitivity, as a slider does. */
export function listenForHits(channels: readonly Float32Array[], sampleRate: number): Hits {
  const { novelty, hop } = listen(channels, sampleRate);
  const hopSec = hop / sampleRate;
  const near = Math.max(1, Math.round(LEAST_GAP_SEC / hopSec / 2));
  const around = Math.max(1, Math.round(AROUND_SEC / hopSec));
  const last = Math.floor(((channels[0]?.length ?? 0) / sampleRate - LEAST_REST_SEC) / hopSec);
  const starts = new Map<number, number>();

  const startOf = (t: number): number => {
    let sec = starts.get(t);
    if (sec === undefined) starts.set(t, (sec = beginning(channels, sampleRate, t * hop)));
    return sec;
  };

  return (sensitivity) => {
    const least = FEWEST * (MOST / FEWEST) ** clamp(sensitivity, 0, 1);
    const found: { sec: number; strength: number }[] = [];
    for (let t = 0; t <= last; t += 1) {
      const here = novelty[t]!;
      if (here < least) continue;
      let mean = 0;
      let most = true;
      const [from, to] = [Math.max(0, t - around), Math.min(novelty.length - 1, t + around)];
      for (let i = from; i <= to; i += 1) {
        mean += novelty[i]!;
        if (i < t && t - i <= near && novelty[i]! >= here) most = false;
        if (i > t && i - t <= near && novelty[i]! > here) most = false;
      }
      if (!most || here < least + mean / (to - from + 1)) continue;
      const sec = startOf(t);
      const previous = found.at(-1);
      if (previous && sec - previous.sec < LEAST_GAP_SEC) {
        if (here > previous.strength) found[found.length - 1] = { sec, strength: here };
      } else {
        found.push({ sec, strength: here });
      }
    }
    return found.map(({ sec }) => sec);
  };
}

/** How much begins at every hop: the frame `t` is centred on the sample `t * hop`. */
function listen(
  channels: readonly Float32Array[],
  sampleRate: number,
): { novelty: Float32Array; hop: number } {
  const size = 2 ** Math.max(5, Math.round(Math.log2(FRAME_SEC * sampleRate)));
  const hop = size / HOPS_PER_FRAME;
  const length = channels[0]?.length ?? 0;
  const frames = length > 0 ? Math.ceil(length / hop) + 1 : 0;
  const fourier = new Fourier(size);
  const window = Float64Array.from(
    { length: size },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / size),
  );
  const bands = bandEdges(size, sampleRate);
  const count = bands.length - 1;
  const loud = new Float32Array(frames * count);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const [left, right] = channels;
  for (let t = 0; t < frames; t += 1) {
    const from = t * hop - size / 2;
    for (let i = 0; i < size; i += 1) {
      re[i] = window[i]! * (left![from + i] ?? 0);
      im[i] = right ? window[i]! * (right[from + i] ?? 0) : 0;
    }
    fourier.forward(re, im);
    for (let b = 0; b < count; b += 1) {
      let power = 0;
      for (let k = bands[b]!; k < bands[b + 1]!; k += 1) {
        // Both sides at once: the power of the one and the other add up from a bin and its mirror.
        const m = size - k;
        power += re[k]! ** 2 + im[k]! ** 2 + re[m]! ** 2 + im[m]! ** 2;
      }
      loud[t * count + b] = Math.sqrt(power);
    }
  }

  const scale = RANGE / (loudParts(loud) || 1);
  for (let i = 0; i < loud.length; i += 1) loud[i] = Math.log10(1 + scale * loud[i]!);

  const novelty = new Float32Array(frames);
  for (let t = 0; t < frames; t += 1) {
    let sum = 0;
    for (let b = 0; b < count; b += 1) {
      let before = 0;
      if (t >= LAG) {
        const row = (t - LAG) * count;
        // Its neighbours as well, so that a pitch that moves over is not a new one.
        for (let n = Math.max(0, b - 1); n <= Math.min(count - 1, b + 1); n += 1) {
          before = Math.max(before, loud[row + n]!);
        }
      }
      sum += Math.max(0, loud[t * count + b]! - before);
    }
    novelty[t] = sum / count;
  }
  return { novelty, hop };
}

/** The first bin of every band, and one past the last. Every band has at least one. */
function bandEdges(size: number, sampleRate: number): number[] {
  const top = Math.min(HIGHEST_HZ, sampleRate * 0.45);
  const edges: number[] = [];
  for (let b = 0; b <= BANDS; b += 1) {
    const bin = Math.round((LOWEST_HZ * (top / LOWEST_HZ) ** (b / BANDS) * size) / sampleRate);
    edges.push(Math.max(bin, 1, (edges.at(-1) ?? 0) + 1));
  }
  return edges.filter((bin) => bin <= size / 2);
}

/** What the loud bands of the loud moments come to. */
function loudParts(loud: Float32Array): number {
  const sorted = loud.slice().sort();
  return sorted[Math.floor(sorted.length * 0.98)] ?? 0;
}

/** Looked through around a frame for the very start of the sound: before it, and after. */
const BEFORE_SEC = 0.028;
const AFTER_SEC = 0.018;
const BLOCK_SEC = 0.0005;
/** What is compared with what was before it, in blocks. */
const SIDE = 8;
/**
 * How far back it is compared, in blocks: 12 ms. The low hum of a drum that
 * still rings comes and goes that often, and none of that is a beginning. Nor
 * are the second and third pair of hands of a clap.
 */
const PAST = 24;

/**
 * The very start of the sound that begins around a sample. A drum over a bass
 * is easiest seen where the low is taken off, a bass drum where it is not:
 * whichever shows the bigger step is believed.
 */
function beginning(channels: readonly Float32Array[], sampleRate: number, around: number): number {
  const block = Math.max(1, Math.round(BLOCK_SEC * sampleRate));
  const from = Math.round(around - BEFORE_SEC * sampleRate) - PAST * block;
  const blocks = PAST + Math.ceil((BEFORE_SEC + AFTER_SEC) / BLOCK_SEC);
  const plain = new Float64Array(blocks);
  const bright = new Float64Array(blocks);
  for (const samples of channels) {
    for (let b = 0; b < blocks; b += 1) {
      for (let i = from + b * block; i < from + (b + 1) * block; i += 1) {
        const x = samples[i] ?? 0;
        const step = x - (samples[i - 1] ?? 0);
        plain[b] = plain[b]! + x * x;
        bright[b] = bright[b]! + step * step;
      }
    }
  }
  const a = steepest(plain);
  const b = steepest(bright);
  const at = b.step > a.step ? b.at : a.at;
  return Math.max(0, from + at * block) / sampleRate;
}

/** The block where a level goes up the most, and by how much. */
function steepest(power: Float64Array): { readonly at: number; readonly step: number } {
  const floor = 1e-12 + 1e-4 * power.reduce((most, p) => Math.max(most, p), 0);
  /** The level of the few blocks from here. */
  const level = new Float64Array(power.length);
  for (let i = 0; i < power.length; i += 1) {
    const end = Math.min(power.length, i + SIDE);
    for (let n = i; n < end; n += 1) level[i] = level[i]! + power[n]! / SIDE;
  }
  const past = (i: number): number => {
    let most = 0;
    for (let n = i - PAST; n <= i - SIDE; n += 1) most = Math.max(most, level[n]!);
    return most;
  };
  let best = PAST;
  let step = 0;
  for (let i = PAST; i <= power.length - SIDE; i += 1) {
    const rise = (level[i]! + floor) / (past(i) + floor);
    if (rise > step) {
      step = rise;
      best = i;
    }
  }
  // Back to where it leaves the level it had before, or on to it.
  const before = past(best);
  const least = before + 0.02 * Math.max(0, level[best]! - before);
  while (best < power.length - 1 && power[best]! <= least) best += 1;
  while (best > PAST && power[best - 1]! > least) best -= 1;
  return { at: best, step };
}
