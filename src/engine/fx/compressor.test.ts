import { describe, expect, it } from 'vitest';
import {
  compressBlock,
  compressorIsIdle,
  createCompressorState,
  KNEE_DB,
  reductionFor,
  setCompressor,
  type CompressorState,
} from './compressor';
import { NO_EFFECTS, type Compressor } from './types';

const RATE = 48000;
const BLOCK = 128;

const settings = (change: Partial<Compressor> = {}): Compressor => ({
  ...NO_EFFECTS.compressor,
  on: true,
  thresholdDb: -20,
  ratio: 4,
  attackMs: 10,
  releaseMs: 100,
  makeupDb: 0,
  ...change,
});

const make = (change?: Partial<Compressor>) => createCompressorState(RATE, settings(change));

/** Run it as the worklet does, in blocks. */
function run(
  state: CompressorState,
  left: Float32Array,
  right: Float32Array = left,
  block = BLOCK,
): { left: Float32Array; right: Float32Array } {
  const out = { left: new Float32Array(left.length), right: new Float32Array(left.length) };
  for (let at = 0; at < left.length; at += block) {
    const end = Math.min(at + block, left.length);
    compressBlock(
      state,
      left.subarray(at, end),
      right.subarray(at, end),
      out.left.subarray(at, end),
      out.right.subarray(at, end),
      end - at,
    );
  }
  return out;
}

const db = (gain: number) => 20 * Math.log10(gain);
const level = (dbFs: number, seconds: number) =>
  new Float32Array(Math.round(seconds * RATE)).fill(10 ** (dbFs / 20));
const sine = (hz: number, dbFs: number, seconds: number) =>
  Float32Array.from(
    { length: Math.round(seconds * RATE) },
    (_, i) => 10 ** (dbFs / 20) * Math.sin((2 * Math.PI * hz * i) / RATE),
  );
const noise = (peak: number, frames: number) => {
  let seed = 1;
  return Float32Array.from({ length: frames }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (peak * seed) / 0x80000000;
  });
};
function fingerprint(samples: Float32Array): number {
  const bits = new Uint32Array(samples.buffer, samples.byteOffset, samples.length);
  return bits.reduce((sum, each) => (Math.imul(sum, 31) + each) >>> 0, 0);
}
function rms(samples: Float32Array, from: number, to = samples.length): number {
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += samples[i]! ** 2;
  return Math.sqrt(sum / (to - from));
}

describe('the curve', () => {
  it('takes nothing off below the knee, and what the ratio says above it', () => {
    expect(reductionFor(-40, -20, 4)).toBe(0);
    expect(reductionFor(-20 - KNEE_DB / 2, -20, 4)).toBe(0);
    // 12 dB over at 4:1 leaves 3 dB over.
    expect(reductionFor(-8, -20, 4)).toBeCloseTo(9, 9);
    expect(reductionFor(-8, -20, 1)).toBe(0);
    expect(reductionFor(0, -20, 20)).toBeCloseTo(19, 9);
  });

  it('bends smoothly through the knee', () => {
    // A quarter of the way down the full slope at the threshold itself: knee / 8.
    expect(reductionFor(-20, -20, 4)).toBeCloseTo((0.75 * KNEE_DB) / 8, 9);
    let last = 0;
    let slope = 0;
    for (let input = -26; input <= -14; input += 0.01) {
      const taken = reductionFor(input, -20, 4);
      expect(taken).toBeGreaterThanOrEqual(last);
      expect(taken - last).toBeGreaterThanOrEqual(slope - 1e-9);
      expect(taken - last - slope).toBeLessThan(1e-4);
      slope = taken - last;
      last = taken;
    }
  });

  it('bends over as many dB as it is told to, or not at all', () => {
    for (const knee of [2, 6, 12, 24]) {
      expect(reductionFor(-20 - knee / 2, -20, 4, knee)).toBe(0);
      expect(reductionFor(-20, -20, 4, knee)).toBeCloseTo((0.75 * knee) / 8, 9);
      expect(reductionFor(-20 + knee / 2, -20, 4, knee)).toBeCloseTo((0.75 * knee) / 2, 9);
    }
    expect(reductionFor(-20, -20, 4, 0)).toBe(0);
    expect(reductionFor(-19, -20, 4, 0)).toBeCloseTo(0.75, 9);
  });
});

