import { describe, expect, it } from 'vitest';
import { createGateState, gateBlock, gateIsIdle, setGate, type GateState } from './gate';
import { NO_EFFECTS, type Gate } from './types';

const RATE = 48000;

const settings = (change: Partial<Gate> = {}): Gate => ({
  ...NO_EFFECTS.gate,
  on: true,
  thresholdDb: -40,
  releaseMs: 100,
  ...change,
});
const make = (change?: Partial<Gate>) => createGateState(RATE, settings(change));

function run(state: GateState, input: Float32Array, key = input, block = 128): Float32Array {
  const left = new Float32Array(input.length);
  const right = new Float32Array(input.length);
  for (let at = 0; at < input.length; at += block) {
    const end = Math.min(at + block, input.length);
    const [sound, heard] = [input.subarray(at, end), key.subarray(at, end)];
    gateBlock(
      state,
      heard,
      heard,
      sound,
      sound,
      left.subarray(at, end),
      right.subarray(at, end),
      end - at,
    );
  }
  expect(right).toEqual(left);
  return left;
}

const db = (gain: number) => 20 * Math.log10(gain);
const frames = (seconds: number) => Math.round(seconds * RATE);
/** `loud` gives the level in dB at each moment. */
const tone = (hz: number, seconds: number, loud: (sec: number) => number) =>
  Float32Array.from(
    { length: frames(seconds) },
    (_, i) => 10 ** (loud(i / RATE) / 20) * Math.sin((2 * Math.PI * hz * i) / RATE),
  );
/** What it did to each sample. The sound must never be silent. */
const gains = (state: GateState, key: Float32Array) =>
  run(state, new Float32Array(key.length).fill(0.5), key).map((v) => v * 2);
/** How many times it opened, and how many it shut. */
function turns(gain: Float32Array): [number, number] {
  let [opened, shut, open] = [0, 0, gain[0]! > 0.5];
  for (const g of gain) {
    if (!open && g > 0.9) [open, opened] = [true, opened + 1];
    if (open && g < 0.1) [open, shut] = [false, shut + 1];
  }
  return [opened, shut];
}

