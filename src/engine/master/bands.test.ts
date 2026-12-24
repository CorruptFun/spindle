import { describe, expect, it, vi } from 'vitest';
import { ThreeBands } from './bands';
import { db, differing, join, noise, rms, sine, toneIn } from './test-signals';
import { NO_MASTER, type MasterBand, type MasterBands } from './types';

// Whole songs are worked on here, which takes a slow machine a while.
vi.setConfig({ testTimeout: 30_000 });

const RATE = 48000;
/** Loud enough a threshold that nothing is ever held. */
const IDLE: MasterBand = { thresholdDb: 0, ratio: 1, gainDb: 0 };
const bands = (change: Partial<MasterBands> = {}): MasterBands => ({
  ...NO_MASTER.bands,
  on: true,
  low: IDLE,
  mid: IDLE,
  high: IDLE,
  ...change,
});

function run(kernel: ThreeBands, input: Float32Array, block = 128): Float32Array {
  const left = input.slice();
  const right = input.slice();
  for (let at = 0; at < left.length; at += block) {
    const [l, r] = [left, right].map((side) => side.subarray(at, at + block));
    kernel.run(l!, r!, l!.length);
  }
  expect(differing(left, right)).toBe(0);
  return left;
}

const at = (hz: number, change: Partial<MasterBands>, level = -30, rate = RATE): number => {
  const out = run(new ThreeBands(rate, bands(change)), sine(hz, level, 0.6, rate));
  return db(toneIn(out, hz, rate, rate * 0.3)) - level;
};

describe('the three bands', () => {
  it('pass the very same samples when they are off', () => {
    const input = noise(0.5, 4800);
    const off = { ...bands({ low: { ...IDLE, gainDb: 9 } }), on: false };
    expect(differing(run(new ThreeBands(RATE, off), input), input)).toBe(0);
  });

  it('add up to what came in, within 0.1 dB at every pitch', () => {
    for (const [lowHz, highHz] of [
      [60, 1500],
      [140, 4000],
      [400, 8000],
      [400, 1500],
    ] as const) {
      for (let hz = 25; hz < 20000; hz *= 1.31) {
        expect(Math.abs(at(hz, { lowHz, highHz }))).toBeLessThan(0.02);
      }
    }
    // A click has every pitch in it at once.
    const click = new Float32Array(48000);
    click[100] = 1;
    const out = run(new ThreeBands(RATE, bands()), click);
    expect(db(rms(out) / rms(click))).toBeCloseTo(0, 3);
  });

  it('are apart: turning one leaves the others alone', () => {
    const louder = { ...IDLE, gainDb: 6 };
    const table: [Partial<MasterBands>, number, number, number][] = [
      [{ low: louder }, 6, 0, 0],
      [{ mid: louder }, 0, 6, 0],
      [{ high: louder }, 0, 0, 6],
    ];
    for (const [change, low, mid, high] of table) {
      expect(at(40, change)).toBeCloseTo(low, 0);
      expect(at(750, change)).toBeCloseTo(mid, 0);
      expect(at(15000, change)).toBeCloseTo(high, 0);
    }
  });

  it('hold each part on its own', () => {
    const held = { thresholdDb: -30, ratio: 4, gainDb: 0 };
    // 20 dB over at 4:1 leaves 5 dB over.
    expect(Math.abs(at(50, { low: held }, -10) + 15)).toBeLessThan(1);
    expect(at(750, { low: held }, -10)).toBeCloseTo(0, 1);
    // A loud low note no longer pulls a soft high one down.
    const mix = sine(50, -8, 1).map((v, i) => v + 0.02 * Math.sin((2 * Math.PI * 6000 * i) / RATE));
    const out = run(new ThreeBands(RATE, bands({ low: held, mid: held, high: held })), mix);
    expect(db(toneIn(out, 6000, RATE, 24000) / 0.02)).toBeCloseTo(0, 0);
    expect(db(toneIn(out, 50, RATE, 24000)) + 8).toBeLessThan(-14);
  });

  it('are switched and moved without a click', () => {
    const kernel = new ThreeBands(RATE, { ...bands(), on: false });
    const tone = sine(200, -6, 0.25);
    const held = { thresholdDb: -40, ratio: 6, gainDb: 6 };
    let last = -Math.fround(Math.sin((2 * Math.PI * 200) / RATE) * 10 ** (-6 / 20));
    let before = 2 * last;
    let bend = 0;
    for (const each of [
      bands({ low: held }),
      bands({ low: held, mid: held, lowHz: 400 }),
      { ...bands({ low: held }), on: false },
      bands({ lowHz: 60, mid: { ...held, gainDb: -12 } }),
      { ...bands(), on: false },
    ]) {
      kernel.set(each);
      for (const value of run(kernel, tone)) {
        bend = Math.max(bend, Math.abs(value - 2 * last + before));
        before = last;
        last = value;
      }
    }
    // The tone itself bends by 0.0004.
    expect(bend).toBeLessThan(0.003);
    expect(differing(run(kernel, tone), tone)).toBe(0);
  });

  it('are quite still after silence', () => {
    const kernel = new ThreeBands(RATE, bands({ low: { thresholdDb: -30, ratio: 4, gainDb: 3 } }));
    const out = run(kernel, join(noise(0.5, 4800), new Float32Array(RATE * 4)));
    expect(out.at(-1)).toBe(0);
  });
});
