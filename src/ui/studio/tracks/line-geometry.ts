/**
 * Where an automation line is on the screen, kept apart from the components so
 * it can be tested: heights to values and back, where a press lands, which
 * parts are worth drawing, and how a point is written and spoken.
 */
import { rideGain, type RideParam } from '@/engine/fx/types';
import { clamp, dbToGain, gainToDb } from '@/lib/audio-math';
import { lineAt } from '@/studio/tracks/automation';
import { BEATS_PER_BAR, type AutomationPoint } from '@/studio/tracks/types';
import { ROW_HEIGHT, snapTo, spokenPosition, type PxWindow } from './geometry';

/** Space above and below the line in its lane, so that a point at either end is whole. */
const LINE_INSET = 10;
const LINE_HEIGHT = ROW_HEIGHT - 2 * LINE_INSET - 1;

/** Closer than this to a resting height, in pixels, a point settles on it. */
const SETTLE_PX = 4;

/** A step of an arrow key, in parts of a knob's travel. */
const STEP = 0.02;
/** Below this a dB is less than a step, and steps are used instead. */
const FINE_DB = -12;

const lowest = (param: RideParam): number => (param === 'pan' ? -1 : 0);

/** The height of a value in its lane, in pixels from the top. */
export function yOf(param: RideParam, value: number): number {
  const from = lowest(param);
  return LINE_INSET + (1 - (value - from) / (1 - from)) * LINE_HEIGHT;
}

export function valueAt(param: RideParam, y: number): number {
  const from = lowest(param);
  return from + (1 - clamp((y - LINE_INSET) / LINE_HEIGHT, 0, 1)) * (1 - from);
}

export interface PlaceSettings {
  /** The grid a point lands on, in beats. 0 is none. */
  readonly grid: number;
  /** Heights it settles on when it comes close. */
  readonly rests: readonly number[];
  /** Alt or Option is down: neither. */
  readonly free: boolean;
  /** Where the timeline ends, in beats. */
  readonly last: number;
}

/** The place a point asked to be at a beat and a height goes to. */
export function placeFor(
  param: RideParam,
  at: { readonly beat: number; readonly y: number },
  { grid, rests, free, last }: PlaceSettings,
): { beat: number; value: number } {
  const beat = clamp(free ? at.beat : snapTo(at.beat, grid), 0, last);
  const rest = free
    ? undefined
    : rests.find((value) => Math.abs(yOf(param, value) - at.y) <= SETTLE_PX);
  return { beat, value: rest ?? valueAt(param, at.y) };
}

/** The point a press means: the nearest within reach. Of two in one place, the one drawn on top. */
export function nearestPoint(
  points: readonly AutomationPoint[],
  param: RideParam,
  at: { readonly x: number; readonly y: number },
  pxPerBeat: number,
  reach: number,
): AutomationPoint | null {
  let nearest: AutomationPoint | null = null;
  let least = reach;
  for (const point of points) {
    const away = Math.hypot(point.beat * pxPerBeat - at.x, yOf(param, point.value) - at.y);
    if (away > least) continue;
    nearest = point;
    least = away;
  }
  return nearest;
}

const tenth = (px: number): number => Math.round(px * 10) / 10;

/** The part of a line in view as an SVG path, in pixels from the view's left edge. */
export function linePath(
  points: readonly AutomationPoint[],
  param: RideParam,
  pxPerBeat: number,
  view: PxWindow,
): string {
  if (points.length === 0) return '';
  const place = (x: number, value: number) => `${tenth(x - view.from)} ${tenth(yOf(param, value))}`;
  const edge = (x: number) => place(x, lineAt(points, x / pxPerBeat)!);
  const inside = points.filter((point) => {
    const x = point.beat * pxPerBeat;
    return x > view.from && x < view.to;
  });
  const places = [
    edge(view.from),
    ...inside.map((point) => place(point.beat * pxPerBeat, point.value)),
    edge(view.to),
  ];
  return `M${places.join('L')}`;
}

/** A line with this many points or fewer has them all on the page, for a screen reader to go through. */
const FEW_POINTS = 24;
/** Half a point's touch target: it is still in view while that is. */
const POINT_REACH = 24;

export function pointsToDraw(
  points: readonly AutomationPoint[],
  pxPerBeat: number,
  view: PxWindow,
  chosenId: string | null,
): readonly AutomationPoint[] {
  if (points.length <= FEW_POINTS) return points;
  return points.filter((point) => {
    const x = point.beat * pxPerBeat;
    const near = x >= view.from - POINT_REACH && x <= view.to + POINT_REACH;
    return near || point.id === chosenId;
  });
}

const volumeDb = (value: number): number => gainToDb(rideGain(value));
/** The other way: what a volume line's height is for a gain in dB. */
const volumeFor = (db: number): number => Math.sqrt(dbToGain(db) / rideGain(1));

/** Rounding must not turn a step into standing still, or into two. */
const EPSILON = 1e-6;

function nextStep(value: number, size: number, direction: -1 | 1): number {
  const steps = value / size;
  return direction > 0
    ? (Math.floor(steps + EPSILON) + 1) * size
    : (Math.ceil(steps - EPSILON) - 1) * size;
}

/** An arrow key on a point: to the next whole dB, or the next two in a hundred. */
export function nudgeValue(param: RideParam, value: number, direction: -1 | 1): number {
  if (param === 'volume' && value > 0) {
    const db = nextStep(volumeDb(value), 1, direction);
    if (db >= FINE_DB) return clamp(volumeFor(db), 0, 1);
  }
  return clamp(nextStep(value, STEP, direction), lowest(param), 1);
}

/** "−6 dB", "30% left", "45%". Volume is counted from the fader. */
export function describeValue(param: RideParam, value: number): string {
  if (param === 'volume') {
    const db = volumeDb(value);
    if (db === -Infinity) return 'Silent';
    const shown = Math.abs(db) < 9.95 ? tenth(db) : Math.round(db);
    if (shown === 0) return '0 dB';
    return `${shown > 0 ? '+' : '−'}${Math.abs(shown)} dB`;
  }
  const share = Math.round(Math.abs(value) * 100);
  if (param !== 'pan') return `${share}%`;
  if (share === 0) return 'Centre';
  return `${share}% ${value < 0 ? 'left' : 'right'}`;
}

/** The same with its sign as a word, which not every voice reads out. */
export function spokenValue(param: RideParam, value: number): string {
  return describeValue(param, value).replace('−', 'minus ').replace('+', 'plus ');
}

/** "bar 3 beat 2", and "bar 3 beat 2.25" for what lies between two beats. */
export function spokenPlace(beat: number): string {
  const place = Math.round(beat * 100) / 100;
  if (Number.isInteger(place)) return spokenPosition(place);
  const bar = Math.floor(place / BEATS_PER_BAR);
  return `bar ${bar + 1} beat ${Math.round((place - bar * BEATS_PER_BAR + 1) * 100) / 100}`;
}
