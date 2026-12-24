import { describe, expect, it } from 'vitest';
import { NO_EFFECTS, type Equaliser } from '@/engine/fx/types';
import { curvePath, eqGainDb } from './eq-curve';

const eq = (values: Partial<Equaliser>): Equaliser => ({ ...NO_EFFECTS.eq, on: true, ...values });

describe('what an equaliser does to each frequency', () => {
  it('is nothing with every knob in the middle, or switched off', () => {
    for (const hz of [20, 120, 1000, 8000, 20000]) {
      expect(eqGainDb(eq({}), hz)).toBeCloseTo(0, 6);
      expect(eqGainDb(eq({ on: false, lowDb: 12, lowCutHz: 200 }), hz)).toBe(0);
    }
  });

  it('turns the lows and the highs up or down on their own side only', () => {
    const low = eq({ lowDb: 6 });
    expect(eqGainDb(low, 20)).toBeCloseTo(6, 0);
    expect(eqGainDb(low, 120)).toBeCloseTo(3, 1);
    expect(eqGainDb(low, 5000)).toBeCloseTo(0, 1);
    const high = eq({ highDb: -9 });
    expect(eqGainDb(high, 20000)).toBeCloseTo(-9, 0);
    expect(eqGainDb(high, 8000)).toBeCloseTo(-4.5, 1);
    expect(eqGainDb(high, 200)).toBeCloseTo(0, 1);
  });

  it('shows the second middle band, where a voice is boxy', () => {
    const body = eq({ bodyDb: -6, bodyHz: 300 });
    expect(eqGainDb(body, 300)).toBeCloseTo(-6, 3);
    expect(eqGainDb(body, 5000)).toBeCloseTo(0, 0);
  });

  it('is strongest in the middle where the middle has been put', () => {
    const mid = eq({ midDb: 9, midHz: 2000 });
    expect(eqGainDb(mid, 2000)).toBeCloseTo(9, 3);
    expect(eqGainDb(mid, 500)).toBeLessThan(2);
    expect(eqGainDb(mid, 500)).toBeCloseTo(eqGainDb(mid, 8000), 0);
  });

  it('cuts the lows away at 12 dB for each octave below the low cut', () => {
    const cut = eq({ lowCutHz: 200 });
    expect(eqGainDb(cut, 200)).toBeCloseTo(-3, 1);
    expect(eqGainDb(cut, 50) - eqGainDb(cut, 25)).toBeCloseTo(12, 0);
    expect(eqGainDb(cut, 4000)).toBeCloseTo(0, 1);
  });
});

describe('the picture of it', () => {
  const points = (path: string) =>
    path
      .slice(1)
      .split('L')
      .map((point) => point.split(' ').map(Number) as [number, number]);

  it('goes from the left edge to the right, level in the middle when nothing is changed', () => {
    const line = points(curvePath(eq({}), 300, 100));
    expect(line[0]).toEqual([0, 50]);
    expect(line.at(-1)).toEqual([300, 50]);
    expect(line.every(([, y]) => y === 50)).toBe(true);
  });

  it('stays inside its frame however far the knobs are turned', () => {
    const line = points(
      curvePath(eq({ lowCutHz: 500, lowDb: -15, midDb: 15, midHz: 8000, highDb: 15 }), 300, 100),
    );
    expect(line.every(([, y]) => y >= 0 && y <= 100)).toBe(true);
  });
});
