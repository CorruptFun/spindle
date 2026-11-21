import { describe, expect, it } from 'vitest';
import {
  followProgress,
  noteCount,
  pressNote,
  starsFor,
  startFollow,
  upcomingNotes,
  waitingNotes,
  type FollowState,
} from './follow';
import { parseTune } from './tune';
import type { Lesson } from './types';

function lessonOf(tune: string): Lesson {
  return {
    id: 'test',
    name: 'Test',
    stage: 'songs',
    glyph: 'star',
    bpm: 100,
    steps: parseTune(tune),
    positions: [],
    forPlay: false,
  };
}

const midis = (notes: readonly { midi: number }[]) => notes.map((note) => note.midi);

/** Press keys one after another, returning where that leaves the lesson and what each press was. */
function play(lesson: Lesson, keys: readonly number[], from: FollowState = startFollow(lesson)) {
  let state = from;
  const results: string[] = [];
  for (const key of keys) {
    const pressed = pressNote(lesson, state, key);
    state = pressed.state;
    results.push(pressed.result);
  }
  return { state, results };
}

describe('following a tune', () => {
  const tune = lessonOf('C4 D4 E4');

  it('lights the first key and waits', () => {
    const start = startFollow(tune);
    expect(midis(waitingNotes(tune, start))).toEqual([60]);
    expect(midis(upcomingNotes(tune, start))).toEqual([62]);
    expect(start.done).toBe(false);
  });

  it('moves on when the lit key is pressed, and finishes on the last one', () => {
    const { state, results } = play(tune, [60, 62, 64]);
    expect(results).toEqual(['right', 'right', 'done']);
    expect(state.done).toBe(true);
    expect(state.mistakes).toBe(0);
    expect(waitingNotes(tune, state)).toEqual([]);
    expect(upcomingNotes(tune, state)).toEqual([]);
  });

  it('counts a wrong key and keeps waiting for the right one', () => {
    const { state, results } = play(tune, [61, 67, 60]);
    expect(results).toEqual(['wrong', 'wrong', 'right']);
    expect(state.mistakes).toBe(2);
    expect(midis(waitingNotes(tune, state))).toEqual([62]);
  });

  it('takes the same key twice in a row as two notes', () => {
    const twice = lessonOf('C4 C4 G4');
    expect(play(twice, [60, 60, 67]).results).toEqual(['right', 'right', 'done']);
  });

  it('ignores what is played after the end', () => {
    const finished = play(tune, [60, 62, 64]).state;
    const { state, results } = play(tune, [60, 61], finished);
    expect(results).toEqual(['over', 'over']);
    expect(state).toBe(finished);
  });
});

describe('rests', () => {
  it('wait for nobody: the next key to press is lit straight away', () => {
    const tune = lessonOf('_ C4 _:2 D4');
    const start = startFollow(tune);
    expect(midis(waitingNotes(tune, start))).toEqual([60]);
    expect(midis(upcomingNotes(tune, start))).toEqual([62]);
    expect(play(tune, [60, 62]).results).toEqual(['right', 'done']);
  });

  it('make a tune of nothing but rests finished before it starts', () => {
    expect(startFollow(lessonOf('_ _')).done).toBe(true);
    expect(startFollow(lessonOf('')).done).toBe(true);
  });
});

describe('chords', () => {
  const tune = lessonOf('C4+E4+G4 C4');

  it('want every key, in any order, and light the ones still to find', () => {
    const first = play(tune, [64]);
    expect(first.results).toEqual(['part']);
    expect(midis(waitingNotes(tune, first.state))).toEqual([60, 67]);
    const rest = play(tune, [67, 60], first.state);
    expect(rest.results).toEqual(['part', 'right']);
    expect(midis(waitingNotes(tune, rest.state))).toEqual([60]);
  });

  it('do not count a key of the chord pressed again as progress or as a mistake', () => {
    const { state, results } = play(tune, [64, 64, 64]);
    expect(results).toEqual(['part', 'part', 'part']);
    expect(state.mistakes).toBe(0);
    expect(state.played).toEqual([64]);
  });
});

describe('progress and stars', () => {
  const tune = lessonOf('C4 _ D4 E4 F4');

  it('measures progress in the steps there are to play', () => {
    expect(noteCount(tune)).toBe(4);
    expect(followProgress(tune, startFollow(tune))).toBe(0);
    expect(followProgress(tune, play(tune, [60, 62]).state)).toBe(0.5);
    expect(followProgress(tune, play(tune, [60, 62, 64, 65]).state)).toBe(1);
  });

  it('gives three stars for nearly all right, and always at least one', () => {
    expect(starsFor(tune, 0)).toBe(3);
    expect(starsFor(tune, 1)).toBe(3);
    expect(starsFor(tune, 3)).toBe(2);
    expect(starsFor(tune, 40)).toBe(1);
  });

  it('allows a longer tune a few more slips', () => {
    const long = lessonOf(Array.from({ length: 48 }, () => 'C4').join(' '));
    expect(starsFor(long, 4)).toBe(3);
    expect(starsFor(long, 5)).toBe(2);
    expect(starsFor(long, 12)).toBe(2);
    expect(starsFor(long, 13)).toBe(1);
  });
});
