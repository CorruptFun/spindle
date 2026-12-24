import { describe, expect, it } from 'vitest';
import { createRng } from '@/synth/rng';
import { stretch } from './stretch';

const RATE = 44_100;
const RATIOS = [0.5, 0.75, 0.93, 1.08, 1.5, 2];

const tone = (hz: readonly number[], sec: number): Float32Array =>
  Float32Array.from({ length: Math.round(sec * RATE) }, (_, i) =>
    hz.reduce((sum, f, n) => sum + 0.2 * Math.sin((2 * Math.PI * f * i) / RATE + n), 0),
  );

/** Level in dB and phase of one pitch, in windows of 100 ms along the sound, its ends left out. */
function follow(x: Float32Array, hz: number): { db: number; phase: number }[] {
  const n = Math.round(0.1 * RATE);
  const found = [];
  for (let at = n; at + 2 * n <= x.length; at += n / 2) {
    let [re, im] = [0, 0];
    for (let i = 0; i < n; i += 1) {
      const angle = (2 * Math.PI * hz * (at + i)) / RATE;
      const w = 1 - Math.cos((2 * Math.PI * (i + 0.5)) / n);
      re += w * x[at + i]! * Math.cos(angle);
      im -= w * x[at + i]! * Math.sin(angle);
    }
    found.push({ db: 20 * Math.log10((2 * Math.hypot(re, im)) / n), phase: Math.atan2(im, re) });
  }
  return found;
}

/** How far off a pitch is, in cents, from how its phase runs away. */
function centsOff(line: readonly { phase: number }[], hz: number): number {
  let turns = 0;
  for (let i = 1; i < line.length; i += 1) {
    const step = (line[i]!.phase - line[i - 1]!.phase) / (2 * Math.PI);
    turns += step - Math.round(step);
  }
  const off = turns / (0.05 * (line.length - 1));
  return Math.abs(1200 * Math.log2((hz + off) / hz));
}

describe('stretch', () => {
  it.each(RATIOS)('makes it exactly as long as asked, x%f', (ratio) => {
    for (const frames of [1, 2, 700, 10_001, 44_100]) {
      const x = tone([440], frames / RATE);
      expect(stretch([x], RATE, ratio)[0]).toHaveLength(Math.round(frames * ratio));
    }
  });

  it('gives the same back at the same length, and refuses what it cannot do', () => {
    const x = tone([440], 0.3);
    const [same] = stretch([x], RATE, 1);
    expect(same).toEqual(x);
    expect(same).not.toBe(x);
    for (const ratio of [0.4, 2.1, NaN])
      expect(() => stretch([x], RATE, ratio)).toThrow(RangeError);
    expect(stretch([], RATE, 2)).toEqual([]);
    expect(stretch([new Float32Array(0)], RATE, 2)[0]).toHaveLength(0);
  });

  it.each(RATIOS)('keeps every pitch of a chord, and keeps it steady, x%f', (ratio) => {
    for (const chord of [[55], [220, 277.2, 329.6], [98, 440, 2637]]) {
      const [y] = stretch([tone(chord, 1.5)], RATE, ratio);
      for (const hz of chord) {
        const line = follow(y!, hz);
        expect(centsOff(line, hz)).toBeLessThan(1);
        const levels = line.map(({ db }) => db);
        expect(Math.max(...levels) - Math.min(...levels)).toBeLessThan(0.3);
        expect(Math.abs(levels[2]! - 20 * Math.log10(0.2))).toBeLessThan(0.3);
      }
    }
  });

  it.each(RATIOS)('keeps hits sharp, in their place, and single, x%f', (ratio) => {
    for (const gap of [0.06, 0.125, 0.4]) {
      const x = new Float32Array(Math.round(1.5 * RATE));
      const places: number[] = [];
      for (let sec = 0.1; sec < 1.4; sec += gap) places.push(Math.round(sec * RATE));
      for (const at of places) x[at] = 0.8;
      const y = stretch([x], RATE, ratio)[0]!.slice();
      for (const place of places) {
        const from = Math.round(place * ratio - 0.001 * RATE);
        const around = y.subarray(from, from + Math.round(0.002 * RATE));
        const at = from + around.findIndex((v) => Math.abs(v) > 0.7);
        expect(y[at]).toBeCloseTo(0.8, 2);
        y.fill(0, at - 20, at + 20);
      }
      // Nothing is left of them anywhere else.
      expect(y.reduce((most, v) => Math.max(most, Math.abs(v)), 0)).toBeLessThan(0.01);
    }
  });

  it('leaves a drum as it was recorded for as long as it is loud', () => {
    const rng = createRng(3);
    const x = new Float32Array(RATE);
    for (let i = 0; i < RATE / 2; i += 1) x[i + 20_000] = rng.bipolar() * Math.exp(-i / 2000);
    const [y] = stretch([x], RATE, 1.5);
    // Its place is right to within a fraction of a millisecond.
    let worst = Infinity;
    for (let lag = -20; lag <= 20; lag += 1) {
      let off = 0;
      for (let i = 0; i < 1000; i += 1) {
        off = Math.max(off, Math.abs(y![30_000 + lag + i]! - x[20_000 + i]!));
      }
      worst = Math.min(worst, off);
    }
    expect(worst).toBeLessThan(0.02);
  });

  it('keeps both sides together', () => {
    const left = tone([330, 500], 1);
    const [a, b] = stretch([left, left.map((v) => -0.5 * v)], RATE, 1.3);
    let worst = 0;
    a!.forEach((v, i) => (worst = Math.max(worst, Math.abs(b![i]! + 0.5 * v))));
    expect(worst).toBeLessThan(1e-5);
  });

  it('keeps noise about as loud as it was', () => {
    const rng = createRng(9);
    const x = Float32Array.from({ length: RATE }, () => 0.2 * rng.bipolar());
    const power = (y: Float32Array) => y.reduce((sum, v) => sum + v * v, 0) / y.length;
    for (const ratio of RATIOS) {
      const change = 10 * Math.log10(power(stretch([x], RATE, ratio)[0]!) / power(x));
      expect(Math.abs(change)).toBeLessThan(2.5);
    }
  });
});
