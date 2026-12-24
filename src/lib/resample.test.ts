import { describe, expect, it } from 'vitest';
import { resample } from './resample';

const RATE = 48000;

const sine = (hz: number, frames: number, level = 0.5) =>
  Float32Array.from({ length: frames }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));

/** How strong one frequency is in the middle of the sound, away from the ends. */
function amplitude(samples: Float32Array, hz: number): number {
  const from = 1000;
  const n = samples.length - 2 * from;
  let re = 0;
  let im = 0;
  let weight = 0;
  for (let i = 0; i < n; i += 1) {
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n);
    const value = (samples[from + i] ?? 0) * window;
    re += value * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += value * Math.sin((2 * Math.PI * hz * i) / RATE);
    weight += window;
  }
  return (2 * Math.hypot(re, im)) / weight;
}

function rms(samples: Float32Array): number {
  const middle = samples.subarray(1000, samples.length - 1000);
  return Math.sqrt(middle.reduce((sum, x) => sum + x * x, 0) / middle.length);
}

const decibels = (value: number) => 20 * Math.log10(value);

describe('resample', () => {
  it.each([0.5, 0.9, 1.5, 2])('keeps a tone at its level when the ratio is %s', (ratio) => {
    const out = resample(sine(1000, RATE), ratio);
    expect(out.length).toBe(Math.round(RATE * ratio));
    // The same samples played at the same rate: a shorter sound is a higher one.
    expect(amplitude(out, 1000 / ratio)).toBeCloseTo(0.5, 3);
    expect(rms(out)).toBeCloseTo(0.5 / Math.SQRT2, 3);
  });

  it.each([
    [0.5, 15000],
    [0.5, 13000],
    [0.9, 23000],
    [0.25, 9000],
  ])('removes what would fold back at ratio %s (%s Hz)', (ratio, hz) => {
    expect(decibels(rms(resample(sine(hz, RATE, 1), ratio)))).toBeLessThan(-60);
  });

  it('keeps the top of the band that fits', () => {
    expect(amplitude(resample(sine(16000, RATE), 2), 8000)).toBeCloseTo(0.5, 2);
  });

  it('has a gain of one for a steady level', () => {
    const out = resample(new Float32Array(4000).fill(0.5), 1.37);
    expect(out[2000]).toBeCloseTo(0.5, 3);
  });

  it('gives a copy at ratio 1', () => {
    const samples = Float32Array.of(0.1, -0.2, 0.3);
    const out = resample(samples, 1);
    expect(out).toEqual(samples);
    expect(out).not.toBe(samples);
  });

  it('takes nothing and very little', () => {
    expect(resample(new Float32Array(0), 2)).toHaveLength(0);
    expect(resample(Float32Array.of(1), 0.5)).toHaveLength(1);
    expect(resample(Float32Array.of(1), 3)).toHaveLength(3);
  });

  it.each([0, -1, NaN, Infinity, 1000, 0.001])('refuses the ratio %s', (ratio) => {
    expect(() => resample(new Float32Array(10), ratio)).toThrow(RangeError);
  });

  it('does ten seconds quickly', () => {
    const long = sine(440, 10 * RATE);
    const began = performance.now();
    resample(long, 0.7);
    resample(long, 1.4);
    expect(performance.now() - began).toBeLessThan(2000);
  });
});
