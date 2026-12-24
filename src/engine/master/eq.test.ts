import { describe, expect, it } from 'vitest';
import { NO_EFFECTS, type Equaliser } from '../fx/types';
import { MasterEq } from './eq';
import { db, differing, noise, sine, toneIn } from './test-signals';

const RATE = 48000;
const eq = (change: Partial<Equaliser>): Equaliser => ({ ...NO_EFFECTS.eq, on: true, ...change });

function run(filter: MasterEq, input: Float32Array, block = 128): Float32Array {
  const left = input.slice();
  const right = input.slice();
  for (let at = 0; at < left.length; at += block) {
    const [l, r] = [left, right].map((side) => side.subarray(at, at + block));
    filter.run(l!, r!, l!.length);
  }
  expect(differing(left, right)).toBe(0);
  return left;
}

/** What it does to a tone, in dB. */
function at(hz: number, change: Partial<Equaliser>, rate = RATE): number {
  const out = run(new MasterEq(rate, eq(change)), sine(hz, -12, 0.6, rate));
  return db(toneIn(out, hz, rate, rate * 0.2)) + 12;
}

describe('the equaliser', () => {
  it('passes the very same samples when it is off or nothing is turned', () => {
    const input = noise(0.5, 4800);
    expect(differing(run(new MasterEq(RATE, eq({})), input), input)).toBe(0);
    const off = { ...eq({ lowDb: 9, lowCutHz: 200, highDb: 4 }), on: false };
    expect(differing(run(new MasterEq(RATE, off), input), input)).toBe(0);
  });

  it.each([44100, 48000])('does what its knobs say at %s Hz', (rate) => {
    expect(at(20, { lowDb: 6 }, rate)).toBeCloseTo(6, 0);
    expect(at(120, { lowDb: 6 }, rate)).toBeCloseTo(3, 1);
    expect(at(3000, { lowDb: 6 }, rate)).toBeCloseTo(0, 1);
    expect(at(300, { bodyDb: -5 }, rate)).toBeCloseTo(-5, 1);
    expect(at(1000, { midDb: 4 }, rate)).toBeCloseTo(4, 1);
    expect(at(2500, { midDb: 4, midHz: 2500 }, rate)).toBeCloseTo(4, 1);
    expect(at(8000, { highDb: -8 }, rate)).toBeCloseTo(-4, 1);
    expect(at(18000, { highDb: 5 }, rate)).toBeCloseTo(5, 0);
    expect(at(100, { highDb: 5 }, rate)).toBeCloseTo(0, 1);
    expect(at(40, { lowCutHz: 80 }, rate)).toBeCloseTo(-12.3, 0);
    expect(at(80, { lowCutHz: 80 }, rate)).toBeCloseTo(-3, 1);
    expect(at(1000, { lowCutHz: 80 }, rate)).toBeCloseTo(0, 1);
  });

  it('is turned, switched off and on again without a click', () => {
    const filter = new MasterEq(RATE, eq({}));
    const tone = sine(100, -12, 0.25);
    const settings = [
      eq({ lowDb: 12, midDb: -9, highDb: 6 }),
      eq({ lowDb: -12, midHz: 4000, midDb: 9, lowCutHz: 60 }),
      { ...eq({ lowDb: -12, midDb: 9, lowCutHz: 60 }), on: false },
      eq({ bodyDb: 15, lowCutHz: 300 }),
      eq({}),
    ];
    // As if the tone had been there before.
    let last = -Math.fround(Math.sin((2 * Math.PI * 100) / RATE) * 10 ** (-12 / 20));
    let before = 2 * last;
    let bend = 0;
    for (const each of settings) {
      filter.set(each);
      const out = run(filter, tone);
      for (const value of out) {
        // The bend of a 100 Hz tone is tiny. A click or a step would stand out of it.
        bend = Math.max(bend, Math.abs(value - 2 * last + before));
        before = last;
        last = value;
      }
    }
    // At full scale: 0.00017 for the tone itself, and as much as a step of -50 dB would be.
    expect(bend).toBeLessThan(0.003);
    expect(differing(run(filter, tone), tone)).toBe(0);
  });

  it('is quite still again after silence', () => {
    const filter = new MasterEq(RATE, eq({ lowDb: 6, lowCutHz: 20 }));
    run(filter, noise(0.5, 4800));
    const out = run(filter, new Float32Array(RATE * 4));
    expect(out.at(-1)).toBe(0);
  });
});
