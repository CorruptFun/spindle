import { describe, expect, it } from 'vitest';
import { compressBlock, createCompressorState } from './compressor';
import { createDeEsserState, deEssBlock } from './de-esser';
import { createDriveState, driveBlock } from './drive';
import { createDynamicsState, dynamicsBlock, setDynamics, type DynamicsState } from './dynamics';
import { createGateState, gateBlock } from './gate';
import { dynamicsOf, needsDynamics, sameDynamics, type Dynamics } from './protocol';
import { NO_EFFECTS } from './types';

const RATE = 48000;
const BLOCK = 128;

const OFF: Dynamics = dynamicsOf(NO_EFFECTS);
const on = <K extends keyof Dynamics>(key: K, change: Partial<Dynamics[K]> = {}) =>
  ({ [key]: { ...OFF[key], ...change, on: true } }) as Pick<Dynamics, K>;
const ALL: Dynamics = {
  ...on('gate', { thresholdDb: -40 }),
  ...on('deEsser'),
  ...on('compressor'),
  ...on('drive'),
};
const make = (change: Partial<Dynamics>) => createDynamicsState(RATE, { ...OFF, ...change });

interface Stereo {
  readonly left: Float32Array;
  readonly right: Float32Array;
}

function inBlocks(input: Stereo, work: (from: Stereo, to: Stereo, frames: number) => void): Stereo {
  const { length } = input.left;
  const out = { left: new Float32Array(length), right: new Float32Array(length) };
  const part = ({ left, right }: Stereo, at: number, end: number) => ({
    left: left.subarray(at, end),
    right: right.subarray(at, end),
  });
  for (let at = 0; at < length; at += BLOCK) {
    const end = Math.min(at + BLOCK, length);
    work(part(input, at, end), part(out, at, end), end - at);
  }
  return out;
}
const run = (state: DynamicsState, input: Stereo): Stereo =>
  inBlocks(input, (from, to, frames) =>
    dynamicsBlock(state, from.left, from.right, from.left, from.right, to.left, to.right, frames),
  );

type Kernel<S> = (
  state: S,
  inLeft: Float32Array,
  inRight: Float32Array,
  outLeft: Float32Array,
  outRight: Float32Array,
  frames: number,
) => void;
const by =
  <S>(kernel: Kernel<S>, state: S) =>
  (from: Stereo, to: Stereo, frames: number) =>
    kernel(state, from.left, from.right, to.left, to.right, frames);

/** Something like singing: notes with pauses, an "s" now and then, and a little room behind it. */
function voice(seconds: number): Stereo {
  let seed = 1;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return seed / 0x80000000;
  };
  const left = Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const t = i / RATE;
    const sings = t % 0.5 < 0.35 ? Math.sin((Math.PI * (t % 0.5)) / 0.35) : 0;
    const hisses = t % 0.5 > 0.05 && t % 0.5 < 0.12 ? 0.2 : 0;
    return (
      0.5 * sings * Math.sin(2 * Math.PI * 220 * t) +
      hisses * Math.sin(2 * Math.PI * 7000 * t) * random() +
      0.0005 * random()
    );
  });
  return { left, right: left.map((v) => v * 0.6) };
}

describe('the four together', () => {
  it('pass the very same samples while all are off', () => {
    const input = voice(0.5);
    expect(run(make({}), input)).toEqual(input);
    expect(needsDynamics(OFF)).toBe(false);
    for (const key of ['gate', 'deEsser', 'compressor', 'drive'] as const) {
      expect(needsDynamics({ ...OFF, ...on(key) })).toBe(true);
    }
  });

  it('are each no more than what it is by itself', () => {
    const input = voice(1);
    const gate = createGateState(RATE, ALL.gate);
    const deEsser = createDeEsserState(RATE, ALL.deEsser);
    const compressor = createCompressorState(RATE, ALL.compressor);
    const drive = createDriveState(RATE, ALL.drive.amount);
    const gated = inBlocks(input, ({ left, right }, to, frames) =>
      gateBlock(gate, left, right, left, right, to.left, to.right, frames),
    );
    expect(run(make(on('gate', { thresholdDb: -40 })), input)).toEqual(gated);
    // And in this order.
    const deEssed = inBlocks(gated, by(deEssBlock, deEsser));
    const compressed = inBlocks(deEssed, by(compressBlock, compressor));
    const driven = inBlocks(compressed, by(driveBlock, drive));
    expect(run(make(ALL), input)).toEqual(driven);
  });

  it('sound as the compressor did when it was the only one', () => {
    const input = voice(1);
    const compressor = createCompressorState(RATE, ALL.compressor);
    const alone = inBlocks(input, by(compressBlock, compressor));
    expect(run(make(on('compressor')), input)).toEqual(alone);
  });

  it('come and go one by one without a step, and leave nothing behind', () => {
    const state = make({});
    const tone = Float32Array.from(
      { length: RATE / 2 },
      (_, i) => 0.4 * Math.sin((2 * Math.PI * 120 * i) / RATE),
    );
    const input = { left: tone, right: tone };
    const steepest = (samples: Float32Array) => {
      let most = 0;
      for (let i = 2; i < samples.length; i += 1) {
        most = Math.max(most, Math.abs(samples[i]! - 2 * samples[i - 1]! + samples[i - 2]!));
      }
      return most;
    };
    let settings = OFF;
    for (const change of [
      on('compressor', { makeupDb: 6 }),
      on('drive', { amount: 0.6 }),
      on('gate', { thresholdDb: -10 }),
      on('deEsser', { amount: 1 }),
      { compressor: OFF.compressor },
      { gate: OFF.gate },
      { drive: OFF.drive },
      { deEsser: OFF.deEsser },
    ]) {
      settings = { ...settings, ...change };
      setDynamics(state, settings);
      const changing = steepest(run(state, input).left);
      expect(changing).toBeLessThan(steepest(run(state, input).left) * 1.3 + 1e-3);
    }
    expect(run(state, input)).toEqual(input);
  });

  it('are silent when nothing comes in, and work again when something does', () => {
    const state = make(ALL);
    const [sung, silence] = [voice(1), voice(3)];
    silence.left.fill(0);
    silence.right.fill(0);
    const first = run(state, sung);
    const pause = run(state, silence);
    expect(pause.left.subarray(RATE).every((v) => v === 0)).toBe(true);
    const again = run(state, sung);
    for (let i = RATE / 2; i < RATE; i += 1) {
      expect(Math.abs(again.left[i]! - first.left[i]!)).toBeLessThan(2e-3);
    }
  });

  it('tell settings that are the same from others', () => {
    expect(sameDynamics(OFF, JSON.parse(JSON.stringify(OFF)) as Dynamics)).toBe(true);
    for (const change of [
      on('gate'),
      on('drive'),
      { compressor: { ...OFF.compressor, mix: 0.5 } },
      { deEsser: { ...OFF.deEsser, hz: 5000 } },
    ]) {
      expect(sameDynamics(OFF, { ...OFF, ...change })).toBe(false);
    }
  });
});
