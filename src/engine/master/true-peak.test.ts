import { describe, expect, it } from 'vitest';
import { db, noise, sine } from './test-signals';
import { PEAK_DELAY, PeakReader } from './true-peak';

/** The highest of the readings, fed in blocks. */
function highest(samples: Float32Array, floor = 0, block = 128): number {
  const reader = new PeakReader();
  const out = new Float32Array(block);
  let peak = 0;
  for (let at = 0; at < samples.length; at += block) {
    const part = samples.subarray(at, at + block);
    reader.read(part, part.length, floor, out);
    for (let i = 0; i < part.length; i += 1) peak = Math.max(peak, out[i]!);
  }
  return peak;
}

/** Faded in and out, so that only the tone itself is there to be measured. */
function faded(samples: Float32Array, frames = 480): Float32Array {
  return samples.map((v, i) => v * Math.min(1, i / frames, (samples.length - 1 - i) / frames));
}

describe('peaks between the samples', () => {
  // EBU Tech 3341, cases 15 to 19: the samples miss the top of the wave by up to 3 dB.
  it.each([
    ['a quarter of the rate, on the samples', 4, 0, -6],
    ['a quarter of the rate, between them', 4, 45, -6],
    ['a sixth of the rate', 6, 60, -6],
    ['an eighth of the rate', 8, 67.5, -6],
    ['over full scale', 4, 45, 3],
  ])('are found: %s', (_, part, phase, level) => {
    for (const rate of [44100, 48000, 96000]) {
      const tone = faded(sine(rate / part, level, 0.2, rate, phase));
      expect(Math.abs(db(highest(tone)) - level)).toBeLessThan(0.05);
    }
  });

  it('are found within 0.2 dB up to the highest notes that can be heard', () => {
    for (let hz = 50; hz <= 19500; hz += 487) {
      const tone = faded(sine(hz, -3, 0.1, 48000, hz % 90));
      expect(Math.abs(db(highest(tone)) + 3)).toBeLessThan(0.2);
    }
  });

  it('are never read as less than the samples themselves', () => {
    const samples = noise(0.9, 9600);
    const reader = new PeakReader();
    const out = new Float32Array(9600);
    reader.read(samples, 9600, 0, out);
    for (let i = PEAK_DELAY; i < 9600; i += 1) {
      expect(out[i]!).toBeGreaterThanOrEqual(Math.abs(samples[i - PEAK_DELAY]!));
    }
  });

  it('need not be looked for below a floor, and are right above it', () => {
    const quiet = sine(12000, -20, 0.05, 48000, 45);
    expect(highest(quiet, 0.5)).toBeLessThan(0.1);
    const loud = faded(sine(12000, -3, 0.05, 48000, 45));
    expect(highest(loud, 0.5)).toBe(highest(loud, 0));
  });

  it('are not made up where the sound rises above the floor', () => {
    // Every start of a piece in turn: the last point before it was not looked at.
    const tone = faded(sine(300, -3, 0.2), 4800);
    for (let floor = 0.05; floor < 0.7; floor += 0.013) {
      expect(highest(tone, floor)).toBeLessThan(10 ** (-3 / 20) * 1.001);
    }
  });

  it('do not depend on the size of the blocks', () => {
    const samples = noise(0.9, 4800);
    expect(highest(samples, 0, 37)).toBe(highest(samples, 0, 128));
  });
});
