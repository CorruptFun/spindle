/**
 * The falling notes above the keys, as geometry: which blocks are in view and
 * where. Pure, so it is tested without a canvas; NoteLane paints what this
 * returns. A block's foot touches the keys at the moment its key is due.
 */
import type { KeyPlace } from '@/piano/layout';
import type { Hand, LessonStep } from '@/piano/types';

export interface RollBlock {
  readonly midi: number;
  readonly hand: Hand;
  /** Left edge and width, as fractions of the lane's width: the same as the key below. */
  readonly left: number;
  readonly width: number;
  /** Foot and head of the block, as fractions of the lane's height above the keys. */
  readonly foot: number;
  readonly head: number;
}

/** A sliver of every block is left out at its head, so a note played twice reads as two. */
const GAP_BEATS = 0.1;
/** However short the note, its block is at least this tall, in beats. */
const SHORTEST_BEATS = 0.22;

/**
 * The blocks in view when the keys are at `position` (in beats from the start
 * of the tune) and the lane shows `beatsVisible` beats above them. `starts` is
 * the beat each step begins on (timeline's stepBeats). Blocks that have
 * reached the keys entirely are gone; one that is part way in is cut off at
 * the keys.
 */
export function rollBlocks(
  steps: readonly LessonStep[],
  starts: readonly number[],
  places: readonly KeyPlace[],
  position: number,
  beatsVisible: number,
): RollBlock[] {
  if (!(beatsVisible > 0)) return [];
  const placeOf = new Map(places.map((place) => [place.midi, place]));
  const blocks: RollBlock[] = [];
  steps.forEach((step, index) => {
    const start = starts[index];
    if (start === undefined || step.notes.length === 0) return;
    const length = Math.max(SHORTEST_BEATS, step.beats - GAP_BEATS);
    const foot = (start - position) / beatsVisible;
    const head = (start + length - position) / beatsVisible;
    if (head <= 0 || foot >= 1) return;
    for (const note of step.notes) {
      const place = placeOf.get(note.midi);
      if (!place) continue;
      blocks.push({
        midi: note.midi,
        hand: note.hand,
        left: place.left,
        width: place.width,
        foot: Math.max(0, foot),
        head: Math.min(1, head),
      });
    }
  });
  return blocks;
}

/** How many beats a lane this tall shows: a beat is a comfortable finger-width high. */
export function beatsInView(heightPx: number): number {
  const BEAT_PX = 46;
  return Math.min(8, Math.max(2.5, heightPx / BEAT_PX));
}

/**
 * One frame of the lane gliding towards where it should be: most of the way
 * there in a tenth of a second, and exactly there once it is close.
 */
export function glideTowards(shown: number, target: number, dtSec: number): number {
  const GLIDE_SEC = 0.09;
  const next = target + (shown - target) * Math.exp(-Math.max(0, dtSec) / GLIDE_SEC);
  return Math.abs(next - target) < 0.002 ? target : next;
}
