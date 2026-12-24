import { describe, expect, it } from 'vitest';
import { REVERB_SEC, reverbImpulse } from './impulse';
import { REVERBS, type ReverbKind } from './types';

const RATE = 48000;

function energy(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  for (let i = Math.round(from); i < Math.min(to, samples.length); i += 1) sum += samples[i]! ** 2;
  return sum;
}
/** Everything below (or above) `hz`. */
function part(samples: Float32Array, hz: number, below: boolean): Float32Array {
  const k = 1 - Math.exp((-2 * Math.PI * hz) / RATE);
  let low = 0;
  return samples.map((v) => {
    low += k * (v - low);
    return below ? low : v - low;
  });
}
/** Seconds to die away by 60 dB, from how fast the energy still to come shrinks between -5 and -35 dB. */
function ringsFor(samples: Float32Array): number {
  const all = energy(samples);
  let left = all;
  let from = 0;
  for (let i = 0; i < samples.length; i += 1) {
    left -= samples[i]! ** 2;
    const db = 10 * Math.log10(left / all);
    if (from === 0 && db < -5) from = i;
    if (db < -35) return ((i - from) / RATE) * 2;
  }
  return NaN;
}

describe('reverbImpulse', () => {
  it.each(REVERBS)('%s dies away in about the time it should', (kind) => {
    const wanted = { room: 0.6, plate: 1.8, hall: 3.5 }[kind];
    expect(REVERB_SEC[kind]).toBeGreaterThanOrEqual(wanted);
    for (const channel of reverbImpulse(kind, RATE)) {
      expect(ringsFor(channel) / wanted).toBeGreaterThan(0.8);
      expect(ringsFor(channel) / wanted).toBeLessThan(1.15);
      expect(channel.length / RATE).toBeCloseTo(REVERB_SEC[kind], 3);
      expect(channel.every(Number.isFinite)).toBe(true);
      expect(Math.abs(channel.at(-1)!)).toBeLessThan(1e-5);
    }
  });

  it('leaves a moment before the first of it, longer in a bigger space', () => {
    const starts = REVERBS.map(
      (kind) => reverbImpulse(kind, RATE)[0].findIndex((v) => v !== 0) / RATE,
    );
    expect(starts[0]).toBeGreaterThan(0.001);
    expect(starts[1]).toBeGreaterThan(starts[0]!);
    expect(starts[2]).toBeGreaterThan(starts[1]!);
    expect(starts[2]).toBeLessThan(0.04);
  });

  it('is different in each ear', () => {
    for (const kind of REVERBS) {
      const [left, right] = reverbImpulse(kind, RATE);
      let both = 0;
      for (let i = 0; i < left.length; i += 1) both += left[i]! * right[i]!;
      expect(Math.abs(both) / Math.sqrt(energy(left) * energy(right))).toBeLessThan(0.1);
      expect(10 * Math.log10(energy(left) / energy(right))).toBeLessThan(1);
    }
  });

  it('gets darker as it dies', () => {
    for (const kind of REVERBS) {
      const [left] = reverbImpulse(kind, RATE);
      const bright = (from: number, to: number) => {
        const a = from * left.length;
        const b = to * left.length;
        return energy(part(left, 4000, false), a, b) / energy(part(left, 1000, true), a, b);
      };
      expect(bright(0.6, 0.8)).toBeLessThan(bright(0.02, 0.15) * 0.6);
    }
  });

  it('is as loud in every kind, whatever the sample rate', () => {
    // Music has most of its power in the lower half: weigh it so.
    const loudness = (kind: ReverbKind, rate: number) =>
      10 *
      Math.log10(energy(part(reverbImpulse(kind, rate)[0], (1000 * RATE) / rate, true)) * rate);
    const wanted = loudness('plate', RATE);
    for (const kind of REVERBS) {
      expect(Math.abs(loudness(kind, RATE) - wanted)).toBeLessThan(0.3);
      expect(Math.abs(loudness(kind, 44100) - wanted)).toBeLessThan(0.5);
    }
  });

  it('is the same every time, and quickly made', () => {
    const first = reverbImpulse('hall', RATE);
    const began = performance.now();
    const again = reverbImpulse('hall', RATE);
    expect(performance.now() - began).toBeLessThan(50);
    expect(again).toEqual(first);
  });
});
