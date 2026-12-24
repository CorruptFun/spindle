/**
 * Measuring instruments for the tests. None of them uses the app's own pitch
 * detection, so that a mistake there cannot hide itself.
 */
import { Fourier } from './fourier';

export const hzOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

export const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;

/** Loudness of a stretch, as RMS in dB of full scale. */
export function levelDb(
  samples: Float32Array,
  sampleRate: number,
  fromSec = 0,
  toSec = samples.length / sampleRate,
): number {
  const from = Math.max(0, Math.round(fromSec * sampleRate));
  const to = Math.min(samples.length, Math.round(toSec * sampleRate));
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += samples[i]! ** 2;
  return 10 * Math.log10(sum / Math.max(1, to - from) + 1e-20);
}

/** Power between two frequencies in a stretch of sound, in dB. Only the difference of two means anything. */
export function bandDb(
  samples: Float32Array,
  sampleRate: number,
  [lowHz, highHz]: readonly [number, number],
  fromSec: number,
  toSec: number,
): number {
  const size = 1024;
  const fourier = new Fourier(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  let sum = 0;
  let frames = 0;
  const end = Math.min(samples.length, Math.round(toSec * sampleRate)) - size;
  for (let at = Math.round(fromSec * sampleRate); at <= end; at += size / 2) {
    for (let i = 0; i < size; i += 1) {
      re[i] = samples[at + i]! * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
      im[i] = 0;
    }
    fourier.forward(re, im);
    for (let k = 1; k < size / 2; k += 1) {
      const hz = (k * sampleRate) / size;
      if (hz >= lowHz && hz < highHz) sum += re[k]! ** 2 + im[k]! ** 2;
    }
    frames += 1;
  }
  return 10 * Math.log10(sum / Math.max(1, frames) + 1e-20);
}

/** How strong a frequency is in a stretch that has been through a window already. */
function strengthOf(windowed: Float64Array, turn: number): number {
  const re = Math.cos(turn);
  const im = Math.sin(turn);
  let x = 1;
  let y = 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < windowed.length; i += 1) {
    sumX += windowed[i]! * x;
    sumY += windowed[i]! * y;
    const next = x * re - y * im;
    y = x * im + y * re;
    x = next;
  }
  return Math.hypot(sumX, sumY);
}

/**
 * The pitch around a moment, as a note number with fractions: the one whose
 * partials hold the most, looked for within `reach` semitones of `near`.
 */
export function pitchNear(
  samples: Float32Array,
  sampleRate: number,
  atSec: number,
  near: number,
  { reach = 1.5, lengthSec = 0.08 } = {},
): number {
  const length = Math.round(lengthSec * sampleRate);
  const start = Math.round((atSec - lengthSec / 2) * sampleRate);
  const windowed = Float64Array.from(
    { length },
    (_, i) => (samples[start + i] ?? 0) * (1 - Math.cos((2 * Math.PI * i) / length)),
  );
  const partials = Math.max(1, Math.min(8, Math.floor(3500 / hzOf(near))));
  const held = (midi: number): number => {
    let sum = 0;
    for (let h = 1; h <= partials; h += 1) {
      sum += strengthOf(windowed, (2 * Math.PI * h * hzOf(midi)) / sampleRate);
    }
    return sum;
  };
  let best = near;
  let from = near - reach;
  let to = near + reach;
  for (const step of [0.25, 0.05, 0.01, 0.002]) {
    let most = -1;
    for (let midi = from; midi <= to + 1e-9; midi += step) {
      const sum = held(midi);
      if (sum <= most) continue;
      most = sum;
      best = midi;
    }
    from = best - step;
    to = best + step;
  }
  return best;
}

/** The pitch every 10 ms between two moments. */
export function pitchLine(
  samples: Float32Array,
  sampleRate: number,
  fromSec: number,
  toSec: number,
  near: number,
  options?: { reach?: number; lengthSec?: number },
): number[] {
  const line: number[] = [];
  for (let sec = fromSec; sec <= toSec; sec += 0.01) {
    line.push(pitchNear(samples, sampleRate, sec, near, options));
  }
  return line;
}

/** Largest bend of the wave near each moment of `after`, against the same moment in `before`: a click is far above 1. */
export function worstKink(before: Float32Array, after: Float32Array, sampleRate: number): number {
  const reach = Math.round(0.005 * sampleRate);
  const bend = (x: Float32Array, i: number) =>
    Math.abs((x[i + 1] ?? 0) - 2 * (x[i] ?? 0) + (x[i - 1] ?? 0));
  const usual = new Float32Array(before.length);
  for (let i = 0; i < before.length; i += 1) {
    const x = bend(before, i);
    for (let n = Math.max(0, i - reach); n < Math.min(before.length, i + reach); n += 1) {
      if (x > usual[n]!) usual[n] = x;
    }
  }
  let worst = 0;
  for (let i = 0; i < after.length; i += 1) {
    if (bend(after, i) > 0.002) worst = Math.max(worst, bend(after, i) / usual[i]!);
  }
  return worst;
}
