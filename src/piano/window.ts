/**
 * Which stretch of the piano is on screen. A screen shows one, two or three
 * octaves depending on how wide it is; minus and plus move that window an
 * octave at a time; and a lesson pulls it, as little as it can, to where the
 * lesson's keys are.
 */
import { octaveRange, whitesInOctaves, windowFor, type KeyRange } from './layout';
import { lessonFits, lessonSpan } from './lessons';
import { cAtOrBelow, MIDDLE_C } from './notes';
import type { Lesson } from './types';

/** How far the keyboard can be moved from where it starts, in octaves, either way. */
export const SHIFT_LIMIT = 2;

/** A white key narrower than this is too small for a finger: fewer octaves are shown instead. */
const NARROWEST_WHITE_PX = 36;

/** How many octaves fit a keyboard this wide, up to the most the skill mode shows. */
export function octavesThatFit(widthPx: number, most: number): number {
  let octaves = Math.max(1, Math.round(most));
  while (octaves > 1 && widthPx / whitesInOctaves(octaves) < NARROWEST_WHITE_PX) octaves -= 1;
  return octaves;
}

/** Where the keyboard starts before anyone moves it: middle C sits at the left of one octave, in the middle of more. */
function homeLowC(octaves: number): number {
  return octaves <= 1 ? MIDDLE_C : MIDDLE_C - 12;
}

export function clampShift(shift: number): number {
  if (!Number.isFinite(shift)) return 0;
  return Math.min(Math.max(Math.round(shift), -SHIFT_LIMIT), SHIFT_LIMIT);
}

/** The keyboard for playing freely: whole octaves from a C, moved by `shift` octaves. */
export function freeWindow(octaves: number, shift: number): KeyRange {
  return octaveRange(homeLowC(octaves) + 12 * clampShift(shift), octaves);
}

/** Whether a lesson can be shown on a keyboard of this many octaves without it moving mid-tune. */
export function lessonFitsOctaves(lesson: Lesson, octaves: number): boolean {
  return lessonFits(lesson, whitesInOctaves(octaves));
}

/**
 * The keyboard to show: the free one, or, with a lesson, the nearest window
 * of the same size that holds all the lesson's keys.
 */
export function keyboardWindow(octaves: number, shift: number, lesson: Lesson | null): KeyRange {
  const free = freeWindow(octaves, shift);
  if (!lesson) return free;
  const { low, high } = lessonSpan(lesson);
  return windowFor(low, high, free) ?? free;
}

/**
 * The C that the computer keyboard's home row starts on: middle C when it is
 * on screen with an octave above it, otherwise the first C that is.
 */
export function typingBase(range: KeyRange): number {
  if (range.low <= MIDDLE_C && range.high >= MIDDLE_C + 12) return MIDDLE_C;
  const below = cAtOrBelow(range.low);
  return below === range.low ? below : below + 12;
}
