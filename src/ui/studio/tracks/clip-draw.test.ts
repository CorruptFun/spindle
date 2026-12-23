import { describe, expect, it } from 'vitest';
import { fadeGain, loudestBetween } from './clip-draw';

describe('clip pictures', () => {
  it('follow the fades', () => {
    const shape = { offsetSec: 0, lengthSec: 10, fadeInSec: 2, fadeOutSec: 4 };
    expect(fadeGain(0, shape)).toBe(0);
    expect(fadeGain(1, shape)).toBe(0.5);
    expect(fadeGain(5, shape)).toBe(1);
    expect(fadeGain(8, shape)).toBe(0.5);
    expect(fadeGain(11, shape)).toBe(0);
    expect(fadeGain(0, { ...shape, fadeInSec: 0 })).toBe(1);
  });

  it('keep the loudest moment of the stretch behind each line', () => {
    const peaks = { peaks: new Float32Array([0.1, 0.9, 0.2, 0.4]), perSecond: 2, durationSec: 2 };
    expect(loudestBetween(peaks, 0, 1)).toBeCloseTo(0.9);
    expect(loudestBetween(peaks, 1, 1.1)).toBeCloseTo(0.2);
    expect(loudestBetween(peaks, 5, 6)).toBe(0);
  });
});
