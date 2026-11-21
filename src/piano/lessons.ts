/**
 * What there is to learn, easiest first. Every tune here is old enough to
 * belong to everybody (nursery rhymes, folk songs, Beethoven), written out by
 * hand in the notation tune.ts reads. Nothing is downloaded or licensed.
 */
import { whiteIndex, whitesSpanned } from './layout';
import { isBlackKey } from './notes';
import { parseTune } from './tune';
import type { HandPosition, Lesson, LessonNote, LessonStage } from './types';

const G3 = 55;
const C4 = 60;

/** The right hand with its thumb on middle C, and the left with its thumb on the G below. */
const RIGHT_ON_C: HandPosition = { hand: 'right', thumb: C4 };
const LEFT_ON_C: HandPosition = { hand: 'left', thumb: G3 };

type LessonSpec = Omit<Lesson, 'steps' | 'positions' | 'forPlay'> & {
  tune: string;
  positions?: readonly HandPosition[];
  forPlay?: boolean;
};

function lesson({ tune, positions = [], forPlay = false, ...rest }: LessonSpec): Lesson {
  return { ...rest, steps: parseTune(tune), positions, forPlay };
}

export const LESSONS: readonly Lesson[] = [
  // ------------------------------------------------------------ first steps
  lesson({
    id: 'find-c',
    name: 'Find C',
    stage: 'steps',
    glyph: 'keys',
    bpm: 80,
    tune: 'C4:2 C5:2 | C4:2 C5:2 | C4 C5 C4 C5 | C4:4',
  }),
  lesson({
    id: 'c-d-e',
    name: 'C D E',
    stage: 'steps',
    glyph: 'keys',
    bpm: 84,
    positions: [RIGHT_ON_C],
    tune: 'C4 D4 E4:2 | E4 D4 C4:2 | C4 D4 E4 D4 | C4:4',
  }),
  lesson({
    id: 'f-g-a-b',
    name: 'F G A B',
    stage: 'steps',
    glyph: 'keys',
    bpm: 84,
    tune: 'F4 G4 A4 B4 | B4 A4 G4 F4 | F4 A4 G4 B4 | C5:4',
  }),
  lesson({
    id: 'five-fingers',
    name: 'Five fingers',
    stage: 'steps',
    glyph: 'hands',
    bpm: 88,
    positions: [RIGHT_ON_C],
    tune: 'C4 D4 E4 F4 | G4:4 | G4 F4 E4 D4 | C4:4 | C4 E4 D4 F4 | E4 G4 F4 D4 | C4:4',
  }),
  lesson({
    id: 'left-hand',
    name: 'Left hand',
    stage: 'steps',
    glyph: 'hands',
    bpm: 84,
    positions: [LEFT_ON_C],
    tune: '<C3 <D3 <E3 <F3 | <G3:4 | <G3 <F3 <E3 <D3 | <C3:4',
  }),
  lesson({
    id: 'both-hands',
    name: 'Both hands',
    stage: 'steps',
    glyph: 'hands',
    bpm: 72,
    positions: [LEFT_ON_C, RIGHT_ON_C],
    tune: '<C3+C4 <D3+D4 <E3+E4 <F3+F4 | <G3+G4:4 | <G3+G4 <F3+F4 <E3+E4 <D3+D4 | <C3+C4:4',
  }),
  lesson({
    id: 'black-keys',
    name: 'Black keys',
    stage: 'steps',
    glyph: 'keys',
    bpm: 84,
    tune: 'C#4 D#4 C#4 D#4 | F#4 G#4 A#4:2 | A#4 G#4 F#4:2 | D#4 C#4 D#4:2',
  }),

  // ------------------------------------------------------------------ songs
  lesson({
    id: 'hot-cross-buns',
    name: 'Hot Cross Buns',
    stage: 'songs',
    glyph: 'bun',
    bpm: 100,
    positions: [RIGHT_ON_C],
    forPlay: true,
    tune: 'E4 D4 C4:2 | E4 D4 C4:2 | C4:.5 C4:.5 C4:.5 C4:.5 D4:.5 D4:.5 D4:.5 D4:.5 | E4 D4 C4:2',
  }),
  lesson({
    id: 'mary-had-a-little-lamb',
    name: 'Mary Had a Little Lamb',
    stage: 'songs',
    glyph: 'lamb',
    bpm: 108,
    positions: [RIGHT_ON_C],
    forPlay: true,
    tune: `E4 D4 C4 D4 | E4 E4 E4:2 | D4 D4 D4:2 | E4 G4 G4:2 |
           E4 D4 C4 D4 | E4 E4 E4 E4 | D4 D4 E4 D4 | C4:4`,
  }),
  lesson({
    id: 'twinkle-twinkle',
    name: 'Twinkle Twinkle',
    stage: 'songs',
    glyph: 'star',
    bpm: 100,
    forPlay: true,
    tune: `C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2 |
           G4 G4 F4 F4 | E4 E4 D4:2 | G4 G4 F4 F4 | E4 E4 D4:2 |
           C4 C4 G4 G4 | A4 A4 G4:2 | F4 F4 E4 E4 | D4 D4 C4:2`,
  }),
  lesson({
    id: 'old-macdonald',
    name: 'Old MacDonald',
    stage: 'songs',
    glyph: 'barn',
    bpm: 112,
    forPlay: true,
    tune: `F4 F4 F4 C4 | D4 D4 C4:2 | A4 A4 G4 G4 | F4:4 |
           F4 F4 F4 C4 | D4 D4 C4:2 | A4 A4 G4 G4 | F4:4`,
  }),
  lesson({
    id: 'jingle-bells',
    name: 'Jingle Bells',
    stage: 'songs',
    glyph: 'tree',
    bpm: 120,
    positions: [RIGHT_ON_C],
    forPlay: true,
    tune: `E4 E4 E4:2 | E4 E4 E4:2 | E4 G4 C4:1.5 D4:.5 | E4:4 |
           F4 F4 F4:1.5 F4:.5 | F4 E4 E4 E4:.5 E4:.5 | E4 D4 D4 E4 | D4:2 G4:2`,
  }),
  lesson({
    id: 'row-your-boat',
    name: 'Row Your Boat',
    stage: 'songs',
    glyph: 'boat',
    bpm: 84,
    forPlay: true,
    tune: `C4 C4 C4:2/3 D4:1/3 E4 | E4:2/3 D4:1/3 E4:2/3 F4:1/3 G4:2 |
           C5:1/3 C5:1/3 C5:1/3 G4:1/3 G4:1/3 G4:1/3 E4:1/3 E4:1/3 E4:1/3 C4:1/3 C4:1/3 C4:1/3 |
           G4:2/3 F4:1/3 E4:2/3 D4:1/3 C4:2`,
  }),
  lesson({
    id: 'london-bridge',
    name: 'London Bridge',
    stage: 'songs',
    glyph: 'bridge',
    bpm: 112,
    forPlay: true,
    tune: `G4:1.5 A4:.5 G4 F4 | E4 F4 G4:2 | D4 E4 F4:2 | E4 F4 G4:2 |
           G4:1.5 A4:.5 G4 F4 | E4 F4 G4:2 | D4:2 G4:2 | E4 C4:3`,
  }),
  lesson({
    id: 'happy-birthday',
    name: 'Happy Birthday',
    stage: 'songs',
    glyph: 'cake',
    bpm: 100,
    forPlay: true,
    tune: `C4:.75 C4:.25 | D4 C4 F4 | E4:2 C4:.75 C4:.25 | D4 C4 G4 | F4:2 C4:.75 C4:.25 |
           C5 A4 F4 | E4 D4 Bb4:.75 Bb4:.25 | A4 F4 G4 | F4:2`,
  }),
  lesson({
    id: 'ode-to-joy',
    name: 'Ode to Joy',
    stage: 'songs',
    glyph: 'sun',
    bpm: 108,
    positions: [RIGHT_ON_C],
    tune: `E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:1.5 D4:.5 D4:2 |
           E4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | D4:1.5 C4:.5 C4:2`,
  }),
  lesson({
    id: 'yankee-doodle',
    name: 'Yankee Doodle',
    stage: 'songs',
    glyph: 'hat',
    bpm: 120,
    tune: `F4 F4 G4 A4 | F4 A4 G4 C4 | F4 F4 G4 A4 | F4:2 E4:2 |
           F4 F4 G4 A4 | Bb4 A4 G4 F4 | E4 C4 D4 E4 | F4:2 F4:2`,
  }),
  lesson({
    id: 'frere-jacques',
    name: 'Frère Jacques',
    stage: 'songs',
    glyph: 'moon',
    bpm: 112,
    tune: `C4 D4 E4 C4 | C4 D4 E4 C4 | E4 F4 G4:2 | E4 F4 G4:2 |
           G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 | G4:.5 A4:.5 G4:.5 F4:.5 E4 C4 |
           C4 G3 C4:2 | C4 G3 C4:2`,
  }),
  lesson({
    id: 'fur-elise',
    name: 'Für Elise',
    stage: 'songs',
    glyph: 'heart',
    bpm: 132,
    tune: `E5:.5 D#5:.5 | E5:.5 D#5:.5 E5:.5 B4:.5 D5:.5 C5:.5 | A4:1.5 C4:.5 E4:.5 A4:.5 |
           B4:1.5 E4:.5 G#4:.5 B4:.5 | C5:1.5 E4:.5 E5:.5 D#5:.5 |
           E5:.5 D#5:.5 E5:.5 B4:.5 D5:.5 C5:.5 | A4:1.5 C4:.5 E4:.5 A4:.5 |
           B4:1.5 E4:.5 C5:.5 B4:.5 | A4:2`,
  }),

  // ----------------------------------------------------------------- scales
  lesson({
    id: 'scale-c-major',
    name: 'C major',
    stage: 'scales',
    glyph: 'stairs',
    bpm: 96,
    tune: 'C4 D4 E4 F4 G4 A4 B4 C5:2 | C5 B4 A4 G4 F4 E4 D4 C4:2',
  }),
  lesson({
    id: 'scale-g-major',
    name: 'G major',
    stage: 'scales',
    glyph: 'stairs',
    bpm: 96,
    tune: 'G3 A3 B3 C4 D4 E4 F#4 G4:2 | G4 F#4 E4 D4 C4 B3 A3 G3:2',
  }),
  lesson({
    id: 'scale-f-major',
    name: 'F major',
    stage: 'scales',
    glyph: 'stairs',
    bpm: 96,
    tune: 'F3 G3 A3 Bb3 C4 D4 E4 F4:2 | F4 E4 D4 C4 Bb3 A3 G3 F3:2',
  }),
  lesson({
    id: 'scale-a-minor',
    name: 'A minor',
    stage: 'scales',
    glyph: 'stairs',
    bpm: 96,
    tune: 'A3 B3 C4 D4 E4 F4 G4 A4:2 | A4 G4 F4 E4 D4 C4 B3 A3:2',
  }),

  // ----------------------------------------------------------------- chords
  lesson({
    id: 'chord-c',
    name: 'C chord',
    stage: 'chords',
    glyph: 'chord',
    bpm: 80,
    tune: 'C4 E4 G4 _ | C4+E4+G4:4 | C4+E4+G4:2 C4+E4+G4:2 | C4+E4+G4:4',
  }),
  lesson({
    id: 'chord-f',
    name: 'F chord',
    stage: 'chords',
    glyph: 'chord',
    bpm: 80,
    tune: 'C4 F4 A4 _ | C4+F4+A4:4 | C4+F4+A4:2 C4+F4+A4:2 | C4+F4+A4:4',
  }),
  lesson({
    id: 'chord-g',
    name: 'G chord',
    stage: 'chords',
    glyph: 'chord',
    bpm: 80,
    tune: 'B3 D4 G4 _ | B3+D4+G4:4 | B3+D4+G4:2 B3+D4+G4:2 | B3+D4+G4:4',
  }),
  lesson({
    id: 'three-chords',
    name: 'Three chords',
    stage: 'chords',
    glyph: 'chord',
    bpm: 80,
    tune: `C4+E4+G4:2 C4+F4+A4:2 | C4+E4+G4:2 B3+D4+G4:2 |
           C4+E4+G4:2 C4+F4+A4:2 | B3+D4+G4:2 C4+E4+G4:2`,
  }),
];

