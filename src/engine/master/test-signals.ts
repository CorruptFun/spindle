/** Made signals for the tests of mastering. Not part of the app. */

export const sine = (
  hz: number,
  peakDb: number,
  seconds: number,
  rate = 48000,
  phaseDegrees = 0,
): Float32Array => {
  const peak = 10 ** (peakDb / 20);
  const step = (2 * Math.PI * hz) / rate;
  const start = (phaseDegrees * Math.PI) / 180;
  const samples = new Float32Array(Math.round(seconds * rate));
  for (let i = 0; i < samples.length; i += 1) samples[i] = peak * Math.sin(start + step * i);
  return samples;
};

/** Even noise between -peak and peak, the same every time. */
export const noise = (peak: number, frames: number, start = 1): Float32Array => {
  let seed = start;
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    samples[i] = (peak * seed) / 0x80000000;
  }
  return samples;
};

export const join = (...parts: readonly Float32Array[]): Float32Array => {
  const whole = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return whole;
};

export const db = (gain: number): number => 20 * Math.log10(gain);

export const rms = (samples: Float32Array, from = 0, to = samples.length): number => {
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += samples[i]! ** 2;
  return Math.sqrt(sum / (to - from));
};

/** How much there is of one tone, as the peak level of a sine. */
export const toneIn = (
  samples: Float32Array,
  hz: number,
  rate = 48000,
  from = 0,
  to = samples.length,
): number => {
  let re = 0;
  let im = 0;
  let sum = 0;
  for (let i = from; i < to; i += 1) {
    // Without a window, a tone that does not fit exactly would be found everywhere.
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from + 0.5)) / (to - from));
    const angle = (2 * Math.PI * hz * i) / rate;
    re += samples[i]! * window * Math.cos(angle);
    im += samples[i]! * window * Math.sin(angle);
    sum += window;
  }
  return (2 * Math.hypot(re, im)) / sum;
};

/**
 * A song of a sort: a kick, a bass that moves, a snare with some room to it, hats and a held chord,
 * with the levels a mix has. Stereo, `seconds` long, the same every time.
 */
export const madeSong = (
  seconds: number,
  rate = 48000,
  level = 1,
): readonly [Float32Array, Float32Array] => {
  const frames = Math.round(seconds * rate);
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const beat = 0.5;
  const hiss = noise(1, rate, 7);
  const chord = [220, 277.18, 329.63, 440];
  const roots = [55, 55, 73.42, 65.41];
  for (let i = 0; i < frames; i += 1) {
    const t = i / rate;
    const inBeat = t % beat;
    const number = Math.floor(t / beat);
    const kick =
      0.55 *
      Math.exp(-inBeat * 9) *
      Math.sin(2 * Math.PI * (48 * inBeat + 6 * (1 - Math.exp(-inBeat * 30))));
    const inSnare = number % 2 === 1 ? inBeat : 9;
    const snare =
      Math.exp(-inSnare * 16) *
      (0.22 * hiss[i % rate]! + 0.2 * Math.sin(2 * Math.PI * 190 * inBeat));
    const inHat = t % (beat / 2);
    const hat =
      0.09 * Math.exp(-inHat * 60) * (hiss[(i * 3 + 11) % rate]! - hiss[(i * 3 + 8) % rate]!);
    const bassHz = roots[Math.floor(number / 4) % 4]!;
    const bass =
      0.2 * Math.sin(2 * Math.PI * bassHz * t) + 0.06 * Math.sin(2 * Math.PI * bassHz * 2 * t);
    // The verse is softer than the chorus.
    const loud = Math.floor(t / 8) % 2 === 0 ? 0.6 : 1;
    let one = 0;
    let two = 0;
    chord.forEach((hz, voice) => {
      const swell = 0.035 * (1 + 0.3 * Math.sin(2 * Math.PI * (0.3 + 0.1 * voice) * t));
      one += swell * Math.sin(2 * Math.PI * hz * t);
      two += swell * Math.sin(2 * Math.PI * hz * 1.003 * t + voice);
    });
    const middle = kick + bass + snare;
    left[i] = level * loud * (middle + hat + one * 1.2 + two * 0.5);
    right[i] = level * loud * (middle + hat * 0.6 + two * 1.2 + one * 0.5);
  }
  return [left, right];
};

/** How many samples are not the very same. */
export const differing = (a: Float32Array, b: Float32Array): number => {
  let count = Math.abs(a.length - b.length);
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) count += 1;
  return count;
};

/**
 * How high the wave through the samples gets, worked out at 32 points in every
 * gap from 128 samples: far too slow for a meter, and what one is held against.
 */
export const wavePeak = (samples: Float32Array): number => {
  const half = 64;
  const bessel = (x: number): number => {
    let sum = 1;
    let term = 1;
    for (let k = 1; k < 30; k += 1) sum += term *= (x / 2 / k) ** 2;
    return sum;
  };
  const points = Array.from({ length: 31 }, (_, k) =>
    Float64Array.from({ length: 2 * half }, (__, tap) => {
      const x = tap - half + 1 - (k + 1) / 32;
      const window = bessel(10 * Math.sqrt(Math.max(0, 1 - (x / half) ** 2))) / bessel(10);
      return (window * Math.sin(Math.PI * x)) / (Math.PI * x);
    }),
  );
  let highest = 0;
  for (const sample of samples) highest = Math.max(highest, Math.abs(sample));
  const near = highest * 0.7;
  for (let i = half; i < samples.length - half; i += 1) {
    if (Math.abs(samples[i]!) < near && Math.abs(samples[i + 1]!) < near) continue;
    for (const point of points) {
      let sum = 0;
      for (let tap = 0; tap < 2 * half; tap += 1) sum += point[tap]! * samples[i + tap - half + 1]!;
      highest = Math.max(highest, Math.abs(sum));
    }
  }
  return highest;
};
