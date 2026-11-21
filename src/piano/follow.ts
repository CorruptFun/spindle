/**
 * Following a lesson: the keys of one step are lit and wait, however long it
 * takes; pressing them moves on to the next. Pure, so the rules can be tested
 * without a screen: the store holds a FollowState and asks this what a key
 * press means.
 */
import type { Lesson, LessonNote } from './types';

export interface FollowState {
  /** The step that is waiting, as an index into the lesson's steps. Past the end when done. */
  readonly step: number;
  /** Keys of the waiting step that are already down. A chord may be found one key at a time. */
  readonly played: readonly number[];
  /** Keys pressed that the lesson was not asking for. */
  readonly mistakes: number;
  readonly done: boolean;
}

/**
 * What a key press was: a key the step wanted with more still to find
 * ('part'), the last key of the step ('right'), the last key of the lesson
 * ('done'), a key the step did not want ('wrong'), or a press after the end
 * ('over').
 */
export type PressResult = 'part' | 'right' | 'done' | 'wrong' | 'over';

/** The first step at or after `from` that has keys to press: rests wait for nobody. */
function nextPlayable(lesson: Lesson, from: number): number {
  let step = from;
  while (step < lesson.steps.length && lesson.steps[step]!.notes.length === 0) step += 1;
  return step;
}

export function startFollow(lesson: Lesson): FollowState {
  const step = nextPlayable(lesson, 0);
  return { step, played: [], mistakes: 0, done: step >= lesson.steps.length };
}

/** The keys that are lit: those of the waiting step that have not been pressed yet. */
export function waitingNotes(lesson: Lesson, state: FollowState): readonly LessonNote[] {
  if (state.done) return [];
  const step = lesson.steps[state.step];
  return step ? step.notes.filter((note) => !state.played.includes(note.midi)) : [];
}

/** The keys of the step after the waiting one, for a glimpse of what comes next. */
export function upcomingNotes(lesson: Lesson, state: FollowState): readonly LessonNote[] {
  if (state.done) return [];
  return lesson.steps[nextPlayable(lesson, state.step + 1)]?.notes ?? [];
}

export function pressNote(
  lesson: Lesson,
  state: FollowState,
  midi: number,
): { state: FollowState; result: PressResult } {
  if (state.done) return { state, result: 'over' };
  const step = lesson.steps[state.step];
  if (!step) return { state, result: 'over' };

  // A key of the chord that is already down again: neither progress nor a mistake.
  if (state.played.includes(midi)) return { state, result: 'part' };
  if (!step.notes.some((note) => note.midi === midi)) {
    return { state: { ...state, mistakes: state.mistakes + 1 }, result: 'wrong' };
  }

  const played = [...state.played, midi];
  if (played.length < step.notes.length) return { state: { ...state, played }, result: 'part' };

  const next = nextPlayable(lesson, state.step + 1);
  const done = next >= lesson.steps.length;
  return {
    state: { step: next, played: [], mistakes: state.mistakes, done },
    result: done ? 'done' : 'right',
  };
}

/** How many keys the lesson asks for in all. */
export function noteCount(lesson: Lesson): number {
  return lesson.steps.reduce((sum, step) => sum + step.notes.length, 0);
}

/** How far through the lesson, 0 at the start to 1 at the end, counted in steps to play. */
export function followProgress(lesson: Lesson, state: FollowState): number {
  let total = 0;
  let before = 0;
  lesson.steps.forEach((step, index) => {
    if (step.notes.length === 0) return;
    total += 1;
    if (index < state.step) before += 1;
  });
  return total === 0 ? 1 : before / total;
}

/**
 * Stars for a finished lesson. Three for getting it nearly all right, two for
 * a fair go, one for getting to the end: finishing always earns something.
 */
export function starsFor(lesson: Lesson, mistakes: number): 1 | 2 | 3 {
  const notes = noteCount(lesson);
  if (mistakes <= Math.max(1, Math.round(notes * 0.08))) return 3;
  if (mistakes <= Math.max(3, Math.round(notes * 0.25))) return 2;
  return 1;
}