/** What each group is called in the list of lessons. */
export const STAGE_NAMES: Readonly<Record<LessonStage, string>> = {
  steps: 'First steps',
  songs: 'Songs',
  scales: 'Scales',
  chords: 'Chords',
};

export const STAGE_ORDER: readonly LessonStage[] = ['steps', 'songs', 'scales', 'chords'];

export function findLesson(id: string | null): Lesson | null {
  return (id !== null && LESSONS.find((known) => known.id === id)) || null;
}

/** Every key a lesson asks for, as its lowest and highest. */
export function lessonSpan(lesson: Lesson): { low: number; high: number } {
  let low = Infinity;
  let high = -Infinity;
  for (const step of lesson.steps) {
    for (const note of step.notes) {
      low = Math.min(low, note.midi);
      high = Math.max(high, note.midi);
    }
  }
  return { low, high };
}

/** Whether a keyboard with this many white keys can show the whole lesson without moving. */
export function lessonFits(lesson: Lesson, whites: number): boolean {
  const { low, high } = lessonSpan(lesson);
  return whitesSpanned(low, high) <= whites;
}

/**
 * The finger that plays a note, 1 for the thumb to 5 for the little finger, or
 * null when the lesson does not keep that hand over five fixed keys.
 */
export function fingerFor(lesson: Lesson, note: LessonNote): number | null {
  const position = lesson.positions.find((known) => known.hand === note.hand);
  if (!position || isBlackKey(note.midi)) return null;
  const away = whiteIndex(note.midi) - whiteIndex(position.thumb);
  // The right hand counts up from the thumb, the left hand down from it.
  const finger = note.hand === 'right' ? away + 1 : 1 - away;
  return finger >= 1 && finger <= 5 ? finger : null;
}

/** The lessons small children get as picture tiles. */
export const PLAY_LESSONS: readonly Lesson[] = LESSONS.filter((known) => known.forPlay);
