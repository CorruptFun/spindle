import { describe, expect, it } from 'vitest';
import {
  createDeEsserState,
  deEssBlock,
  deEsserIsIdle,
  setDeEsser,
  type DeEsserState,
} from './de-esser';
import { NO_EFFECTS, type DeEsser } from './types';

const RATE = 48000;

const settings = (change: Partial<DeEsser> = {}): DeEsser => ({
  ...NO_EFFECTS.deEsser,
  on: true,
  ...change,
});
const make = (change?: Partial<DeEsser>, rate = RATE) => createDeEsserState(rate, settings(change));

function run(
  state: DeEsserState,
  left: Float32Array,
  right: Float32Array = left,
  block = 128,
): { left: Float32Array; right: Float32Array } {
  const out = { left: new Float32Array(left.length), right: new Float32Array(left.length) };
  for (let at = 0; at < left.length; at += block) {
    const end = Math.min(at + block, left.length);
    deEssBlock(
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

const sine = (hz: number, dbFs: number, seconds: number, rate = RATE) =>
  Float32Array.from(
    { length: Math.round(seconds * rate) },
    (_, i) => 10 ** (dbFs / 20) * Math.sin((2 * Math.PI * hz * i) / rate),
  );
const sum = (a: Float32Array, b: Float32Array) => a.map((v, i) => v + b[i]!);
function level(samples: Float32Array, fromSec = 0, toSec = Infinity): number {
  const part = samples.subarray(Math.round(fromSec * RATE), Math.round(toSec * RATE));
  return 10 * Math.log10(part.reduce((all, v) => all + v * v, 0) / part.length);
}

/** A tone of 80 ms, with silence before and after. */
function burst(hz: number, dbFs: number, rate = RATE): Float32Array {
  const out = new Float32Array(Math.round(0.3 * rate));
  out.set(sine(hz, dbFs, 0.08, rate), Math.round(0.1 * rate));
  return out;
}

describe('deEssBlock', () => {
  it('takes at least 6 dB off a 7 kHz burst, loud or soft, as it comes set', () => {
    for (const dbFs of [-50, -30, -6]) {
      const input = burst(7000, dbFs);
      const taken = level(input, 0.1, 0.18) - level(run(make(), input).left, 0.1, 0.18);
      expect(taken).toBeGreaterThan(6);
      expect(taken).toBeLessThan(12);
    }
  });

  it('leaves a 1 kHz tone as it is, to the bit', () => {
    for (const amount of [0.5, 1]) {
      // A tone that begins at once is all pitches at its first moment, so a little room is left there.
      const input = sine(1000, -3, 0.5);
      const { left } = run(make({ amount }), input);
      expect(Math.abs(level(left) - level(input))).toBeLessThan(0.05);
      expect(left.subarray(RATE / 4)).toEqual(input.subarray(RATE / 4));
    }
  });

  it('takes more the further it is turned, and only the highs', () => {
    let before = 0;
    for (const amount of [0.25, 0.5, 1]) {
      const input = sine(7000, -12, 0.3);
      const taken = level(input, 0.1) - level(run(make({ amount }), input).left, 0.1);
      expect(taken).toBeGreaterThan(before + 3);
      before = taken;
    }
    // A sharp sound with something low under it: that stays as loud as it was.
    const [low, high] = [sine(500, -30, 0.4), sine(8000, -12, 0.4)];
    const both = run(make({ amount: 1 }), sum(low, high)).left;
    const lowOf = (samples: Float32Array) => {
      let [re, im] = [0, 0];
      for (let i = 9600; i < 19200; i += 1) {
        re += samples[i]! * Math.cos((2 * Math.PI * 500 * i) / RATE);
        im += samples[i]! * Math.sin((2 * Math.PI * 500 * i) / RATE);
      }
      return 20 * Math.log10(Math.hypot(re, im));
    };
    expect(Math.abs(lowOf(both) - lowOf(low))).toBeLessThan(0.1);
    expect(level(both, 0.2)).toBeLessThan(level(high, 0.2) - 12);
  });

  it('works where it is told to', () => {
    const taken = (hz: number, tone: number) => {
      const input = sine(tone, -12, 0.3);
      return level(input, 0.1) - level(run(make({ hz }), input).left, 0.1);
    };
    expect(taken(3000, 4500)).toBeGreaterThan(6);
    expect(taken(10_000, 4500)).toBeLessThan(0.1);
    expect(taken(10_000, 12_000)).toBeGreaterThan(6);
  });

  it('is quick to act and quick to let go', () => {
    const state = make();
    const voice = sine(400, -12, 0.2);
    const ess = sine(7500, -20, 0.1);
    run(state, voice);
    const { left } = run(state, ess);
    // Within 20 ms of a vowel three times as loud.
    expect(level(ess, 0.02, 0.04) - level(left, 0.02, 0.04)).toBeGreaterThan(5);
    const after = run(state, voice).left;
    expect(Math.abs(level(after, 0.01, 0.03) - level(voice, 0.01, 0.03))).toBeLessThan(0.1);
    // And soon it is as if nothing had been.
    run(state, voice);
    expect(run(state, voice).left).toEqual(voice);
  });

  it('is switched on and off without a step, and off passes the very same samples', () => {
    const state = createDeEsserState(RATE, settings({ on: false }));
    // 7 kHz, and 0.1 s of it ends where it began.
    const tone = sine(7000, -12, 0.1);
    expect(deEsserIsIdle(state)).toBe(true);
    expect(run(state, tone).left).toEqual(tone);
    const envelope: number[] = [];
    for (const on of [true, false, true, false]) {
      setDeEsser(state, settings({ on, amount: 1 }));
      const { left } = run(state, tone);
      // Seven waves in 48 samples: the level of each such stretch.
      for (let i = 0; i < left.length; i += 48) envelope.push(level(left.subarray(i, i + 48)));
    }
    for (let i = 1; i < envelope.length; i += 1) {
      expect(Math.abs(envelope[i]! - envelope[i - 1]!)).toBeLessThan(4);
    }
    for (let i = 0; i < 4; i += 1) run(state, tone);
    expect(deEsserIsIdle(state)).toBe(true);
    expect(run(state, tone).left).toEqual(tone);
  });

  it('turns both sides down alike', () => {
    const [loud, soft] = [sine(7000, -12, 0.2), sine(9000, -40, 0.2)];
    const out = run(make(), loud, soft);
    const swapped = run(make(), soft, loud);
    expect(swapped.left).toEqual(out.right);
    expect(swapped.right).toEqual(out.left);
    expect(level(soft, 0.05) - level(out.right, 0.05)).toBeGreaterThan(6);
  });

  it('holds nothing back, whatever the size of the blocks', () => {
    const input = burst(7000, -12);
    const whole = run(make(), input).left;
    expect(whole.findIndex((v) => v !== 0)).toBe(input.findIndex((v) => v !== 0));
    const small = run(make(), input, input, 64).left;
    const odd = run(make(), input, input, 101).left;
    for (let i = 0; i < input.length; i += 1) {
      expect(Math.abs(small[i]! - whole[i]!)).toBeLessThan(1e-9);
      expect(Math.abs(odd[i]! - whole[i]!)).toBeLessThan(0.02);
    }
  });

  it('works at other sample rates', () => {
    for (const rate of [22_050, 44_100, 96_000]) {
      const input = burst(7000, -12, rate);
      const { left } = run(make({}, rate), input);
      const rms = (samples: Float32Array) =>
        10 * Math.log10(samples.reduce((all, v) => all + v * v, 0));
      expect(rms(input) - rms(left)).toBeGreaterThan(6);
      expect(run(make({ hz: 10_000 }, rate), input).left.every(Number.isFinite)).toBe(true);
    }
  });

  it('comes to rest in silence, and is not poisoned by samples that are not numbers', () => {
    const state = make();
    const input = sine(7000, -6, 0.1);
    [input[100], input[200], input[300]] = [NaN, Infinity, -Infinity];
    expect(run(state, input).left.every(Number.isFinite)).toBe(true);
    const out = run(state, new Float32Array(RATE)).left;
    expect(out.subarray(4800).every((v) => v === 0)).toBe(true);
    expect([state.reduction, ...state.left, ...state.right].every((v) => v === 0)).toBe(true);
    setDeEsser(state, settings({ amount: NaN, hz: Infinity }));
    expect(run(state, sine(7000, -6, 0.1)).left.every(Number.isFinite)).toBe(true);
  });
});
