import { describe, expect, it } from 'vitest';
import {
  firstRange,
  movedRange,
  pieceAt,
  rangeBetween,
  resizedRange,
  spokenRange,
} from './lane-geometry';

const PART = { from: 4, to: 12 };

describe('a drag along a take', () => {
  it('chooses from line to line, whichever way it goes', () => {
    expect(rangeBetween(5.1, 7.8, 1, PART)).toEqual({ from: 5, to: 8 });
    expect(rangeBetween(7.8, 5.1, 1, PART)).toEqual({ from: 5, to: 8 });
  });

  it('chooses all between two lines when it stays there', () => {
    expect(rangeBetween(5.6, 5.9, 1, PART)).toEqual({ from: 5, to: 6 });
    expect(rangeBetween(5.1, 5.3, 1, PART)).toEqual({ from: 5, to: 6 });
    expect(rangeBetween(5, 7, 4, PART)).toEqual({ from: 4, to: 8 });
  });

  it('is as long as it was without a grid, and nothing when it went nowhere', () => {
    expect(rangeBetween(5.13, 5.31, 0, PART)).toEqual({ from: 5.13, to: 5.31 });
    expect(rangeBetween(5, 5, 0, PART)).toBeNull();
  });

  it('stays within the part, wherever that begins', () => {
    expect(rangeBetween(2, 20, 1, PART)).toEqual(PART);
    expect(rangeBetween(5, 6, 4, { from: 5.5, to: 7 })).toEqual({ from: 5.5, to: 7 });
    expect(rangeBetween(20, 22, 1, PART)).toBeNull();
  });
});

describe('a tap', () => {
  const pieces = [
    { from: 4, to: 6 },
    { from: 6, to: 12 },
  ];

  it('is for the stretch between two cuts', () => {
    expect(pieceAt(4, pieces)).toBe(pieces[0]);
    expect(pieceAt(6, pieces)).toBe(pieces[1]);
    expect(pieceAt(3.99, pieces)).toBe(pieces[0]);
    expect(pieceAt(12, pieces)).toBe(pieces[1]);
    expect(pieceAt(5, [])).toBeNull();
  });
});

describe('the arrow keys', () => {
  it('begin at the start of the part', () => {
    expect(firstRange(1, PART)).toEqual({ from: 4, to: 5 });
    expect(firstRange(16, PART)).toEqual(PART);
  });

  it('take the stretch along and stop at the ends', () => {
    expect(movedRange({ from: 4, to: 6 }, 1, 1, PART)).toEqual({ from: 5, to: 7 });
    expect(movedRange({ from: 4, to: 6 }, -1, 1, PART)).toEqual({ from: 4, to: 6 });
    expect(movedRange({ from: 9, to: 11 }, 4, 1, PART)).toEqual({ from: 10, to: 12 });
    // From a stretch that was drawn without the grid, back to its lines.
    expect(movedRange({ from: 5.13, to: 6.37 }, 1, 1, PART).from).toBe(6);
    expect(movedRange({ from: 5.13, to: 6.37 }, 0.02, 0, PART).from).toBeCloseTo(5.15);
    // After a choice was undone the part can be shorter than the stretch.
    expect(movedRange({ from: 0, to: 40 }, 1, 1, PART)).toEqual(PART);
  });

  it('make it longer and shorter, but never nothing', () => {
    expect(resizedRange({ from: 5, to: 6 }, 1, 1, PART)).toEqual({ from: 5, to: 7 });
    expect(resizedRange({ from: 5, to: 7 }, -1, 1, PART)).toEqual({ from: 5, to: 6 });
    expect(resizedRange({ from: 5, to: 6 }, -1, 1, PART)).toEqual({ from: 5, to: 6 });
    expect(resizedRange({ from: 11, to: 12 }, 1, 1, PART)).toEqual({ from: 11, to: 12 });
  });

  it('are read out', () => {
    expect(spokenRange({ from: 4, to: 6 })).toBe('bar 2 beat 1 to bar 2 beat 3');
  });
});
