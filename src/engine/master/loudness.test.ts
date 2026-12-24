import { describe, expect, it, vi } from 'vitest';
import { LoudnessMeter, measure, ShortTermMeter } from './loudness';
import { join, noise, sine } from './test-signals';

// Whole songs are worked on here, which takes a slow machine a while.
vi.setConfig({ testTimeout: 30_000 });

const RATES = [44100, 48000, 96000] as const;
/** A 1 kHz tone on both sides at a level, for so many seconds: what the test signals of EBU Tech 3341 are made of. */
const tones = (rate: number, ...parts: readonly (readonly [number, number])[]) =>
  join(...parts.map(([level, seconds]) => sine(1000, level, seconds, rate)));
const of = (samples: Float32Array, rate = 48000) => measure([samples, samples], rate);

describe('the loudness of a whole song (EBU Tech 3341)', () => {
  it.each(RATES)('is what the test signals say, at %s Hz', (rate) => {
    const cases: [number, Float32Array][] = [
      [-23, tones(rate, [-23, 20])],
      [-33, tones(rate, [-33, 20])],
      [-23, tones(rate, [-36, 10], [-23, 60], [-36, 10])],
      [-23, tones(rate, [-72, 10], [-36, 10], [-23, 60], [-36, 10], [-72, 10])],
      [-23, tones(rate, [-26, 20], [-20, 20.1], [-26, 20])],
    ];
    // The long ones once: they say nothing about the rate that the first does not.
    for (const [expected, signal] of rate === 48000 ? cases : cases.slice(0, 2)) {
      expect(Math.abs(of(signal, rate).integrated - expected)).toBeLessThan(0.1);
    }
  });

  it('weighs what is heard: less of the lows, more of the highs', () => {
    // ITU-R BS.1770: the curve is flat at 1 kHz, about 4 dB up in the highs and falling below 100 Hz.
    const at = (hz: number, rate: number) => of(sine(hz, -20, 5, rate), rate).integrated + 20;
    for (const rate of RATES) {
      expect(at(997, rate)).toBeCloseTo(0, 1);
      expect(at(10000, rate)).toBeGreaterThan(3);
      expect(at(10000, rate)).toBeLessThan(3.6);
      expect(at(38, rate)).toBeLessThan(-5.5);
      expect(Math.abs(at(5000, rate) - at(5000, 48000))).toBeLessThan(0.05);
    }
  });

  it('counts one side alone as half', () => {
    const tone = sine(1000, -20, 5);
    const one = measure([tone, new Float32Array(tone.length)], 48000);
    expect(one.integrated).toBeCloseTo(-23, 1);
    // A mono recording sounds from both sides.
    expect(measure([tone], 48000).integrated).toBeCloseTo(-20, 1);
  });

  it('is nothing at all for silence, and for less than there is to measure', () => {
    for (const seconds of [0, 0.1, 5]) {
      const nothing = of(new Float32Array(Math.round(seconds * 48000)));
      expect(nothing).toEqual({ integrated: -Infinity, truePeakDb: -Infinity, range: 0 });
    }
    // Too short for a block of 400 ms: measured as far as it goes.
    expect(of(sine(1000, -20, 0.2)).integrated).toBeCloseTo(-20, 0);
  });

  it('does not depend on how it is handed over', () => {
    const samples = noise(0.5, 48000 * 4);
    const whole = of(samples);
    const meter = new LoudnessMeter(48000);
    for (let at = 0; at < samples.length; at += 1000) {
      const part = samples.subarray(at, at + 1000);
      meter.push(part, part, part.length);
    }
    const parts = meter.result();
    expect(parts.integrated).toBeCloseTo(whole.integrated, 9);
    expect(parts.range).toBeCloseTo(whole.range, 9);
    expect(parts.truePeakDb).toBe(whole.truePeakDb);
  });

  it('is not spoilt by samples that are not numbers', () => {
    const samples = sine(1000, -20, 5);
    samples[1000] = NaN;
    samples[2000] = Infinity;
    const result = of(samples);
    expect(result.integrated).toBeCloseTo(-20, 1);
    expect(result.truePeakDb).toBeLessThan(-15);
  });
});

describe('the range from soft to loud (EBU Tech 3342)', () => {
  it('is what the test signals say', () => {
    const cases: [number, Float32Array][] = [
      [10, tones(48000, [-20, 20], [-30, 20])],
      [5, tones(48000, [-20, 20], [-15, 20])],
      [20, tones(48000, [-40, 20], [-20, 20])],
      [15, tones(48000, [-50, 20], [-35, 20], [-20, 20], [-35, 20], [-50, 20])],
    ];
    for (const [expected, signal] of cases) {
      expect(Math.abs(of(signal).range - expected)).toBeLessThan(1);
    }
  });
});

describe('true peak', () => {
  it('is the highest of both sides, between the samples included', () => {
    const fade = (samples: Float32Array) =>
      samples.map((v, i) => v * Math.min(1, i / 480, (samples.length - 1 - i) / 480));
    const loud = fade(sine(12000, 3, 1, 48000, 45));
    const quiet = fade(sine(12000, -6, 1, 48000, 45));
    expect(Math.abs(measure([quiet, loud], 48000).truePeakDb - 3)).toBeLessThan(0.1);
    expect(Math.abs(measure([quiet, quiet], 48000).truePeakDb + 6)).toBeLessThan(0.1);
  });

  it('is seen in the very last samples as well', () => {
    const samples = new Float32Array(48000);
    samples[47999] = 0.5;
    expect(of(samples).truePeakDb).toBeCloseTo(-6.02, 1);
  });
});

describe('the loudness just now', () => {
  /** The loudness after each tenth of a second, from `fromSec`. */
  const watch = (samples: Float32Array, fromSec: number): number[] => {
    const meter = new ShortTermMeter(48000);
    const seen: number[] = [];
    for (let at = 0; at + 4800 <= samples.length; at += 4800) {
      const part = samples.subarray(at, at + 4800);
      meter.push(part, part, 4800);
      if (at + 4800 >= fromSec * 48000) seen.push(meter.shortTerm());
    }
    return seen;
  };

  it('is that of the last three seconds (EBU Tech 3341, case 9)', () => {
    const pair: (readonly [number, number])[] = [
      [-20, 1.34],
      [-30, 1.66],
    ];
    const signal = tones(48000, ...pair, ...pair, ...pair, ...pair, ...pair);
    for (const level of watch(signal, 3)) expect(Math.abs(level + 23)).toBeLessThan(0.1);
  });

  it('goes back to nothing in silence', () => {
    const seen = watch(join(sine(1000, -20, 3), new Float32Array(48000 * 4)), 0);
    expect(seen[29]).toBeCloseTo(-20, 1);
    expect(seen.at(-1)).toBe(-Infinity);
  });
});
