import { describe, expect, it } from 'vitest';
import {
  BLACK_HEIGHT,
  keyAtPoint,
  layoutKeys,
  octaveRange,
  rangeOfWhites,
  whiteAt,
  whiteIndex,
  whiteKeysIn,
  whitesInOctaves,
  whitesSpanned,
  windowFor,
} from './layout';
import { isBlackKey } from './notes';

const C3 = 48;
const G3 = 55;
const C4 = 60;
const C5 = 72;

describe('white keys in a row', () => {
  it('counts white keys and finds them again', () => {
    expect(whiteIndex(C5) - whiteIndex(C4)).toBe(7);
    for (let midi = 21; midi <= 108; midi += 1) {
      if (!isBlackKey(midi)) expect(whiteAt(whiteIndex(midi))).toBe(midi);
    }
  });

  it('counts a black key as the white key to its left', () => {
    expect(whiteIndex(61)).toBe(whiteIndex(60));
    expect(whiteIndex(70)).toBe(whiteIndex(69));
  });
});

describe('ranges', () => {
  it('makes whole octaves from C to C', () => {
    expect(octaveRange(C4, 1)).toEqual({ low: C4, high: C5 });
    expect(octaveRange(C3, 2)).toEqual({ low: C3, high: C5 });
    expect(whiteKeysIn(octaveRange(C4, 1))).toBe(8);
    expect(whiteKeysIn(octaveRange(C3, 2))).toBe(15);
    expect(whitesInOctaves(3)).toBe(22);
  });

  it('starts on the C under a note that is not one', () => {
    expect(octaveRange(64, 1)).toEqual({ low: C4, high: C5 });
  });

  it('stays on the piano', () => {
    const top = rangeOfWhites(120, 8);
    expect(top.high).toBe(108);
    expect(whiteKeysIn(top)).toBe(8);
    const bottom = rangeOfWhites(0, 8);
    expect(bottom.low).toBe(21);
    expect(whiteKeysIn(bottom)).toBe(8);
  });

  it('counts the white keys a stretch of notes needs', () => {
    expect(whitesSpanned(C4, C5)).toBe(8);
    expect(whitesSpanned(C4, C4)).toBe(1);
    // C sharp to A sharp: the white keys from C up to B.
    expect(whitesSpanned(61, 70)).toBe(7);
  });
});

describe('layoutKeys', () => {
  const places = layoutKeys(octaveRange(C4, 1));

  it('lays an octave out as eight white keys and five black ones', () => {
    expect(places).toHaveLength(13);
    expect(places.filter((place) => !place.black)).toHaveLength(8);
    expect(places.map((place) => place.midi)).toEqual([...Array(13).keys()].map((i) => C4 + i));
  });

  it('fills the width exactly with white keys', () => {
    const whites = places.filter((place) => !place.black);
    expect(whites[0]!.left).toBe(0);
    whites.forEach((place, index) => {
      expect(place.left).toBeCloseTo(index / 8, 12);
      expect(place.width).toBeCloseTo(1 / 8, 12);
    });
  });

  it('centres a black key on the line between its neighbours', () => {
    const cSharp = places.find((place) => place.midi === 61)!;
    expect(cSharp.left + cSharp.width / 2).toBeCloseTo(1 / 8, 12);
    expect(cSharp.width).toBeLessThan(1 / 8);
  });

  it('leaves out a black key that would hang off either end', () => {
    // From G up to G: no black key below the first G or above the last.
    const fromG = layoutKeys(rangeOfWhites(G3, 8));
    expect(fromG[0]!.midi).toBe(G3);
    expect(fromG[fromG.length - 1]!.midi).toBe(67);
    for (const place of fromG) {
      expect(place.left).toBeGreaterThanOrEqual(-1e-9);
      expect(place.left + place.width).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
});

describe('keyAtPoint', () => {
  const places = layoutKeys(octaveRange(C4, 1));

  it('finds the white key under a finger low on the keyboard', () => {
    expect(keyAtPoint(places, 0.01, 0.9)).toBe(60);
    expect(keyAtPoint(places, 0.99, 0.9)).toBe(72);
    expect(keyAtPoint(places, 1, 0.9)).toBe(72);
  });

  it('gives the black key where it lies on top', () => {
    expect(keyAtPoint(places, 1 / 8, 0.2)).toBe(61);
    // Below the black key's end, the same spot is the white key again.
    expect(keyAtPoint(places, 1 / 8 - 0.01, BLACK_HEIGHT + 0.05)).toBe(60);
    expect(keyAtPoint(places, 1 / 8 + 0.01, BLACK_HEIGHT + 0.05)).toBe(62);
  });

  it('is nothing outside the keyboard', () => {
    expect(keyAtPoint(places, -0.01, 0.5)).toBeNull();
    expect(keyAtPoint(places, 1.01, 0.5)).toBeNull();
    expect(keyAtPoint(places, 0.5, 1.2)).toBeNull();
    expect(keyAtPoint(places, Number.NaN, 0.5)).toBeNull();
  });
});

describe('windowFor', () => {
  const octave = octaveRange(C4, 1);

  it('leaves the keyboard alone when the notes are already on it', () => {
    expect(windowFor(C4, 67, octave)).toEqual(octave);
  });

  it('moves the least it can to reach notes that are off it', () => {
    // The left hand's five keys from the C below middle C.
    expect(windowFor(C3, G3, octave)).toEqual({ low: C3, high: C4 });
    // A scale from G to G: the window starts on that G.
    expect(windowFor(G3, 67, octave)).toEqual({ low: G3, high: 67 });
    // Notes above the window: it slides up only until the top one is on.
    expect(windowFor(64, 76, octaveRange(C3, 2))).toEqual({ low: 52, high: 76 });
  });

  it('says so when the notes cannot all fit', () => {
    expect(windowFor(C3, C5, octave)).toBeNull();
    expect(windowFor(G3, 69, octave)).toBeNull();
  });
});
