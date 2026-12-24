import { describe, expect, it } from 'vitest';
import { Playhead } from './playhead';

describe('where a voice is in its sound', () => {
  it('goes at its speed from where it began', () => {
    const head = new Playhead(10, 0.5, 1);
    expect(head.placeAt(10)).toBe(0.5);
    expect(head.placeAt(12)).toBeCloseTo(2.5);
    expect(new Playhead(10, 0, 2).placeAt(11)).toBeCloseTo(2);
  });

  it('stands still before it begins', () => {
    expect(new Playhead(10, 0.5, 1).placeAt(9)).toBe(0.5);
  });

  it('keeps its place through changes of speed, also ones that are still to come', () => {
    const head = new Playhead(0, 0, 1);
    head.setRate(2, 3);
    expect(head.placeAt(2)).toBeCloseTo(2);
    expect(head.placeAt(4)).toBeCloseTo(5);
    head.setRate(0.5, 5);
    expect(head.placeAt(4)).toBeCloseTo(5);
    expect(head.placeAt(7)).toBeCloseTo(8);
    // An earlier change takes the place of the ones after it.
    head.setRate(1, 4);
    expect(head.placeAt(7)).toBeCloseTo(8);
    expect(head.placeAt(8)).toBeCloseTo(9);
  });

  it('that has not begun yet begins at the new speed', () => {
    const head = new Playhead(10, 0, 1);
    head.setRate(2, 5);
    expect(head.placeAt(11)).toBeCloseTo(2);
  });
});
