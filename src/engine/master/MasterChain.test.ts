import { describe, expect, it, vi } from 'vitest';
import { measure } from './loudness';
import { MasterChain, masterDelayFrames } from './MasterChain';
import { db, differing, join, madeSong, noise, rms, sine, toneIn } from './test-signals';
import { NO_MASTER, type Master } from './types';

// Whole songs are worked on here, which takes a slow machine a while.
vi.setConfig({ testTimeout: 30_000 });

const RATE = 48000;
const ON: Master = { ...NO_MASTER, on: true };
/** Everything doing something. */
const BUSY: Master = {
  ...ON,
  eq: { ...ON.eq, on: true, lowCutHz: 25, lowDb: 1.5, bodyDb: -1, midDb: 1, highDb: 2 },
  bands: { ...ON.bands, on: true },
  compressor: { ...ON.compressor, on: true },
  drive: 0.3,
  width: 1.2,
  gainDb: 6,
};

type Pair = readonly [Float32Array, Float32Array];

function run([left, right]: Pair, settings: Master, block = 128, rate = RATE): Pair {
  const chain = new MasterChain(rate, settings);
  const delay = masterDelayFrames(rate);
  const out = [left, right].map((side) => join(side, new Float32Array(delay))) as [
    Float32Array,
    Float32Array,
  ];
  for (let at = 0; at < out[0].length; at += block) {
    const [l, r] = out.map((side) => side.subarray(at, at + block)) as [Float32Array, Float32Array];
    chain.run(l, r, l.length);
  }
  return [out[0].slice(delay), out[1].slice(delay)];
}

const change = (to: Partial<Master>): Master => ({ ...ON, ...to });

describe('a master with nothing turned', () => {
  it('passes the very same samples, a little later', () => {
    const song = madeSong(3, RATE, 0.5);
    const out = run(song, ON);
    expect(differing(out[0], song[0])).toBe(0);
    expect(differing(out[1], song[1])).toBe(0);
    expect(masterDelayFrames(48000) / 48000).toBeCloseTo(0.004, 5);
    expect(masterDelayFrames(44100) / 44100).toBeCloseTo(0.004, 4);
  });
});

describe('a busy master', () => {
  it('keeps every peak under the ceiling, whatever is turned', () => {
    // With an end to it, as every song in a file has: cut off at its loudest, it would ring.
    const end = new Float32Array(RATE / 10);
    const [left, right] = madeSong(6);
    const song = [join(left, end), join(right, end)] as const;
    for (const settings of [
      BUSY,
      { ...BUSY, gainDb: 24, ceilingDb: -0.1 },
      { ...BUSY, drive: 1, width: 2, gainDb: 12, ceilingDb: -3 },
    ]) {
      const peak = measure(run(song, settings), RATE).truePeakDb;
      expect(peak).toBeLessThan(settings.ceilingDb + 0.05);
      expect(peak).toBeGreaterThan(settings.ceilingDb - 0.3);
    }
  });

  it('is the same in blocks of any size a browser or a file has', () => {
    const song = madeSong(1);
    const whole = run(song, BUSY, 4096);
    expect(differing(run(song, BUSY, 128)[0], whole[0])).toBe(0);
    expect(differing(run(song, BUSY, 128)[1], whole[1])).toBe(0);
  });

  it('comes to rest in silence', () => {
    const silence = new Float32Array(RATE * 6);
    const [left] = run([join(noise(0.5, RATE), silence), join(noise(0.5, RATE, 3), silence)], BUSY);
    expect(left.at(-1)).toBe(0);
  });

  it('is not poisoned by samples that are not numbers', () => {
    const song = madeSong(1);
    song[0][1000] = NaN;
    song[1][2000] = -Infinity;
    const out = run(song, BUSY);
    expect(out[0].every(Number.isFinite) && out[1].every(Number.isFinite)).toBe(true);
    expect(rms(out[0], 24000)).toBeGreaterThan(0.05);
  });

  it('puts up with settings outside their range', () => {
    const odd = {
      ...BUSY,
      width: 9,
      drive: NaN,
      gainDb: Infinity,
      ceilingDb: 12,
      bands: { ...BUSY.bands, lowHz: 0, highHz: 1e9, attackMs: -1 },
    };
    const out = run(madeSong(1), odd);
    expect(out[0].every(Number.isFinite)).toBe(true);
    expect(Math.max(...out[0].map(Math.abs))).toBeLessThan(1);
  });
});

