/**
 * A lesson laid out in time, for when the app plays it: when each key goes
 * down and for how long, at a tempo. Also where each step starts in beats,
 * which is what the falling notes are drawn from.
 */
import type { Hand, Lesson } from './types';

export interface TimedNote {
  readonly midi: number;
  readonly hand: Hand;
  /** The step of the lesson the note belongs to. */
  readonly step: number;
  /** Seconds from the start of the tune. */
  readonly atSec: number;
  /** How long the key stays down. */
  readonly holdSec: number;
}

export interface Timeline {
  readonly notes: readonly TimedNote[];
  readonly totalSec: number;
}

/** A key is let go a little before the next goes down, as fingers do. */
const HELD_SHARE = 0.9;
/** However short the note, the key is seen to go down. */
const SHORTEST_HOLD_SEC = 0.08;

/** The beat each step starts on, and after the last one the length of the whole tune. */
export function stepBeats(lesson: Lesson): number[] {
  const starts: number[] = [];
  let beat = 0;
  for (const step of lesson.steps) {
    starts.push(beat);
    beat += step.beats;
  }
  starts.push(beat);
  return starts;
}

export function timelineOf(lesson: Lesson, bpm: number): Timeline {
  const beatSec = 60 / Math.max(1, bpm);
  const starts = stepBeats(lesson);
  const notes: TimedNote[] = [];
  lesson.steps.forEach((step, index) => {
    for (const note of step.notes) {
      notes.push({
        midi: note.midi,
        hand: note.hand,
        step: index,
        atSec: starts[index]! * beatSec,
        holdSec: Math.max(SHORTEST_HOLD_SEC, step.beats * beatSec * HELD_SHARE),
      });
    }
  });
  return { notes, totalSec: (starts[lesson.steps.length] ?? 0) * beatSec };
}
