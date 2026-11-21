/**
 * Where the keys are. A stretch of keyboard is laid out in fractions of its
 * own width and height, so the same numbers place the keys on screen, the
 * falling notes above them, and a finger on a key.
 */
import { cAtOrBelow, HIGHEST_KEY, isBlackKey, LOWEST_KEY, pitchClass } from './notes';

/** A stretch of keyboard from one white key up to another, both included. */
export interface KeyRange {
  readonly low: number;
  readonly high: number;
}

export interface KeyPlace {
  readonly midi: number;
  readonly black: boolean;
  /** Left edge and width, as fractions of the keyboard's width. */
  readonly left: number;
  readonly width: number;
}

/** A black key is this wide, as a share of a white one. */
const BLACK_WIDTH = 0.6;
/** A black key reaches this far down the keyboard, as a share of its height. */
export const BLACK_HEIGHT = 0.62;

/** For each place in the octave, the white key at or below it, counted from C. */
const WHITE_AT_OR_BELOW: readonly number[] = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
/** The reverse: the seven white keys of an octave, as semitones above C. */
const WHITE_SEMITONES: readonly number[] = [0, 2, 4, 5, 7, 9, 11];

/**
 * A white key's place in the row of all white keys. A black key counts as the
 * white key to its left.
 */
export function whiteIndex(midi: number): number {
  return Math.floor(midi / 12) * 7 + WHITE_AT_OR_BELOW[pitchClass(midi)]!;
}

/** The white key at a place in the row of all white keys. */
export function whiteAt(index: number): number {
  const octave = Math.floor(index / 7);
  return octave * 12 + WHITE_SEMITONES[index - octave * 7]!;
}

/** The first and last white keys of a full-size piano, as places in the row. */
const FIRST_WHITE = whiteIndex(LOWEST_KEY);
const LAST_WHITE = whiteIndex(HIGHEST_KEY);

/** How many white keys a keyboard of whole octaves has, counting the C at each end. */
export function whitesInOctaves(octaves: number): number {
  return Math.max(1, Math.round(octaves)) * 7 + 1;
}

/** `whites` white keys starting at the white key at or below `low`, kept on the piano. */
export function rangeOfWhites(low: number, whites: number): KeyRange {
  const count = Math.min(Math.max(1, Math.round(whites)), LAST_WHITE - FIRST_WHITE + 1);
  const from = Math.min(Math.max(whiteIndex(low), FIRST_WHITE), LAST_WHITE - count + 1);
  return { low: whiteAt(from), high: whiteAt(from + count - 1) };
}

/** A keyboard of whole octaves, from the C at or below `lowC` up to a C. */
export function octaveRange(lowC: number, octaves: number): KeyRange {
  return rangeOfWhites(cAtOrBelow(lowC), whitesInOctaves(octaves));
}

export function whiteKeysIn(range: KeyRange): number {
  return whiteIndex(range.high) - whiteIndex(range.low) + 1;
}

/** How many white keys it takes to hold every key from `low` to `high`. */
export function whitesSpanned(low: number, high: number): number {
  const top = isBlackKey(high) ? whiteIndex(high) + 1 : whiteIndex(high);
  return top - whiteIndex(low) + 1;
}

/** Every key of the range, lowest first, with its place. */
export function layoutKeys(range: KeyRange): KeyPlace[] {
  const whites = whiteKeysIn(range);
  if (whites <= 0) return [];
  const white = 1 / whites;
  const places: KeyPlace[] = [];
  let index = 0;
  for (let midi = range.low; midi <= range.high; midi += 1) {
    if (isBlackKey(midi)) {
      // A black key sits on the line between the white keys either side of it.
      places.push({
        midi,
        black: true,
        left: index * white - (white * BLACK_WIDTH) / 2,
        width: white * BLACK_WIDTH,
      });
    } else {
      places.push({ midi, black: false, left: index * white, width: white });
      index += 1;
    }
  }
  return places;
}

/**
 * The key under a point. `x` and `y` are fractions of the keyboard's width and
 * height, from its top left corner. The black keys lie on top, so they win
 * where they are. null outside the keyboard.
 */
export function keyAtPoint(places: readonly KeyPlace[], x: number, y: number): number | null {
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
  if (y <= BLACK_HEIGHT) {
    for (const place of places) {
      if (place.black && x >= place.left && x < place.left + place.width) return place.midi;
    }
  }
  let last: number | null = null;
  for (const place of places) {
    if (place.black) continue;
    if (x >= place.left && x < place.left + place.width) return place.midi;
    last = place.midi;
  }
  // The right-hand edge itself belongs to the last key.
  return x === 1 ? last : null;
}

/**
 * The stretch of keyboard to show for a tune: as many white keys as `current`
 * has, moved the least it can be to hold every key from `needLow` to
 * `needHigh`. null when they do not all fit in a keyboard that size.
 */
export function windowFor(needLow: number, needHigh: number, current: KeyRange): KeyRange | null {
  const whites = whiteKeysIn(current);
  if (whitesSpanned(needLow, needHigh) > whites) return null;
  // Every white key the window could start on and still hold all the notes.
  const latest = whiteIndex(needLow);
  const earliest = latest + whitesSpanned(needLow, needHigh) - whites;
  const start = Math.min(Math.max(whiteIndex(current.low), earliest), latest);
  return rangeOfWhites(whiteAt(start), whites);
}
