/**
 * Lines that change along the song, as numbers: where one is at a time, and
 * the short straight steps that bring a gain along it. No Web Audio here; see
 * Ride for that.
 */
import { lerp } from '@/lib/audio-math';
import type { RidePoint } from '../fx/types';
import { firstAtOrAfter } from './transport';

/**
 * A line is straight in what it says, but the gains it stands for are curves:
 * squares and cosines. In steps no longer and no higher than these the
 * difference stays under a tenth of a dB until the sound is nearly 50 dB down.
 */
const STEP_SEC = 0.02;
const STEP_VALUE = 0.01;
/** Two points at one place are a jump. Spread over this long it does not click. */
export const LEAST_APART_SEC = 0.003;

/** The same line with every jump spread over a moment. */
export function softened(points: readonly RidePoint[]): readonly RidePoint[] {
  const rough = points.some(
    (point, i) => i > 0 && point.atSec - points[i - 1]!.atSec < LEAST_APART_SEC,
  );
  if (!rough) return points;
  let earliest = -Infinity;
  return points.map(({ atSec, value }) => {
    const at = Math.max(atSec, earliest);
    earliest = at + LEAST_APART_SEC;
    return { atSec: at, value };
  });
}

/** Where the line is at a place in the song. It must have a point. */
export function lineValue(points: readonly RidePoint[], atSec: number): number {
  const after = firstAtOrAfter(points, atSec, (point) => point.atSec);
  const next = points[after];
  const last = points[after - 1];
  if (!next) return last?.value ?? 0;
  if (!last) return next.value;
  return lerp(last.value, next.value, (atSec - last.atSec) / (next.atSec - last.atSec));
}

/**
 * The steps from `from`, where the line already is, to `to`: go straight from
 * each to the next, in gain. The last is at `to`, unless that is Infinity.
 */
export function rampSteps(points: readonly RidePoint[], from: number, to: number): RidePoint[] {
  const steps: RidePoint[] = [];
  let at = from;
  let value = lineValue(points, from);
  const rampTo = (place: number, wanted: number) => {
    const count = Math.ceil(
      Math.max((place - at) / STEP_SEC, Math.abs(wanted - value) / STEP_VALUE) - 1e-9,
    );
    if (wanted !== value) {
      for (let i = 1; i < count; i += 1) {
        const part = i / count;
        steps.push({ atSec: lerp(at, place, part), value: lerp(value, wanted, part) });
      }
    }
    steps.push({ atSec: place, value: wanted });
    at = place;
    value = wanted;
  };
  for (let i = firstAtOrAfter(points, from, (point) => point.atSec); i < points.length; i += 1) {
    const point = points[i]!;
    if (point.atSec >= to) break;
    if (point.atSec > at) rampTo(point.atSec, point.value);
  }
  if (to > at && to !== Infinity) rampTo(to, lineValue(points, to));
  return steps;
}

export function sameLine(
  one: readonly RidePoint[] | null,
  other: readonly RidePoint[] | null,
): boolean {
  if (one === other) return true;
  if (!one || !other || one.length !== other.length) return false;
  return one.every((point, i) => {
    const twin = other[i]!;
    return point.atSec === twin.atSec && point.value === twin.value;
  });
}
