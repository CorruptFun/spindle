/**
 * Working out where the notes of a voice should go, period by period, before
 * any sound is touched. Everything here is in semitones and seconds.
 */
import type { SungRun } from './sung-voice';

/** What a stretch of a run is meant to be. */
export interface Part {
  readonly fromSec: number;
  readonly toSec: number;
  /** The note it is put on, or null where it goes the way of the rest. */
  readonly goal: number | null;
}

/** A line through the wobble looks this far to each side: a swing or more of any vibrato. */
const CALM_SEC = 0.2;
/** How much a line would rather be level than lean. */
const LEVEL = 0.05;
/** The line is worked out this often and is straight in between. */
const KNOT_SEC = 0.01;
/** How long the line takes from one note to the next, on each side. */
const STEP_SEC = 0.03;
/** Next to another note the voice is on its way for this long, and says little about its own. */
const ARRIVING_SEC = 0.05;
/** The ear takes the pitch of a note from what is left without this much at each end. */
const MIDDLE_SEC = 0.12;
/** Further from its note than this is a slip, and must not pull the line along. */
const SLIP = 1;

/**
 * Evens out values over about `overSec`, from period `from` up to `to`: a
 * fading memory, once forwards and once backwards, so that nothing comes early
 * or late. `trust` is how much each has to say, its length when not given.
 */
export function evenOut(
  values: Float64Array,
  length: Float64Array,
  overSec: number,
  from = 0,
  to = values.length,
  trust = length,
): Float64Array {
  const even = values.slice();
  if (!(overSec > 0) || to <= from) return even;
  const sum = new Float64Array(values.length);
  const weight = new Float64Array(values.length);
  const pass = (start: number, end: number, by: 1 | -1): void => {
    let s = 0;
    let w = 0;
    for (let k = start; k !== end; k += by) {
      const keep = k === start ? 0 : Math.exp(-(length[k]! + length[k - by]!) / 2 / overSec);
      s = s * keep + values[k]! * trust[k]!;
      w = w * keep + trust[k]!;
      sum[k] = sum[k]! + s;
      weight[k] = weight[k]! + w;
    }
  };
  pass(from, to, 1);
  pass(to - 1, from - 1, -1);
  for (let k = from; k < to; k += 1) {
    // Both passes counted the period itself.
    even[k] = (sum[k]! - values[k]! * trust[k]!) / (weight[k]! - trust[k]!);
  }
  return even;
}

/**
 * The notes of a run without their wavering: a line through the middle of each
 * note, which still leans where the voice does. `breaks` are the moments where
 * one note goes over into the next.
 */
export function calmLine({ sung, at, length }: SungRun, breaks: readonly number[]): Float64Array {
  const count = sung.length;
  const start = at[0]!;
  const end = at[count - 1]!;
  const edges = [start, ...breaks.filter((sec) => sec > start + 0.02 && sec < end - 0.02), end];
  const line = new Float64Array(count);
  const share = new Float64Array(count);
  let k = 0;
  for (let e = 0; e + 1 < edges.length; e += 1) {
    const from = edges[e]!;
    const to = edges[e + 1]!;
    while (k < count - 1 && at[k]! < from) k += 1;
    let last = k;
    while (last < count && at[last]! <= to) last += 1;
    if (last <= k) last = k + 1;

    const middle = middleNote(sung, k, last);
    // How much each period has to say: less where the voice is arriving or leaving.
    const trust = trustOf(at, length, from, to, e > 0, e + 2 < edges.length);

    const knots = Math.max(1, Math.ceil((to - from) / KNOT_SEC));
    const heights = new Float64Array(knots + 1);
    for (let n = 0; n <= knots; n += 1) {
      const sec = from + ((to - from) * n) / knots;
      // At the ends of a note there is only one side to look at, so it looks twice as far.
      const reach = CALM_SEC + Math.max(0, CALM_SEC - Math.min(sec - from, to - sec));
      heights[n] = lean(sung, at, trust, k, last, sec, reach, middle);
    }

    // Each note's line goes on a little past its ends, where it gives way to the next one's.
    const before = e === 0 ? 0 : Math.min(STEP_SEC, (to - from) / 4, (from - edges[e - 1]!) / 4);
    const after =
      e + 2 === edges.length ? 0 : Math.min(STEP_SEC, (to - from) / 4, (edges[e + 2]! - to) / 4);
    let i = k;
    while (i > 0 && at[i - 1]! > from - before) i -= 1;
    for (; i < count && at[i]! <= to + after; i += 1) {
      const place = Math.min(knots, Math.max(0, ((at[i]! - from) / (to - from || 1)) * knots));
      const n = Math.min(knots - 1, Math.floor(place));
      const height = heights[n]! + (heights[n + 1]! - heights[n]!) * (place - n);
      const w = fade(at[i]! - from, before) * fade(to - at[i]!, after);
      line[i] = line[i]! + w * height;
      share[i] = share[i]! + w;
    }
    k = last - 1;
  }
  for (let i = 0; i < count; i += 1) line[i] = share[i]! > 1e-9 ? line[i]! / share[i]! : sung[i]!;
  return line;
}

/** How much each period has to say about a note: less where the voice is arriving or leaving. */
function trustOf(
  at: Float64Array,
  length: Float64Array,
  from: number,
  to: number,
  arrives: boolean,
  leaves: boolean,
): Float64Array {
  const way = Math.min(ARRIVING_SEC, (to - from) / 4);
  return length.map((long, k) => {
    const before = arrives ? (at[k]! - from) / way : 1;
    const after = leaves ? (to - at[k]!) / way : 1;
    return long * Math.min(1, Math.max(0.02, Math.min(before, after)));
  });
}

