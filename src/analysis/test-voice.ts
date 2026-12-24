/**
 * A made-up singer for the tests: pulses from a throat through the shape of a
 * mouth, with the unsteadiness, breath and consonants that make real voices
 * hard. Everything about it is known, so results can be measured.
 */
import { createRng } from '@/synth/rng';

/** Where a mouth rings: [Hz, bandwidth in Hz]. */
export type Mouth = readonly (readonly [number, number])[];

export const AH: Mouth = [
  [730, 80],
  [1090, 90],
  [2440, 120],
  [3400, 175],
];
export const EE: Mouth = [
  [280, 60],
  [2250, 100],
  [2900, 120],
  [3600, 180],
];
export const OO: Mouth = [
  [320, 60],
  [870, 80],
  [2240, 110],
  [3300, 170],
];
/** Lips closed. */
export const MM: Mouth = [
  [250, 90],
  [1000, 300],
];

export interface VoiceOptions {
  readonly sampleRate: number;
  readonly seconds: number;
  /** The note at each moment, 60 is middle C, fractions allowed. null is silence. */
  readonly midi: (sec: number) => number | null;
  readonly mouth?: Mouth;
  /** How loud at each moment, as RMS more or less. */
  readonly level?: (sec: number) => number;
  /** Random change of every period, as a share of it. A healthy voice has about 0.005. */
  readonly jitter?: number;
  /** Random change of every pulse's height. */
  readonly shimmer?: number;
  /** Breath in the voice, as a share of it before it reaches the mouth. */
  readonly breath?: number;
  readonly seed?: number;
}

function resonate(samples: Float32Array, hz: number, width: number, sampleRate: number): void {
  const c = -Math.exp((-2 * Math.PI * width) / sampleRate);
  const b =
    2 * Math.exp((-Math.PI * width) / sampleRate) * Math.cos((2 * Math.PI * hz) / sampleRate);
  const a = 1 - b - c;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const y = a * samples[i]! + b * y1 + c * y2;
    y2 = y1;
    y1 = y;
    samples[i] = y;
  }
}

/** One voice, mono. Its loudest vowels are near `level`, 0.1 when not given. */
export function sing(options: VoiceOptions): Float32Array {
  const { sampleRate, seconds, midi, mouth = AH, seed = 1 } = options;
  const { jitter = 0, shimmer = 0, breath = 0, level = () => 0.1 } = options;
  const rng = createRng(seed);
  const out = new Float32Array(Math.round(seconds * sampleRate));

  let at = 0;
  while (at < out.length) {
    const note = midi(at / sampleRate);
    if (note === null) {
      at += 0.002 * sampleRate;
      continue;
    }
    const period = sampleRate / (440 * 2 ** ((note - 69) / 12));
    const height = Math.sqrt(period) * (1 + shimmer * rng.bipolar());
    // Between samples, so that no pulse is early or late by a fraction.
    const from = Math.ceil(at - 12);
    for (let i = Math.max(0, from); i < Math.min(out.length, from + 24); i += 1) {
      const x = i - at;
      const window = 0.5 + 0.5 * Math.cos((Math.PI * x) / 12);
      out[i] =
        out[i]! +
        height * window * (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
    }
    at += period * (1 + jitter * rng.bipolar());
  }

  // The throat's own fall-off, then the lips, then breath, then the mouth.
  resonate(out, 0, 150, sampleRate);
  let before = 0;
  for (let i = 0; i < out.length; i += 1) {
    const x = out[i]!;
    out[i] = x - before;
    before = x;
  }
  const singing = Float32Array.from(out, (_, i) => (midi(i / sampleRate) === null ? 0 : 1));
  addNoise(out, breath * loudness(out, singing), seed + 1, singing);
  // Singers open up for high notes: the lowest ring is never below the note.
  let highest = 0;
  for (let sec = 0; sec < seconds; sec += 0.01) highest = Math.max(highest, midi(sec) ?? 0);
  const highestHz = 440 * 2 ** ((highest - 69) / 12);
  mouth.forEach(([hz, width], index) => {
    const ring = index === 0 ? Math.max(hz, highestHz) : hz;
    if (ring < sampleRate * 0.45) resonate(out, ring, width, sampleRate);
  });

  const scale = 1 / (loudness(out, singing) || 1);
  for (let i = 0; i < out.length; i += 1) out[i] = out[i]! * scale * level(i / sampleRate);
  return out;
}

/** RMS of the part where `where` is 1. */
function loudness(samples: Float32Array, where: Float32Array): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sum += samples[i]! * samples[i]! * where[i]!;
    count += where[i]!;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

/** Hiss laid over a sound, `rms` loud, or only over the part where `where` is 1. */
export function addNoise(samples: Float32Array, rms: number, seed = 7, where?: Float32Array): void {
  const rng = createRng(seed);
  const scale = rms * Math.sqrt(3);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = samples[i]! + scale * rng.bipolar() * (where?.[i] ?? 1);
  }
}

/** A consonant: a short burst of bright noise, loud at once and gone in `lengthSec`. */
export function addBurst(
  samples: Float32Array,
  sampleRate: number,
  atSec: number,
  lengthSec = 0.02,
  peak = 0.3,
  seed = 11,
): void {
  const rng = createRng(seed);
  const start = Math.round(atSec * sampleRate);
  const length = Math.round(lengthSec * sampleRate);
  let before = 0;
  for (let i = 0; i < length && start + i < samples.length; i += 1) {
    const x = rng.bipolar();
    samples[start + i] = samples[start + i]! + 0.5 * (x - before) * peak * (1 - i / length);
    before = x;
  }
}

/** Notes held one after another: [note, seconds], null for a rest. Sliding from one to the next. */
export function melody(
  steps: readonly (readonly [number | null, number])[],
  glideSec = 0.04,
): (sec: number) => number | null {
  return (sec) => {
    let start = 0;
    let previous: number | null = null;
    for (const [note, length] of steps) {
      if (sec < start + length) {
        if (note === null || previous === null || glideSec <= 0) return note;
        const along = Math.min(1, (sec - start) / glideSec);
        return previous + (note - previous) * (0.5 - 0.5 * Math.cos(Math.PI * along));
      }
      start += length;
      previous = note;
    }
    return null;
  };
}

/** How strong one frequency is in a stretch of sound (Hann window), as the amplitude of a sine. */
export function strengthAt(
  samples: Float32Array,
  sampleRate: number,
  hz: number,
  fromSec: number,
  lengthSec: number,
): number {
  const start = Math.round(fromSec * sampleRate);
  const length = Math.round(lengthSec * sampleRate);
  let re = 0;
  let im = 0;
  for (let i = 0; i < length; i += 1) {
    const window = 1 - Math.cos((2 * Math.PI * i) / length);
    const x = (samples[start + i] ?? 0) * window;
    const angle = (2 * Math.PI * hz * i) / sampleRate;
    re += x * Math.cos(angle);
    im -= x * Math.sin(angle);
  }
  return (2 * Math.hypot(re, im)) / length;
}