describe('compressBlock', () => {
  it('settles where the curve says, for a steady level and for a tone', () => {
    for (const input of [-30, -20, -12, -6, 0]) {
      const expected = input - reductionFor(input, -20, 4);
      const steady = run(make(), level(input, 0.5));
      expect(db(steady.left.at(-1)!)).toBeCloseTo(expected, 2);
      const from = Math.round(0.3 * RATE);
      const tone = run(make(), sine(1000, input, 0.5));
      expect(Math.abs(db(rms(tone.left, from) * Math.SQRT2) - expected)).toBeLessThan(0.1);
    }
  });

  it('turns the result up by the makeup', () => {
    const out = run(make({ makeupDb: 6 }), level(-8, 0.5));
    expect(db(out.left.at(-1)!)).toBeCloseTo(-17 + 6, 2);
    // Quiet sound too: it is a plain gain.
    expect(db(run(make({ makeupDb: 6 }), level(-50, 0.1)).left[0]!)).toBeCloseTo(-44, 3);
  });

  it('takes 63% of the reduction off within the attack time', () => {
    for (const attackMs of [1, 10, 100]) {
      const out = run(make({ attackMs }), level(-8, 1));
      const at = Math.round((attackMs / 1000) * RATE);
      expect(-8 - db(out.left[at]!)).toBeGreaterThan(9 * 0.58);
      expect(-8 - db(out.left[at]!)).toBeLessThan(9 * 0.68);
    }
  });

  it('gives most of it back within the release time', () => {
    for (const [attackMs, releaseMs] of [
      [1, 50],
      [10, 120],
      [10, 1000],
      // A slow attack must not hold a fast release back.
      [200, 20],
    ] as const) {
      const state = make({ attackMs, releaseMs });
      run(state, level(-8, 2));
      const out = run(state, level(-40, 2));
      const at = Math.round((releaseMs / 1000) * RATE);
      const left = -40 - db(out.left[at]!);
      expect(left).toBeGreaterThan(9 * 0.33);
      expect(left).toBeLessThan(9 * 0.48);
    }
  });

  it('turns both sides down by the same amount', () => {
    const loud = sine(500, -4, 0.3);
    const quiet = sine(730, -40, 0.3);
    const out = run(make(), loud, quiet);
    for (let i = 5000; i < loud.length; i += 97) {
      if (Math.abs(quiet[i]!) < 1e-3 || Math.abs(loud[i]!) < 1e-3) continue;
      expect(out.right[i]! / quiet[i]!).toBeCloseTo(out.left[i]! / loud[i]!, 4);
    }
    // And which side is the loud one makes no difference.
    const swapped = run(make(), quiet, loud);
    expect(swapped.left).toEqual(out.right);
    expect(swapped.right).toEqual(out.left);
  });

  it('passes the very same samples while nothing is over the threshold', () => {
    const input = noise(10 ** (-23.5 / 20), RATE);
    const out = run(make(), input);
    expect(out.left).toEqual(input);
  });

  it('passes the very same samples again once it has let go', () => {
    const state = make({ releaseMs: 20 });
    run(state, level(0, 0.2));
    run(state, new Float32Array(RATE));
    const input = noise(0.05, 4800);
    expect(run(state, input).left).toEqual(input);
    expect(state.reduction).toBe(0);
  });

  it('adds no delay: a click comes out where it went in', () => {
    const input = new Float32Array(1024);
    input[301] = 0.9;
    const out = run(make({ attackMs: 0.1 }), input);
    expect(out.left.findIndex((v) => v !== 0)).toBe(301);
    expect(out.left.filter((v) => v !== 0)).toHaveLength(1);
  });

  it('sounds the same whatever the size of the blocks', () => {
    const input = noise(0.9, 9600);
    const whole = run(make(), input);
    const small = run(make(), input, input, 64);
    expect(small.left).toEqual(whole.left);
    // Not a multiple of anything: close, and nothing left out.
    const odd = run(make(), input, input, 101);
    for (let i = 0; i < input.length; i += 1) {
      expect(Math.abs(odd.left[i]! - whole.left[i]!)).toBeLessThan(0.02);
    }
  });

  it('never steps, whatever is done to it while a tone plays', () => {
    const state = make();
    const tone = sine(100, -3, 0.2);
    const gains: number[] = [];
    const listen = () => {
      const out = run(state, tone);
      out.left.forEach((v, i) => {
        if (Math.abs(tone[i]!) > 0.05) gains.push(v / tone[i]!);
      });
    };
    listen();
    setCompressor(state, settings({ makeupDb: 24 }));
    listen();
    setCompressor(state, settings({ thresholdDb: -60, ratio: 20, makeupDb: 0 }));
    listen();
    for (let i = 1; i < gains.length; i += 1) {
      expect(Math.abs(db(gains[i]! / gains[i - 1]!))).toBeLessThan(0.7);
    }
    expect(state.makeup).toBe(0);
  });

  it('comes to exact rest in silence', () => {
    const state = make({ makeupDb: 4 });
    run(state, noise(0.9, 4800));
    const out = run(state, new Float32Array(RATE * 3));
    expect(out.left.every((v) => v === 0)).toBe(true);
    expect(state.reduction).toBe(0);
    expect(state.held).toBe(0);
  });

  it('is not poisoned by samples that are not numbers', () => {
    const state = make();
    const input = level(-8, 0.1);
    input[100] = NaN;
    input[200] = Infinity;
    input[300] = -Infinity;
    const out = run(state, input);
    expect(out.left.every(Number.isFinite)).toBe(true);
    expect(out.left[100]).toBe(0);
    expect(db(run(state, level(-8, 0.5)).left.at(-1)!)).toBeCloseTo(-17, 2);
    // Numbers too small to matter go through without upsetting anything.
    const tiny = new Float32Array(1280).fill(1e-42);
    expect(run(make(), tiny).left).toEqual(tiny);
  });

  it('puts up with settings outside their range', () => {
    const state = make({
      ratio: 0,
      attackMs: 0,
      releaseMs: -5,
      thresholdDb: NaN,
      makeupDb: Infinity,
    });
    const out = run(state, noise(0.9, 4800));
    expect(out.left.every(Number.isFinite)).toBe(true);
  });

  it('remembers the most it took off, for the meter', () => {
    const state = make();
    run(state, level(-8, 0.2));
    expect(state.most).toBeCloseTo(9, 1);
    state.most = 0;
    run(state, new Float32Array(BLOCK));
    expect(state.most).toBeGreaterThan(8);
  });

  it('has the knee it is given', () => {
    for (const kneeDb of [0, 6, 24]) {
      for (const input of [-28, -21, -20, -18, -6]) {
        const out = run(make({ kneeDb }), level(input, 0.5));
        const expected = input - reductionFor(input, -20, 4, kneeDb);
        expect(db(out.left.at(-1)!)).toBeCloseTo(expected, 2);
      }
    }
  });

  it('lets through as much of what came in as the mix says', () => {
    // 9 dB off and 6 dB of makeup, half and half with the sound as it was.
    const half = run(make({ makeupDb: 6, mix: 0.5 }), level(-8, 0.5));
    const both = 0.5 * 10 ** (-8 / 20) + 0.5 * 10 ** (-11 / 20);
    expect(db(half.left.at(-1)!)).toBeCloseTo(db(both), 2);
    const input = noise(0.9, 9600);
    expect(run(make({ makeupDb: 6, mix: 0 }), input).left).toEqual(input);
  });

  it('is mixed in and out without a step, and then costs nothing', () => {
    const state = make({ makeupDb: 6, mix: 0, thresholdDb: -40 });
    expect(compressorIsIdle(state)).toBe(true);
    const steady = level(-3, 0.2);
    const gains: number[] = [];
    for (const mix of [0, 1, 0]) {
      setCompressor(state, settings({ makeupDb: 6, thresholdDb: -40, mix, kneeDb: 12 * mix }));
      expect(compressorIsIdle(state)).toBe(false);
      run(state, steady).left.forEach((v) => gains.push(v / steady[0]!));
    }
    for (let i = 1; i < gains.length; i += 1) {
      expect(Math.abs(db(gains[i]! / gains[i - 1]!))).toBeLessThan(0.3);
    }
    expect(compressorIsIdle(state)).toBe(true);
    const tone = sine(100, -3, 0.2);
    expect(run(state, tone).left).toEqual(tone);
  });

  it('sounds as it did before it had a knee and a mix to set', () => {
    // The sum of the bits of what came out then, for the same sound and settings.
    const sound = noise(0.9, RATE / 2).map((v, i) => v * Math.abs(Math.sin(i / 3000)));
    const settled = run(make({ makeupDb: 5, attackMs: 3 }), sound, sine(300, -9, 0.5));
    expect([fingerprint(settled.left), fingerprint(settled.right)]).toEqual([
      3135613027, 4195835076,
    ]);
    const state = make();
    run(state, sound);
    setCompressor(state, settings({ thresholdDb: -40, ratio: 12, makeupDb: 12, releaseMs: 400 }));
    expect(fingerprint(run(state, sound).left)).toBe(915297079);
  });
});
