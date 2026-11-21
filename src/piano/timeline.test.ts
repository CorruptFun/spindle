import { describe, expect, it } from 'vitest';
import { LESSONS } from './lessons';
import { stepBeats, timelineOf } from './timeline';
import { parseTune } from './tune';
import type { Lesson } from './types';

function lessonOf(tune: string): Lesson {
  return {
    id: 'test',
    name: 'Test',
    stage: 'songs',
    glyph: 'star',
    bpm: 120,
    steps: parseTune(tune),
    positions: [],
    forPlay: false,
  };
}

describe('stepBeats', () => {
  it('gives the beat each step starts on, then the length of the tune', () => {
    expect(stepBeats(lessonOf('C4 D4:2 _:.5 E4'))).toEqual([0, 1, 3, 3.5, 4.5]);
    expect(stepBeats(lessonOf(''))).toEqual([0]);
  });
});

describe('timelineOf', () => {
  it('puts each key down on its beat, at the tempo', () => {
    // 120 beats a minute: half a second a beat.
    const { notes, totalSec } = timelineOf(lessonOf('C4 D4:2 _ E4+G4'), 120);
    expect(notes.map((note) => [note.midi, note.atSec, note.step])).toEqual([
      [60, 0, 0],
      [62, 0.5, 1],
      [64, 2, 3],
      [67, 2, 3],
    ]);
    expect(totalSec).toBe(2.5);
  });

  it('lets a key go a little before the next beat', () => {
    const [first, second] = timelineOf(lessonOf('C4 D4:2'), 120).notes;
    expect(first!.holdSec).toBeCloseTo(0.45, 9);
    expect(second!.holdSec).toBeCloseTo(0.9, 9);
    expect(first!.atSec + first!.holdSec).toBeLessThan(second!.atSec);
  });

  it('keeps the hand each note belongs to', () => {
    const { notes } = timelineOf(lessonOf('<C3+C4'), 100);
    expect(notes.map((note) => note.hand)).toEqual(['left', 'right']);
  });

  it('plays every lesson in a time a learner would sit through', () => {
    for (const lesson of LESSONS) {
      const { notes, totalSec } = timelineOf(lesson, lesson.bpm);
      expect(totalSec, lesson.id).toBeGreaterThan(3);
      expect(totalSec, lesson.id).toBeLessThan(45);
      for (const note of notes) expect(note.holdSec).toBeGreaterThan(0);
    }
  });
});
