/**
 * Notes as the piano has them: a number per key (60 is middle C, one more per
 * key to the right), and the names people call them by.
 */

export const MIDDLE_C = 60;
/** The lowest and highest keys of a full-size piano. */
export const LOWEST_KEY = 21;
export const HIGHEST_KEY = 108;

const LETTERS: readonly string[] = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
];

const SEMITONE_OF: Readonly<Record<string, number>> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

/** Where a note sits in its octave: 0 for C up to 11 for B. */
export function pitchClass(midi: number): number {
  return ((midi % 12) + 12) % 12;
}

export function isBlackKey(midi: number): boolean {
  return LETTERS[pitchClass(midi)]!.length > 1;
}

/** The note's letter, with a sharp sign for a black key: "C", "F#". */
export function letterOf(midi: number): string {
  return LETTERS[pitchClass(midi)]!;
}

/** Which octave the note is in. Middle C starts octave 4. */
export function octaveOf(midi: number): number {
  return Math.floor(midi / 12) - 1;
}

/** "C4", "F#3". */
export function noteName(midi: number): string {
  return `${letterOf(midi)}${octaveOf(midi)}`;
}

/** The name read out loud: "C 4", "F sharp 3". */
export function spokenName(midi: number): string {
  return `${letterOf(midi).replace('#', ' sharp')} ${octaveOf(midi)}`;
}

/**
 * A written note to its number: a letter, an optional sharp (#) or flat (b),
 * and an octave. "C4" is 60, "F#3" is 54, "Bb4" is 70. null for anything else.
 */
export function parseNote(text: string): number | null {
  const match = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(text);
  if (!match) return null;
  const semitone = SEMITONE_OF[match[1]!.toUpperCase()];
  if (semitone === undefined) return null;
  const shift = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0;
  return (Number(match[3]) + 1) * 12 + semitone + shift;
}

/** The C at or below a note. */
export function cAtOrBelow(midi: number): number {
  return midi - pitchClass(midi);
}
