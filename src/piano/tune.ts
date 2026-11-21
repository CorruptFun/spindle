/**
 * Tunes are written down as text, the way a musician would say them out loud:
 *
 *   C4 C4 G4 G4 | A4 A4 G4:2
 *
 * A note is a letter, an optional # or b, and its octave (C4 is middle C). It
 * lasts one beat unless a length follows a colon: `:2`, `:.5`, `:2/3`. Notes
 * joined by + go down together (a chord). A note that starts with < belongs
 * to the left hand. An underscore is a rest. Bar lines are only there for the
 * reader.
 */
import { parseNote } from './notes';
import type { LessonNote, LessonStep } from './types';

function parseBeats(text: string | undefined): number {
  if (text === undefined) return 1;
  const fraction = /^(\d+)\/(\d+)$/.exec(text);
  const beats = fraction ? Number(fraction[1]) / Number(fraction[2]) : Number(text);
  if (!(beats > 0) || !Number.isFinite(beats)) throw new Error(`"${text}" is not a length`);
  return beats;
}

function parseKey(text: string): LessonNote {
  const left = text.startsWith('<');
  const midi = parseNote(left ? text.slice(1) : text);
  if (midi === null) throw new Error(`"${text}" is not a note`);
  return { midi, hand: left ? 'left' : 'right' };
}

/** Text to steps. Throws on anything it cannot read, so a slip in a tune fails its test. */
export function parseTune(text: string): LessonStep[] {
  const steps: LessonStep[] = [];
  for (const token of text.split(/\s+/)) {
    if (token === '' || token === '|') continue;
    const [keys, length, ...rest] = token.split(':');
    if (rest.length > 0 || keys === undefined || keys === '') {
      throw new Error(`"${token}" is not a note`);
    }
    const beats = parseBeats(length);
    if (keys === '_') {
      steps.push({ notes: [], beats });
      continue;
    }
    const notes = keys.split('+').map(parseKey);
    // The same key twice in one chord is one key.
    const unique = notes.filter(
      (note, index) => notes.findIndex((other) => other.midi === note.midi) === index,
    );
    steps.push({ notes: unique, beats });
  }
  return steps;
}
