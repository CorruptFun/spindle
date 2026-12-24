import { describe, expect, it } from 'vitest';
import { rideGain, type RidePoint } from '../fx/types';
import { LEAST_APART_SEC, lineValue, rampSteps, sameLine, softened } from './rides';

const line = (...points: [atSec: number, value: number][]): RidePoint[] =>
  points.map(([atSec, value]) => ({ atSec, value }));

/** The gain a player hears at `at`: straight between the steps it was given, starting from `from`. */
function played(points: readonly RidePoint[], from: number, to: number, at: number): number {
  let last = { atSec: from, value: lineValue(points, from) };
  for (const step of rampSteps(points, from, to)) {
    if (step.atSec >= at) {
      const part = (at - last.atSec) / (step.atSec - last.atSec);
      return rideGain(last.value) + (rideGain(step.value) - rideGain(last.value)) * part;
    }
    last = step;
  }
  return rideGain(last.value);
}

describe('lineValue', () => {
  it('is level before the first point and after the last, and straight between', () => {
    const points = line([1, 0.2], [3, 0.8], [4, 0.4]);
    expect(lineValue(points, -5)).toBe(0.2);
    expect(lineValue(points, 1)).toBe(0.2);
    expect(lineValue(points, 2)).toBeCloseTo(0.5);
    expect(lineValue(points, 3)).toBeCloseTo(0.8);
    expect(lineValue(points, 3.25)).toBeCloseTo(0.7);
    expect(lineValue(points, 99)).toBe(0.4);
    expect(lineValue(line([2, 0.3]), 0)).toBe(0.3);
  });
});

describe('softened', () => {
  it('leaves a line alone that has no corners to round', () => {
    const points = line([0, 0], [1, 1], [1.5, 1]);
    expect(softened(points)).toBe(points);
  });

  it('spreads a jump over a moment, so that it cannot click', () => {
    const soft = softened(line([0, 1], [1, 1], [1, 0], [2, 0]));
    expect(lineValue(soft, 1)).toBe(1);
    expect(lineValue(soft, 1 + LEAST_APART_SEC)).toBe(0);
    for (let i = 1; i < soft.length; i += 1) {
      expect(soft[i]!.atSec - soft[i - 1]!.atSec).toBeGreaterThanOrEqual(LEAST_APART_SEC - 1e-12);
    }
  });

  it('keeps a pile of points in order', () => {
    const soft = softened(line([1, 0], [1, 1], [1, 0], [1.001, 0.5]));
    expect(soft.map((point) => point.value)).toEqual([0, 1, 0, 0.5]);
    for (let i = 1; i < soft.length; i += 1) {
      expect(soft[i]!.atSec).toBeGreaterThan(soft[i - 1]!.atSec);
    }
  });
});

describe('rampSteps', () => {
  it('ends where it was asked to, and passes through every point', () => {
    const points = line([1, 0.2], [1.55, 0.8], [2, 0.8]);
    const steps = rampSteps(points, 0.5, 3);
    const places = steps.map((step) => step.atSec);
    for (const at of [1, 1.55, 2, 3]) expect(places).toContain(at);
    expect(places[0]).toBe(1);
    expect([...places].sort((a, b) => a - b)).toEqual(places);
    expect(new Set(places).size).toBe(places.length);
    expect(steps.at(-1)).toEqual({ atSec: 3, value: 0.8 });
    // A level stretch needs only its end.
    expect(places.filter((at) => at > 1.55)).toEqual([2, 3]);
  });

  it('gives nothing for no time, and stops at the last point when there is no end', () => {
    const points = line([1, 0.2], [2, 0.8]);
    expect(rampSteps(points, 1.5, 1.5)).toEqual([]);
    expect(rampSteps(points, 0, Infinity).at(-1)).toEqual({ atSec: 2, value: 0.8 });
    expect(rampSteps(points, 5, Infinity)).toEqual([]);
    expect(rampSteps(points, 5, 6)).toEqual([{ atSec: 6, value: 0.8 }]);
  });

  it('is within a tenth of a dB of the line, however steep', () => {
    for (const seconds of [0.05, 0.4, 3, 60]) {
      const points = line([0.3, 0.05], [0.3 + seconds, 1]);
      for (let i = 0; i <= 200; i += 1) {
        const at = 0.3 + (seconds * i) / 200;
        const wanted = rideGain(lineValue(points, at));
        const heard = played(points, 0, 0.5 + seconds, at);
        expect(Math.abs(20 * Math.log10(heard / wanted))).toBeLessThan(0.1);
      }
    }
  });

  it('comes to the same whether it is asked for at once or a piece at a time', () => {
    const points = line([0.13, 1], [0.9, 0.1], [0.9 + LEAST_APART_SEC, 0.7], [2, 0]);
    const whole = rampSteps(points, 0, 2.5);
    const pieces: RidePoint[] = [];
    for (let i = 0; i < 100; i += 1) pieces.push(...rampSteps(points, i * 0.025, (i + 1) * 0.025));
    const heard = (steps: readonly RidePoint[], at: number) => {
      const next = steps.findIndex((step) => step.atSec >= at);
      const b = steps[next]!;
      const a = steps[next - 1] ?? { atSec: 0, value: lineValue(points, 0) };
      return a.value + ((b.value - a.value) * (at - a.atSec)) / (b.atSec - a.atSec);
    };
    for (let at = 0.01; at < 2.4; at += 0.0137) {
      expect(heard(pieces, at)).toBeCloseTo(heard(whole, at), 6);
      expect(heard(pieces, at)).toBeCloseTo(lineValue(points, at), 6);
    }
  });
});

describe('sameLine', () => {
  it('compares what is in them', () => {
    expect(sameLine(line([1, 2], [3, 4]), line([1, 2], [3, 4]))).toBe(true);
    expect(sameLine(line([1, 2], [3, 4]), line([1, 2], [3, 5]))).toBe(false);
    expect(sameLine(line([1, 2]), line([1, 2], [3, 5]))).toBe(false);
    expect(sameLine(line([1, 2]), null)).toBe(false);
    expect(sameLine(null, null)).toBe(true);
  });
});
