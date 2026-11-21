import { describe, expect, it } from 'vitest';
import { whiteKeysIn } from './layout';
import { findLesson, LESSONS, lessonSpan } from './lessons';
import {
  clampShift,
  freeWindow,
  keyboardWindow,
  lessonFitsOctaves,
  octavesThatFit,
  typingBase,
} from './window';

const C3 = 48;
const C4 = 60;
const C5 = 72;
const C6 = 84;

describe('octavesThatFit', () => {
  it('shows as many octaves as the mode allows where the keys stay wide enough', () => {
    expect(octavesThatFit(340, 3)).toBe(1);
    expect(octavesThatFit(700, 3)).toBe(2);
    expect(octavesThatFit(1100, 3)).toBe(3);
    expect(octavesThatFit(1100, 2)).toBe(2);
    expect(octavesThatFit(1100, 1)).toBe(1);
  });

  it('always shows one octave, however narrow', () => {
    expect(octavesThatFit(120, 2)).toBe(1);
    expect(octavesThatFit(0, 3)).toBe(1);
  });
});

describe('freeWindow', () => {
  it('starts one octave on middle C and puts middle C in the middle of more', () => {
    expect(freeWindow(1, 0)).toEqual({ low: C4, high: C5 });
    expect(freeWindow(2, 0)).toEqual({ low: C3, high: C5 });
    expect(freeWindow(3, 0)).toEqual({ low: C3, high: C6 });
  });

  it('moves by octaves, and no further than the limit', () => {
    expect(freeWindow(1, 1)).toEqual({ low: C5, high: C6 });
    expect(freeWindow(2, -1)).toEqual({ low: 36, high: C4 });
    expect(freeWindow(1, 9)).toEqual(freeWindow(1, 2));
    expect(clampShift(-9)).toBe(-2);
    expect(clampShift(Number.NaN)).toBe(0);
  });

  it('stays on the piano at every setting', () => {
    for (const octaves of [1, 2, 3]) {
      for (const shift of [-2, -1, 0, 1, 2]) {
        const range = freeWindow(octaves, shift);
        expect(range.low).toBeGreaterThanOrEqual(21);
        expect(range.high).toBeLessThanOrEqual(108);
        expect(whiteKeysIn(range)).toBe(octaves * 7 + 1);
      }
    }
  });
});

describe('keyboardWindow', () => {
  it('is the free keyboard when there is no lesson', () => {
    expect(keyboardWindow(2, 1, null)).toEqual(freeWindow(2, 1));
  });

  it('holds every key of every lesson that fits, wherever the keyboard had been moved to', () => {
    for (const octaves of [1, 2, 3]) {
      for (const shift of [-2, 0, 2]) {
        for (const lesson of LESSONS) {
          if (!lessonFitsOctaves(lesson, octaves)) continue;
          const range = keyboardWindow(octaves, shift, lesson);
          const { low, high } = lessonSpan(lesson);
          expect(range.low, lesson.id).toBeLessThanOrEqual(low);
          expect(range.high, lesson.id).toBeGreaterThanOrEqual(high);
          expect(whiteKeysIn(range)).toBe(octaves * 7 + 1);
        }
      }
    }
  });

  it('does not move for a lesson already on the keys', () => {
    expect(keyboardWindow(1, 0, findLesson('twinkle-twinkle'))).toEqual(freeWindow(1, 0));
  });

  it('goes to the left hand on a one-octave keyboard', () => {
    expect(keyboardWindow(1, 0, findLesson('left-hand'))).toEqual({ low: C3, high: C4 });
  });

  it('falls back to the free keyboard for a lesson too wide for it', () => {
    const wide = findLesson('fur-elise')!;
    expect(lessonFitsOctaves(wide, 1)).toBe(false);
    expect(keyboardWindow(1, 0, wide)).toEqual(freeWindow(1, 0));
  });
});

describe('typingBase', () => {
  it('is middle C when middle C and the octave above are on screen', () => {
    expect(typingBase({ low: C4, high: C5 })).toBe(C4);
    expect(typingBase({ low: C3, high: C6 })).toBe(C4);
  });

  it('is the first C on screen otherwise', () => {
    expect(typingBase({ low: C5, high: C6 })).toBe(C5);
    expect(typingBase({ low: C3, high: C4 })).toBe(C3);
    // From G up to G: the C in the middle.
    expect(typingBase({ low: 55, high: 67 })).toBe(C4);
  });
});
