import { describe, expect, it } from 'vitest';
import { RIDE_UNITY, rideGain } from '@/engine/fx/types';
import { gainToDb } from '@/lib/audio-math';
import type { AutomationPoint } from '@/studio/tracks/types';
import {
  describeValue,
  linePath,
  nearestPoint,
  nudgeValue,
  placeFor,
  pointsToDraw,
  spokenPlace,
  spokenValue,
  valueAt,
  yOf,
} from './line-geometry';

const line = (...places: [beat: number, value: number][]): AutomationPoint[] =>
  places.map(([beat, value], index) => ({ id: `p${index}`, beat, value }));
const db = (value: number) => gainToDb(rideGain(value));

describe('heights', () => {
  it('has loud at the top, silence at the bottom, and room for a point at both', () => {
    expect(yOf('volume', 1)).toBeGreaterThanOrEqual(8);
    expect(yOf('volume', 0)).toBeLessThanOrEqual(91);
    expect(yOf('volume', 1)).toBeLessThan(yOf('volume', RIDE_UNITY));
  });

  it('has right at the top and left at the bottom for pan, with the centre between them', () => {
    expect(yOf('pan', 1)).toBe(yOf('volume', 1));
    expect(yOf('pan', -1)).toBe(yOf('volume', 0));
    expect(yOf('pan', 0)).toBeCloseTo((yOf('pan', 1) + yOf('pan', -1)) / 2);
  });

  it('reads a height back, and stops at the ends', () => {
    for (const value of [0, 0.3, 1]) {
      expect(valueAt('reverb', yOf('reverb', value))).toBeCloseTo(value);
      expect(valueAt('pan', yOf('pan', value * 2 - 1))).toBeCloseTo(value * 2 - 1);
    }
    expect(valueAt('volume', -50)).toBe(1);
    expect(valueAt('pan', 500)).toBe(-1);
  });
});

describe('where a point goes', () => {
  const settings = { grid: 1, rests: [0.5], free: false, last: 128 };

  it('lands on the grid in time, and on the resting height when it is close to it', () => {
    const y = yOf('reverb', 0.5);
    expect(placeFor('reverb', { beat: 3.4, y: y - 3 }, settings)).toEqual({ beat: 3, value: 0.5 });
    expect(placeFor('reverb', { beat: 3.6, y: y - 12 }, settings).beat).toBe(4);
    expect(placeFor('reverb', { beat: 3.6, y: y - 12 }, settings).value).toBeGreaterThan(0.6);
  });

  it('goes anywhere while Alt is held', () => {
    const y = yOf('reverb', 0.5) - 3;
    const place = placeFor('reverb', { beat: 3.4, y }, { ...settings, free: true });
    expect(place.beat).toBe(3.4);
    expect(place.value).toBeCloseTo(valueAt('reverb', y));
  });

  it('stays on the timeline', () => {
    expect(placeFor('volume', { beat: -4, y: 0 }, settings).beat).toBe(0);
    expect(placeFor('volume', { beat: 400, y: 0 }, settings).beat).toBe(128);
  });
});

describe('the point a press means', () => {
  const points = line([4, 0.5], [5, 0.5], [40, 1]);
  const at = (beat: number, value: number) => ({ x: beat * 10, y: yOf('delay', value) });

  it('is the nearest one within reach', () => {
    expect(nearestPoint(points, 'delay', at(4.4, 0.5), 10, 24)?.id).toBe('p0');
    expect(nearestPoint(points, 'delay', at(4.6, 0.5), 10, 24)?.id).toBe('p1');
    expect(nearestPoint(points, 'delay', at(20, 0.5), 10, 24)).toBeNull();
    expect(nearestPoint(points, 'delay', at(40, 0), 10, 24)).toBeNull();
  });

  it('is the one on top of two in the same place', () => {
    const stacked = line([4, 0.5], [4, 0.5]);
    expect(nearestPoint(stacked, 'delay', at(4, 0.5), 10, 24)?.id).toBe('p1');
  });
});