describe('gateBlock', () => {
  it('takes away what is quieter than the threshold, all of it', () => {
    const out = run(
      make(),
      tone(300, 1, () => -46),
    );
    expect(out.every((v) => v === 0)).toBe(true);
  });

  it('passes the very same samples while it is open', () => {
    const state = make();
    run(
      state,
      tone(300, 0.1, () => -12),
    );
    const sound = tone(90, 0.5, () => -30);
    expect(run(state, sound)).toEqual(sound);
  });

  it('is open within 2 ms, and by then hides no more than a tenth of a dB', () => {
    for (const hz of [80, 300, 2000]) {
      const key = new Float32Array(frames(0.3));
      key.set(
        tone(hz, 0.2, () => -12),
        frames(0.1),
      );
      const gain = gains(make(), key);
      const heard = key.findIndex((v) => Math.abs(v) >= 10 ** (-40 / 20));
      expect(db(gain[heard + frames(0.002)]!)).toBeGreaterThan(-0.1);
      expect(gain.slice(0, heard - 4).every((v) => v === 0)).toBe(true);
    }
  });

  it('opens and shuts without a click', () => {
    // A low note swelling out of nothing and dying away. All that is sharp in the result is the
    // gate's own doing.
    const sound = tone(110, 1.5, (sec) => -60 + 48 * Math.sin((Math.PI * sec) / 1.5));
    const out = run(make({ thresholdDb: -30 }), sound);
    let [sharpest, loudest] = [0, 0];
    for (let i = 3; i < out.length; i += 1) {
      const third = out[i]! - 3 * out[i - 1]! + 3 * out[i - 2]! - out[i - 3]!;
      sharpest = Math.max(sharpest, Math.abs(third));
      loudest = Math.max(loudest, Math.abs(out[i]!));
    }
    // A click as loud as the note would be at 0 dB here.
    expect(db(sharpest / loudest)).toBeLessThan(-50);
  });

  it('opens once and shuts once for a note that dies away', () => {
    // Plain, wavering, with a second string beating against it, and in a noisy room.
    const rough = tone(97, 4, (sec) => -10 - 15 * sec);
    const shapes = [
      tone(110, 4, (sec) => -10 - 15 * sec),
      tone(41, 4, (sec) => -10 - 15 * sec),
      tone(220, 4, (sec) => -10 - 15 * sec + 3 * Math.sin(2 * Math.PI * 4 * sec)),
      rough.map((v, i) => v + 0.15 * v * Math.sin(i / 700)),
      rough.map((v, i) => v + 0.002 * Math.sin(i * 1.7) * Math.sin(i * 0.013)),
    ];
    for (const shape of shapes) {
      const key = new Float32Array(frames(4.2));
      key.set(shape, frames(0.1));
      expect(turns(gains(make(), key))).toEqual([1, 1]);
    }
  });

  it('stays open between the waves of the lowest notes', () => {
    const gain = gains(
      make({ releaseMs: 20 }),
      tone(30, 1, () => -37),
    );
    expect(gain.slice(frames(0.02)).every((v) => v === 1)).toBe(true);
  });

  it('is shut a release time after it begins to shut', () => {
    for (const releaseMs of [20, 150, 1000]) {
      const state = make({ releaseMs });
      gains(
        state,
        tone(300, 0.1, () => -6),
      );
      const gain = gains(state, new Float32Array(frames(2)));
      const starts = gain.findIndex((v) => v < 1);
      // It waits a moment first, in case there is more to come.
      expect(starts / RATE).toBeGreaterThan(0.03);
      expect(starts / RATE).toBeLessThan(0.08);
      expect(db(gain[starts + frames(releaseMs / 1000 / 2)]!)).toBeGreaterThan(-40);
      expect(gain[starts + frames((releaseMs / 1000) * 1.2)]).toBe(0);
      for (let i = starts; i < gain.length; i += 1) {
        expect(gain[i]!).toBeLessThanOrEqual(gain[i - 1]!);
      }
    }
  });

  it('listens to one sound and works on another', () => {
    const sound = new Float32Array(9600).fill(0.001);
    const loud = tone(300, 0.2, () => -6);
    expect(run(make(), sound, loud).at(-1)).toBe(sound[0]);
    expect(run(make(), loud, sound).at(-1)).toBe(0);
  });

  it('hears whichever side is the loud one', () => {
    const [loud, soft] = [tone(300, 0.1, () => -6), tone(300, 0.1, () => -60)];
    for (const [a, b] of [
      [loud, soft],
      [soft, loud],
    ] as const) {
      const [left, right] = [new Float32Array(4800), new Float32Array(4800)];
      gateBlock(make(), a, b, a, b, left, right, 4800);
      expect(left.subarray(2400)).toEqual(a.subarray(2400));
      expect(right.subarray(2400)).toEqual(b.subarray(2400));
    }
  });

  it('is switched on and off without a step, and off passes the very same samples', () => {
    const state = createGateState(RATE, { ...settings(), on: false });
    expect(gateIsIdle(state)).toBe(true);
    const quiet = tone(200, 0.4, () => -50);
    const pieces = [run(state, quiet)];
    expect(pieces[0]).toEqual(quiet);
    for (const on of [true, false]) {
      setGate(state, settings({ on }));
      pieces.push(gains(state, quiet));
    }
    const [, shutting, opening] = pieces as [Float32Array, Float32Array, Float32Array];
    expect(shutting[0]).toBeGreaterThan(0.98);
    expect(shutting.at(-1)).toBe(0);
    expect(opening[0]).toBeLessThan(0.05);
    expect(opening.at(-1)).toBe(1);
    for (const gain of [shutting, opening]) {
      for (let i = 1; i < gain.length; i += 1) {
        expect(Math.abs(gain[i]! - gain[i - 1]!)).toBeLessThan(0.06);
      }
    }
    expect(gateIsIdle(state)).toBe(true);
    expect(run(state, quiet)).toEqual(quiet);
  });

  it('puts up with samples that are not numbers and settings out of range', () => {
    const state = make({ thresholdDb: NaN, releaseMs: -5 });
    const input = tone(300, 0.1, () => -6);
    [input[100], input[200], input[300]] = [NaN, Infinity, -Infinity];
    expect(run(state, input).every(Number.isFinite)).toBe(true);
    expect(
      run(
        state,
        tone(300, 0.1, () => -6),
      ).at(-1),
    ).toBeCloseTo(tone(300, 0.1, () => -6).at(-1)!, 6);
  });
});