/** 0 at `reach` before a moment, 1 at `reach` after it, a half at the moment itself. */
function fade(past: number, reach: number): number {
  if (past >= reach) return 1;
  if (past <= -reach) return reach === 0 && past === 0 ? 1 : 0;
  return 0.5 + 0.5 * Math.sin((Math.PI * past) / (2 * reach));
}

function middleNote(sung: Float64Array, from: number, to: number): number {
  const sorted = sung.slice(from, to).sort();
  return sorted[sorted.length >> 1]!;
}

/** The first of the rising values from `from` up to `to` that is more than `value`. */
function firstAfter(values: Float64Array, value: number, from: number, to: number): number {
  let low = from;
  let high = to;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle]! > value) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** The height at a moment of the straight line that fits what is sung around it best. */
function lean(
  sung: Float64Array,
  at: Float64Array,
  trust: Float64Array,
  first: number,
  last: number,
  sec: number,
  reach: number,
  middle: number,
): number {
  let w0 = 0;
  let w1 = 0;
  let w2 = 0;
  let y0 = 0;
  let y1 = 0;
  for (let i = firstAfter(at, sec - reach, first, last); i < last; i += 1) {
    const x = (at[i]! - sec) / reach;
    if (x >= 1) break;
    if (x <= -1) continue;
    const w = trust[i]! * (0.5 + 0.5 * Math.cos(Math.PI * x));
    const y = Math.min(SLIP, Math.max(-SLIP, sung[i]! - middle));
    w0 += w;
    w1 += w * x;
    w2 += w * x * x;
    y0 += w * y;
    y1 += w * x * y;
  }
  if (w0 <= 0) return middle;
  const mean = y0 / w0;
  const centre = w1 / w0;
  const width = w2 / w0 - centre * centre;
  // Too little to tell a slope from a wobble: a flat line.
  const slope = (y1 / w0 - centre * mean) / (width + LEVEL);
  return middle + mean - slope * centre;
}

/** The mean of some values without what `wobble` does to them, which need not be over a whole number of swings. */
function middleOf(
  value: (k: number) => number,
  wobble: (k: number) => number,
  weight: (k: number) => number,
  from: number,
  to: number,
): number {
  let all = 0;
  let sumV = 0;
  let sumW = 0;
  let sumVW = 0;
  let sumWW = 0;
  for (let k = from; k < to; k += 1) {
    const g = weight(k);
    const v = value(k);
    const w = wobble(k);
    all += g;
    sumV += g * v;
    sumW += g * w;
    sumVW += g * v * w;
    sumWW += g * w * w;
  }
  if (all === 0) return 0;
  const width = sumWW - (sumW * sumW) / all;
  const share = width > 1e-6 * all ? (sumVW - (sumV * sumW) / all) / width : 0;
  return (sumV - share * sumW) / all;
}

/**
 * Puts every part of a run on its goal: the middle of the note exactly there,
 * slips and drift taken out over about `overSec`, and a glide from each part to
 * the next. `calm` is the notes without their wobble, to tell where a middle is.
 * Parts without a goal move as `free` says. Returns how far each period has to go.
 */
export function placeParts(
  { at, length }: SungRun,
  notes: Float64Array,
  calm: Float64Array,
  parts: readonly Part[],
  overSec: number,
  glideSec: number,
  free: (from: number, to: number) => Float64Array,
): Float64Array {
  const count = notes.length;
  const by = new Float64Array(count);
  const share = new Float64Array(count);
  parts.forEach(({ fromSec, toSec, goal }, p) => {
    let from = 0;
    while (from < count - 1 && at[from]! < fromSec) from += 1;
    let to = from + 1;
    while (to < count && at[to]! < toSec) to += 1;
    const long = toSec - fromSec;
    const beside = (n: number): number => {
      const other = parts[n];
      return other ? Math.min(glideSec, long / 4, (other.toSec - other.fromSec) / 4) : 0;
    };
    const before = beside(p - 1);
    const after = beside(p + 1);

    let move: Float64Array;
    if (goal === null) {
      move = free(from, to);
    } else {
      const off = notes.map((note) => goal - note);
      const trust = trustOf(at, length, fromSec, toSec, p > 0, p < parts.length - 1);
      move = evenOut(off, length, overSec, from, to, trust);
      // However short it is, and whatever leaked in at its ends: its middle is on the note.
      const edge = Math.max(before, after, Math.min(MIDDLE_SEC, long / 4));
      const miss = middleOf(
        (k) => notes[k]! + move[k]! - goal,
        (k) => notes[k]! - calm[k]!,
        (k) => (at[k]! >= fromSec + edge && at[k]! <= toSec - edge ? length[k]! : 0),
        from,
        to,
      );
      for (let k = from; k < to; k += 1) move[k] = move[k]! - miss;
    }

    let k = from;
    while (k > 0 && at[k - 1]! > fromSec - before) k -= 1;
    for (; k < count && at[k]! < toSec + after; k += 1) {
      const w =
        (p === 0 ? 1 : fade(at[k]! - fromSec, before)) *
        (p === parts.length - 1 ? 1 : fade(toSec - at[k]!, after));
      by[k] = by[k]! + w * move[Math.min(to - 1, Math.max(from, k))]!;
      share[k] = share[k]! + w;
    }
  });
  return by.map((x, k) => (share[k]! > 1e-9 ? x / share[k]! : x));
}
