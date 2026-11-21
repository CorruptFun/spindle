/** Which hand plays a note. On screen each hand has its own colour. */
export type Hand = 'left' | 'right';

/** One key to press, and the hand that presses it. */
export interface LessonNote {
  readonly midi: number;
  readonly hand: Hand;
}

/**
 * One moment of a tune: the keys that go down together, and how long before
 * the next moment, in beats. No keys at all is a rest.
 */
export interface LessonStep {
  readonly notes: readonly LessonNote[];
  readonly beats: number;
}

/** The groups the lessons are shown in, easiest first. */
export type LessonStage = 'steps' | 'songs' | 'scales' | 'chords';

/** The picture that stands for a lesson, so it can be chosen without reading. */
export type LessonGlyph =
  | 'barn'
  | 'boat'
  | 'bridge'
  | 'bun'
  | 'cake'
  | 'chord'
  | 'hands'
  | 'hat'
  | 'heart'
  | 'keys'
  | 'lamb'
  | 'moon'
  | 'stairs'
  | 'star'
  | 'sun'
  | 'tree';

/** Five white keys under five fingers: the first way of holding the hand that a learner meets. */
export interface HandPosition {
  readonly hand: Hand;
  /** The key under the thumb. */
  readonly thumb: number;
}

export interface Lesson {
  readonly id: string;
  readonly name: string;
  readonly stage: LessonStage;
  readonly glyph: LessonGlyph;
  /** How fast it goes when the app plays it, in beats a minute. */
  readonly bpm: number;
  readonly steps: readonly LessonStep[];
  /**
   * Set when a hand stays over the same five keys from start to finish, so
   * each key always takes the same finger and the finger can be shown.
   */
  readonly positions: readonly HandPosition[];
  /** One of the songs small children get as picture tiles. Fits the octave from middle C. */
  readonly forPlay: boolean;
}
