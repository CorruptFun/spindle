/**
 * The Piano room on a computer keyboard: which key does what. Pure, so it can
 * be tested without a page; the room's one key listener asks it and then acts.
 *
 * The letter keys are laid out like a piano, the way music programs do it: the
 * home row is the white keys and the row above holds the black keys, each
 * sitting between its two white neighbours.
 */
import type { KeyPress } from '@/ui/studio/keys';

/** The home row, as white keys going up from a C: C D E F G A B C D E. */
const WHITE_ROW: readonly string[] = ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'];
/** How far above that C each of them is, in piano keys. */
const WHITE_STEPS: readonly number[] = [0, 2, 4, 5, 7, 9, 11, 12, 14, 16];
/** The row above: C# D# (gap) F# G# A# (gap) C# D#. */
const BLACK_ROW: readonly string[] = ['w', 'e', 't', 'y', 'u', 'o', 'p'];
const BLACK_STEPS: readonly number[] = [1, 3, 6, 8, 10, 13, 15];

/** What a key press asks for. */
export type PianoKey =
  | { readonly kind: 'note'; readonly steps: number }
  | { readonly kind: 'listen' }
  | { readonly kind: 'octave'; readonly by: -1 | 1 };

/** What the skill mode has on screen. A key for something that is not there does nothing. */
export interface PianoKeyFeatures {
  /** There is a lesson to hear. */
  readonly listen: boolean;
  readonly octaveShift: boolean;
}

/**
 * One name for a key: the lower-case letter or sign it types, or "space". A
 * key that types neither (another alphabet) goes by where it sits instead.
 */
function keyName(press: KeyPress): string | null {
  const { key, code } = press;
  if (key === ' ' || key === 'Spacebar' || code === 'Space') return 'space';
  if (/^[a-z;]$/i.test(key)) return key.toLowerCase();
  if (code === 'Semicolon') return ';';
  const placed = /^Key([A-Z])$/.exec(code);
  return placed ? placed[1]!.toLowerCase() : null;
}

/**
 * What a key press means in the Piano room, or null when it is not one of
 * ours. The two letter rows play notes, Space has the app play the lesson (or
 * stop), and Z and X move the keyboard down and up an octave. With Alt, Ctrl
 * or Cmd held nothing is ours: those belong to the browser.
 */
export function pianoKey(press: KeyPress, features: PianoKeyFeatures): PianoKey | null {
  if (press.ctrlKey || press.metaKey || press.altKey) return null;
  const name = keyName(press);
  if (name === null) return null;

  if (name === 'space') return features.listen ? { kind: 'listen' } : null;
  if (name === 'z') return features.octaveShift ? { kind: 'octave', by: -1 } : null;
  if (name === 'x') return features.octaveShift ? { kind: 'octave', by: 1 } : null;

  const white = WHITE_ROW.indexOf(name);
  if (white >= 0) return { kind: 'note', steps: WHITE_STEPS[white]! };
  const black = BLACK_ROW.indexOf(name);
  if (black >= 0) return { kind: 'note', steps: BLACK_STEPS[black]! };
  return null;
}

/**
 * The letter that plays each piano key, for printing on the keys: from `base`
 * (a C) upwards, only for keys from `low` to `high`.
 */
export function keyCapsFrom(base: number, low: number, high: number): Map<number, string> {
  const caps = new Map<number, string>();
  const add = (row: readonly string[], steps: readonly number[]) => {
    row.forEach((letter, index) => {
      const midi = base + steps[index]!;
      if (midi >= low && midi <= high) caps.set(midi, letter.toUpperCase());
    });
  };
  add(WHITE_ROW, WHITE_STEPS);
  add(BLACK_ROW, BLACK_STEPS);
  return caps;
}
