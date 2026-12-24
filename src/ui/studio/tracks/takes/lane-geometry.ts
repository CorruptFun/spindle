/** Which stretch of a take a drag, a tap or an arrow key means. All of it in beats of the song. */
import { clamp } from '@/lib/audio-math';
import type { BeatRange } from '@/state/takes';
import { snapTo, spokenPosition } from '../geometry';

/** Less than this is no stretch, only rounding. */
const NOTHING = 1e-6;

function within({ from, to }: BeatRange, part: BeatRange): BeatRange | null {
  const range = { from: Math.max(from, part.from), to: Math.min(to, part.to) };
  return range.to - range.from > NOTHING ? range : null;
}

/**
 * What a drag from one place to another chooses, on the grid. One that stays
 * between two lines chooses all that lies between them. Null for nothing.
 */
export function rangeBetween(
  a: number,
  b: number,
  grid: number,
  part: BeatRange,
): BeatRange | null {
  const [low, high] = [Math.min(a, b), Math.max(a, b)];
  const from = snapTo(low, grid);
  const to = snapTo(high, grid);
  if (to - from > NOTHING) return within({ from, to }, part);
  if (grid <= 0) return null;
  const line = Math.floor((low + high) / 2 / grid) * grid;
  return within({ from: line, to: line + grid }, part);
}

/** The stretch between two cuts that a place is in. */
export function pieceAt(beat: number, pieces: readonly BeatRange[]): BeatRange | null {
  return (
    pieces.find((piece) => beat < piece.to && beat >= piece.from) ??
    // Right on the edge of the part, or a hair outside it.
    (beat < (pieces[0]?.from ?? 0) ? pieces[0] : pieces.at(-1)) ??
    null
  );
}

/** Where the arrow keys begin: one step from the start of the part. */
export function firstRange(step: number, part: BeatRange): BeatRange {
  return { from: part.from, to: Math.min(part.to, part.from + step) };
}

/** The stretch taken along, as long as it was, to the next line of the grid. */
export function movedRange(range: BeatRange, by: number, grid: number, part: BeatRange): BeatRange {
  const length = Math.min(range.to - range.from, part.to - part.from);
  const from = clamp(snapTo(range.from + by, grid), part.from, part.to - length);
  return { from, to: from + length };
}

/** The stretch made longer or shorter at its end. */
export function resizedRange(
  range: BeatRange,
  by: number,
  grid: number,
  part: BeatRange,
): BeatRange {
  const least = Math.min(part.to, range.from + Math.abs(by));
  return { from: range.from, to: clamp(snapTo(range.to + by, grid), least, part.to) };
}

export function spokenRange({ from, to }: BeatRange): string {
  return `${spokenPosition(from)} to ${spokenPosition(to)}`;
}