describe('its knobs', () => {
  it('turn it up by as much as they say', () => {
    const out = run([sine(1000, -20, 1), sine(1000, -20, 1)], change({ gainDb: 6 }));
    expect(db(toneIn(out[0], 1000))).toBeCloseTo(-14, 1);
  });

  it('make it narrower, down to mono', () => {
    const [left, right] = run([noise(0.3, RATE), noise(0.3, RATE, 9)], change({ width: 0 }));
    expect(differing(left, right)).toBe(0);
  });

  it('make it wider above the lows, and bring those to the middle', () => {
    const apart = (hz: number): Pair => [sine(hz, -20, 1), sine(hz, -20, 1, RATE, 180)];
    const wide = change({ width: 2 });
    expect(db(toneIn(run(apart(2000), wide)[0], 2000)) + 20).toBeCloseTo(6, 0);
    expect(db(toneIn(run(apart(40), wide)[0], 40)) + 20).toBeLessThan(-10);
    // What both sides share is the same however wide it is: that is what a mono speaker plays.
    const song = madeSong(2, RATE, 0.3);
    const out = run(song, wide);
    let worst = 0;
    for (let i = 0; i < song[0].length; i += 1) {
      worst = Math.max(worst, Math.abs(out[0][i]! + out[1][i]! - song[0][i]! - song[1][i]!));
    }
    expect(worst).toBeLessThan(1e-6);
  });

  it('add warmth, and hardly any loudness', () => {
    const tone: Pair = [sine(200, -9, 1), sine(200, -9, 1)];
    const overtones = (drive: number) => {
      const [out] = run(tone, change({ drive }));
      return db((toneIn(out, 400) + toneIn(out, 600)) / toneIn(out, 200));
    };
    expect(overtones(0)).toBeLessThan(-90);
    expect(overtones(0.3)).toBeGreaterThan(-50);
    expect(overtones(1)).toBeGreaterThan(-25);
    const song = madeSong(8, RATE, 0.4);
    const plain = measure(song, RATE).integrated;
    for (const drive of [0.3, 1]) {
      const driven = measure(run(song, change({ drive })), RATE).integrated;
      expect(Math.abs(driven - plain)).toBeLessThan(1.5);
    }
  });

  it('can all be turned while it plays, without a click', () => {
    const chain = new MasterChain(RATE, ON);
    const quiet = { ...BUSY, gainDb: 3 };
    let last = -Math.fround(Math.sin((2 * Math.PI * 100) / RATE) * 10 ** (-20 / 20));
    let before = 2 * last;
    let bend = 0;
    for (const settings of [ON, quiet, { ...quiet, width: 0.2, drive: 0 }, ON, BUSY, ON]) {
      chain.set(settings);
      const left = sine(100, -20, 0.5);
      const right = left.slice();
      for (let at = 0; at < left.length; at += 128) {
        const l = left.subarray(at, at + 128);
        chain.run(l, right.subarray(at, at + 128), l.length);
      }
      for (const value of left.subarray(settings === ON && last === 0 ? 192 : 0)) {
        bend = Math.max(bend, Math.abs(value - 2 * last + before));
        before = last;
        last = value;
      }
    }
    expect(bend).toBeLessThan(0.0015);
  });

  it('say how much the limiter takes off, once for each time they are asked', () => {
    const chain = new MasterChain(RATE, change({ gainDb: 12 }));
    const left = sine(1000, -6, 0.5);
    chain.run(left, left.slice(), left.length);
    expect(chain.takeLimiting()).toBeCloseTo(7, 0);
    chain.run(new Float32Array(480), new Float32Array(480), 480);
    chain.takeLimiting();
    const silence = new Float32Array(RATE * 5);
    chain.run(silence, silence.slice(), silence.length);
    chain.takeLimiting();
    chain.run(new Float32Array(480), new Float32Array(480), 480);
    expect(chain.takeLimiting()).toBe(0);
  });
});
