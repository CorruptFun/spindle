import { describe, expect, it } from 'vitest';
import { COMPRESSOR_RANGE, EQ_MID_HZ } from '@/engine/fx/types';
import { MAX_TUNING_MS } from '@/studio/tracks/types';
import {
  delayName,
  delayTimes,
  ratios,
  sayDb,
  sayHz,
  sayMs,
  sayPan,
  sayPercent,
  sayRatio,
  slowing,
  startingAtOff,
} from './tapers';

describe('a slider in ratios', () => {
  const mid = ratios(EQ_MID_HZ);

  it('reaches both ends and puts the geometric middle in the middle', () => {
    expect(mid.valueAt(0)).toBe(200);
    expect(mid.valueAt(1)).toBe(8000);
    expect(mid.valueAt(0.5)).toBeCloseTo(Math.sqrt(200 * 8000), -1);
  });

  it('moves on at every step, so that an arrow key never sticks', () => {
    for (const range of [EQ_MID_HZ, COMPRESSOR_RANGE.attackMs, COMPRESSOR_RANGE.ratio]) {
      const taper = ratios(range);
      for (let step = 0; step < 100; step += 1) {
        const value = taper.valueAt(step / 100);
        expect(taper.valueAt((step + 1) / 100)).toBeGreaterThan(value);
        expect(Math.round(taper.travelOf(value) * 100)).toBe(step);
      }
    }
  });

  it('has off at the very start where there is an off', () => {
    const cut = startingAtOff(ratios({ min: 20, max: 500 }));
    expect(cut.valueAt(0)).toBe(0);
    expect(cut.travelOf(0)).toBe(0);
    expect(cut.valueAt(0.01)).toBe(20);
    expect(cut.valueAt(1)).toBe(500);
    for (let step = 1; step <= 100; step += 1) {
      expect(Math.round(cut.travelOf(cut.valueAt(step / 100)) * 100)).toBe(step);
    }
  });
});

describe('how quickly a voice is pulled into tune', () => {
  it('has the robot at one end and finer steps near it', () => {
    const speed = slowing(MAX_TUNING_MS);
    expect(speed.valueAt(0)).toBe(0);
    expect(speed.valueAt(1)).toBe(MAX_TUNING_MS);
    expect(speed.travelOf(80)).toBeGreaterThan(0.3);
    expect(speed.valueAt(speed.travelOf(80))).toBe(80);
  });
});

describe('saying a value', () => {
  it('in the units people use', () => {
    expect([sayDb(3), sayDb(-2.5), sayDb(0)]).toEqual(['+3 dB', '−2.5 dB', '0 dB']);
    expect([sayHz(0), sayHz(82.4), sayHz(1040), sayHz(8000)]).toEqual([
      'Off',
      '82 Hz',
      '1 kHz',
      '8 kHz',
    ]);
    expect([sayMs(0.1), sayMs(8), sayMs(120.4)]).toEqual(['0.1 ms', '8 ms', '120 ms']);
    expect([sayRatio(1), sayRatio(2.5), sayRatio(12.3)]).toEqual(['1 : 1', '2.5 : 1', '12 : 1']);
    expect(sayPercent(0.354)).toBe('35%');
    expect([sayPan(0), sayPan(-0.4), sayPan(1)]).toEqual(['Centre', '40% left', '100% right']);
  });
});

describe('the time between echoes', () => {
  it('is named as notes are', () => {
    expect([0.5, 0.75, 1, 1.5, 2].map(delayName)).toEqual([
      '1/8',
      '1/8 dotted',
      '1/4',
      '1/4 dotted',
      '1/2',
    ]);
  });

  it('is offered as it is even when it is none of the usual ones', () => {
    expect(delayTimes(0.75).map(({ name }) => name)).not.toContain('0.9 beats');
    const odd = delayTimes(0.9);
    expect(odd.find(({ value }) => value === '0.9')?.name).toBe('0.9 beats');
    const beats = odd.map(({ value }) => Number(value));
    expect(beats).toEqual([...beats].sort((a, b) => a - b));
  });
});