describe('the line', () => {
  const view = { from: 0, to: 1000 };

  it('is level before the first point and after the last', () => {
    const top = yOf('reverb', 1);
    const bottom = yOf('reverb', 0);
    expect(linePath(line([10, 1], [20, 0]), 'reverb', 10, view)).toBe(
      `M0 ${top}L100 ${top}L200 ${bottom}L1000 ${bottom}`,
    );
  });

  it('jumps where two points share a beat', () => {
    const top = yOf('reverb', 1);
    const bottom = yOf('reverb', 0);
    expect(linePath(line([10, 1], [10, 0]), 'reverb', 10, view)).toBe(
      `M0 ${top}L100 ${top}L100 ${bottom}L1000 ${bottom}`,
    );
  });

  it('leaves out what is out of sight, but not the slope that leads into view', () => {
    const many = line(
      ...Array.from({ length: 900 }, (_, i): [number, number] => [i, (i % 11) / 10]),
    );
    const path = linePath(many, 'reverb', 10, { from: 4000, to: 5000 });
    expect(path.split('L').length).toBeLessThan(110);
    expect(path.startsWith('M0 ')).toBe(true);
    // Between two points the edge of the view is on the slope, not on either of them.
    const slope = linePath(line([0, 0], [100, 1]), 'reverb', 10, { from: 500, to: 600 });
    expect(slope).toBe(
      `M0 ${Math.round(yOf('reverb', 0.5) * 10) / 10}L100 ${Math.round(yOf('reverb', 0.6) * 10) / 10}`,
    );
  });

  it('has none without points', () => {
    expect(linePath([], 'reverb', 10, view)).toBe('');
  });
});

describe('the points worth putting on the page', () => {
  const many = line(...Array.from({ length: 900 }, (_, i): [number, number] => [i, 0.5]));

  it('are all of a few', () => {
    expect(pointsToDraw(many.slice(0, 12), 10, { from: 5000, to: 6000 }, null)).toHaveLength(12);
  });

  it('are those in view of many, and the chosen one wherever it is', () => {
    const shown = pointsToDraw(many, 10, { from: 4000, to: 5000 }, 'p3');
    expect(shown.length).toBeLessThan(112);
    expect(shown[0]?.id).toBe('p3');
    expect(shown.some((point) => point.id === 'p450')).toBe(true);
  });
});

describe('a step of an arrow key', () => {
  it('is a whole dB where it is loud, and never sticks on the way down to silence', () => {
    expect(db(nudgeValue('volume', RIDE_UNITY, -1))).toBeCloseTo(-1);
    expect(db(nudgeValue('volume', RIDE_UNITY, 1))).toBeCloseTo(1);
    const between = nudgeValue('volume', RIDE_UNITY, -1) + 0.012;
    expect(db(nudgeValue('volume', between, -1))).toBeCloseTo(-1);

    let value = 1;
    let steps = 0;
    while (value > 0 && steps < 100) {
      const next = nudgeValue('volume', value, -1);
      expect(next).toBeLessThan(value);
      value = next;
      steps += 1;
    }
    expect(steps).toBeLessThan(50);
    while (value < 1 && steps < 200) {
      const next = nudgeValue('volume', value, 1);
      expect(next).toBeGreaterThan(value);
      value = next;
      steps += 1;
    }
    expect(steps).toBeLessThan(100);
  });

  it('is two in a hundred for the others', () => {
    expect(nudgeValue('reverb', 0.45, 1)).toBeCloseTo(0.46);
    expect(nudgeValue('reverb', 0.46, 1)).toBeCloseTo(0.48);
    expect(nudgeValue('reverb', 0, -1)).toBe(0);
    expect(nudgeValue('pan', 0, -1)).toBeCloseTo(-0.02);
    expect(nudgeValue('pan', 1, 1)).toBe(1);
  });
});

describe('in words', () => {
  it('writes a value the way people say it', () => {
    expect(describeValue('volume', RIDE_UNITY)).toBe('0 dB');
    expect(describeValue('volume', 0.5)).toBe('−6 dB');
    expect(describeValue('volume', 1)).toBe('+6 dB');
    expect(describeValue('volume', 0.65)).toBe('−1.5 dB');
    expect(describeValue('volume', 0)).toBe('Silent');
    expect(describeValue('pan', -0.3)).toBe('30% left');
    expect(describeValue('pan', 0.3)).toBe('30% right');
    expect(describeValue('pan', 0.001)).toBe('Centre');
    expect(describeValue('delay', 0.45)).toBe('45%');
  });

  it('speaks it without signs', () => {
    expect(spokenValue('volume', 0.5)).toBe('minus 6 dB');
    expect(spokenValue('volume', 1)).toBe('plus 6 dB');
    expect(spokenValue('volume', RIDE_UNITY)).toBe('0 dB');
    expect(spokenValue('pan', -0.3)).toBe('30% left');
  });

  it('says where a point is, to the sixteenth and finer', () => {
    expect(spokenPlace(9)).toBe('bar 3 beat 2');
    expect(spokenPlace(9.25)).toBe('bar 3 beat 2.25');
    expect(spokenPlace(9.999999)).toBe('bar 3 beat 3');
    expect(spokenPlace(9.123)).toBe('bar 3 beat 2.12');
  });
});
