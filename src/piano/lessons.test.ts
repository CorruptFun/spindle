import { describe, expect, it } from 'vitest';
import { noteCount } from './follow';
import { whitesInOctaves } from './layout';
import {
  fingerFor,
  findLesson,
  LESSONS,
  lessonFits,
  lessonSpan,
  PLAY_LESSONS,
  STAGE_NAMES,
  STAGE_ORDER,
} from './lessons';
import { isBlackKey, noteName } from './notes';

const C4 = 60;
const C5 = 72;

describe('the lessons', () => {
  it('have names and ids of their own', () => {
    expect(new Set(LESSONS.map((lesson) => lesson.id)).size).toBe(LESSONS.length);
    expect(new Set(LESSONS.map((lesson) => lesson.name)).size).toBe(LESSONS.length);
    for (const lesson of LESSONS) {
      expect(lesson.id).toMatch(/^[a-z0-9-]+$/);
      expect(lesson.name.length).toBeGreaterThan(0);
    }
  });

  it('are all something to play, at a tempo a person could manage', () => {
    for (const lesson of LESSONS) {
      expect(noteCount(lesson), lesson.id).toBeGreaterThanOrEqual(4);
      expect(lesson.bpm, lesson.id).toBeGreaterThanOrEqual(60);
      expect(lesson.bpm, lesson.id).toBeLessThanOrEqual(140);
      // A tune ends on a key, not on a rest.
      expect(lesson.steps[lesson.steps.length - 1]!.notes.length, lesson.id).toBeGreaterThan(0);
    }
  });

  it('come in the order of their groups, and every group has a name', () => {
    const stages = LESSONS.map((lesson) => STAGE_ORDER.indexOf(lesson.stage));
    expect(stages).toEqual([...stages].sort((a, b) => a - b));
    for (const stage of STAGE_ORDER) {
      expect(STAGE_NAMES[stage].length).toBeGreaterThan(0);
      expect(LESSONS.some((lesson) => lesson.stage === stage)).toBe(true);
    }
  });

  it('all fit a two-octave keyboard without it moving', () => {
    for (const lesson of LESSONS) {
      expect(lessonFits(lesson, whitesInOctaves(2)), lesson.id).toBe(true);
    }
  });

  it('leave a phone-sized keyboard plenty to learn', () => {
    const fitting = LESSONS.filter((lesson) => lessonFits(lesson, whitesInOctaves(1)));
    expect(fitting.length).toBeGreaterThanOrEqual(20);
    // What does not fit one octave: two hands at once, and the tunes that range wider.
    const left = LESSONS.filter((lesson) => !fitting.includes(lesson)).map((lesson) => lesson.id);
    expect(left.sort()).toEqual(['both-hands', 'frere-jacques', 'fur-elise']);
  });

  it('give small children eight songs on the keys from middle C up to the next C', () => {
    expect(PLAY_LESSONS).toHaveLength(8);
    for (const lesson of PLAY_LESSONS) {
      const { low, high } = lessonSpan(lesson);
      expect(low, lesson.id).toBeGreaterThanOrEqual(C4);
      expect(high, lesson.id).toBeLessThanOrEqual(C5);
      expect(lesson.stage).toBe('songs');
      // One key at a time, with the right hand.
      for (const step of lesson.steps) {
        expect(step.notes.length, lesson.id).toBeLessThanOrEqual(1);
        expect(step.notes.every((note) => note.hand === 'right')).toBe(true);
      }
    }
    // Their pictures tell them apart.
    expect(new Set(PLAY_LESSONS.map((lesson) => lesson.glyph)).size).toBe(PLAY_LESSONS.length);
  });

  it('can be looked up by id', () => {
    expect(findLesson('twinkle-twinkle')?.name).toBe('Twinkle Twinkle');
    expect(findLesson('nothing-of-the-kind')).toBeNull();
    expect(findLesson(null)).toBeNull();
  });
});

describe('the tunes themselves', () => {
  const written = (id: string) =>
    findLesson(id)!
      .steps.filter((step) => step.notes.length > 0)
      .map((step) => step.notes.map((note) => noteName(note.midi)).join('+'))
      .join(' ');

  it('starts Twinkle Twinkle the way everyone knows it', () => {
    expect(written('twinkle-twinkle').startsWith('C4 C4 G4 G4 A4 A4 G4 F4 F4 E4 E4 D4 D4 C4')).toBe(
      true,
    );
  });

  it('keeps Mary Had a Little Lamb to four keys', () => {
    const keys = new Set(written('mary-had-a-little-lamb').split(' '));
    expect([...keys].sort()).toEqual(['C4', 'D4', 'E4', 'G4']);
  });

  it('gives Happy Birthday its one black key', () => {
    const black = findLesson('happy-birthday')!
      .steps.flatMap((step) => step.notes)
      .filter((note) => isBlackKey(note.midi));
    expect(new Set(black.map((note) => noteName(note.midi)))).toEqual(new Set(['A#4']));
  });

  it('counts whole bars: four beats, or three for the tunes in three', () => {
    const inThree = new Set(['happy-birthday', 'fur-elise']);
    for (const lesson of LESSONS) {
      // A scale is run up and down, not counted in bars.
      if (lesson.stage === 'scales') continue;
      const beats = lesson.steps.reduce((sum, step) => sum + step.beats, 0);
      const bar = inThree.has(lesson.id) ? 3 : 4;
      // A tune that starts before its first full bar ends that much short of its last one,
      // so the count still comes out in whole bars.
      const over = beats % bar;
      expect(Math.min(over, bar - over), lesson.id).toBeCloseTo(0, 6);
    }
  });
});

describe('fingerFor', () => {
  it('numbers the right hand up from the thumb on middle C', () => {
    const lesson = findLesson('five-fingers')!;
    const fingers = [60, 62, 64, 65, 67].map((midi) => fingerFor(lesson, { midi, hand: 'right' }));
    expect(fingers).toEqual([1, 2, 3, 4, 5]);
  });

  it('numbers the left hand down from the thumb on G', () => {
    const lesson = findLesson('left-hand')!;
    const fingers = [48, 50, 52, 53, 55].map((midi) => fingerFor(lesson, { midi, hand: 'left' }));
    expect(fingers).toEqual([5, 4, 3, 2, 1]);
  });

  it('shows no finger where the hand has to move, or for the other hand', () => {
    expect(fingerFor(findLesson('twinkle-twinkle')!, { midi: 60, hand: 'right' })).toBeNull();
    expect(fingerFor(findLesson('five-fingers')!, { midi: 60, hand: 'left' })).toBeNull();
    expect(fingerFor(findLesson('five-fingers')!, { midi: 69, hand: 'right' })).toBeNull();
  });

  it('has a finger for every key of every lesson that names a hand position', () => {
    for (const lesson of LESSONS) {
      if (lesson.positions.length === 0) continue;
      for (const step of lesson.steps) {
        for (const note of step.notes) {
          expect(fingerFor(lesson, note), `${lesson.id} ${noteName(note.midi)}`).not.toBeNull();
        }
      }
    }
  });
});
