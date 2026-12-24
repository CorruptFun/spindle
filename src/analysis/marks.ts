import type { Steps } from './steps';

/** One place in every period of a voice, always the same one. */
export interface Marks {
  /** In samples, between them too. Rising. */
  readonly at: Float64Array;
  /** How alike the sound around each mark and the next one is, 0..1. */
  readonly alike: Float32Array;
}

/** How far a period may differ from the one the pitch promises. */
const SEARCH = 0.15;
/** Periods on each side that agree on where in the period the marks belong. */
const AGREE = 12;
/** Periods that are looked for before letting go of the thread. */
const AT_ONCE = 64;
/** The most the marks drift towards that place, as a share of a period for each period. */
const DRIFT = 0.01;

/**
 * Marks a voice once per period from sample `from` to sample `to`.
 *
 * It starts where the voice is loudest and steps outwards, each time to the
 * place that looks most like the last one. All marks are then moved together
 * onto the loudest moment of the period, just after the throat closes: a cut
 * between two marks falls where the voice is quietest, and the ring of the
 * mouth after each pulse stays whole.
 */
export function* findMarks(
  voice: Float32Array,
  from: number,
  to: number,
  start: number,
  periodAt: (sample: number) => number,
  shortestReach: number,
): Steps<Marks> {
  const after = yield* walk(voice, start, 1, to, periodAt, shortestReach);
  const before = yield* walk(voice, start, -1, from, periodAt, shortestReach);
  const at = Float64Array.from([...before.at.reverse(), start, ...after.at]);
  const alike = Float32Array.from([...before.alike.reverse(), ...after.alike, 1]);
  yield* centre(voice, at, before.at.length);

  let first = 0;
  let end = at.length;
  while (first < end && at[first]! < from) first += 1;
  while (end > first && at[end - 1]! > to) end -= 1;
  return { at: at.slice(first, end), alike: alike.slice(first, end) };
}

interface Walk {
  readonly at: number[];
  readonly alike: number[];
}

/** One period at a time from `start`, until just past `limit`. */
function* walk(
  voice: Float32Array,
  start: number,
  direction: 1 | -1,
  limit: number,
  periodAt: (sample: number) => number,
  shortestReach: number,
): Steps<Walk> {
  const found: Walk = { at: [], alike: [] };
  const room = { around: new Float64Array(0), weight: new Float64Array(0) };
  let mark = start;
  while (direction * (limit - mark) > 0) {
    const guess = periodAt(mark);
    const period = periodAt(mark + (direction * guess) / 2);
    const step = nextPeriod(voice, Math.round(mark), direction, period, shortestReach, room);
    mark += direction * step.length;
    if (mark < 0 || mark > voice.length - 1) break;
    found.at.push(mark);
    found.alike.push(step.alike);
    if (found.at.length % AT_ONCE === 0) yield;
  }
  return found;
}

/** How far it is from one period to the next: where the sound looks most like it did here. */
function nextPeriod(
  voice: Float32Array,
  here: number,
  direction: 1 | -1,
  period: number,
  shortestReach: number,
  /** Used again for every period: there are thousands of them. */
  room: { around: Float64Array; weight: Float64Array },
): { length: number; alike: number } {
  const reach = Math.round(Math.max(period, shortestReach));
  const least = Math.max(2, Math.floor(period * (1 - SEARCH)) - 1);
  const most = Math.ceil(period * (1 + SEARCH)) + 1;
  const score = new Float64Array(most - least + 1);

  // The sound here, weighted once; the sound there is compared with it as it is.
  if (room.around.length <= 2 * reach) {
    room.around = new Float64Array(4 * reach + 1);
    room.weight = new Float64Array(4 * reach + 1);
  }
  const { around, weight } = room;
  let own = 1e-12;
  for (let i = 0; i <= 2 * reach; i += 1) {
    const x = voice[here - reach + i] ?? 0;
    weight[i] = bell(i - reach, reach);
    around[i] = weight[i]! * x;
    own += around[i]! * x;
  }
  let best = -1;
  for (let l = 0; l < score.length; l += 1) {
    const there = here - reach + direction * (least + l);
    let same = 0;
    let other = 1e-12;
    for (let i = 0; i <= 2 * reach; i += 1) {
      const y = voice[there + i] ?? 0;
      same += around[i]! * y;
      other += weight[i]! * y * y;
    }
    const off = (least + l - period) / (SEARCH * period);
    score[l] = same / Math.sqrt(own * other) - 0.03 * off * off;
    if (l > 0 && l < score.length - 1 && (best < 0 || score[l]! > score[best]!)) best = l;
  }

  const a = score[best - 1]!;
  const b = score[best]!;
  const c = score[best + 1]!;
  const bend = a - 2 * b + c;
  // No peak within reach: trust the pitch.
  if (b < a || b < c || bend >= 0) return { length: period, alike: Math.max(0, b) };
  return { length: least + best + (0.5 * (a - c)) / bend, alike: Math.min(1, Math.max(0, b)) };
}

function bell(i: number, reach: number): number {
  return 0.5 + 0.5 * Math.cos((Math.PI * i) / (reach + 1));
}

/** Moves the marks onto the loudest moment of the period, slowly enough not to be heard as pitch. */
function* centre(voice: Float32Array, at: Float64Array, start: number): Steps<void> {
  const count = at.length;
  if (count < 3) return;
  const period = (k: number): number =>
    k === 0
      ? at[1]! - at[0]!
      : k === count - 1
        ? at[k]! - at[k - 1]!
        : (at[k + 1]! - at[k - 1]!) / 2;

  // Where the energy lies in each period, as a point on a circle: the closer to the rim, the
  // more of it is in one place.
  const re = new Float64Array(count);
  const im = new Float64Array(count);
  for (let k = 0; k < count; k += 1) {
    const length = period(k);
    const from = Math.ceil(at[k]! - length);
    const to = Math.floor(at[k]! + length);
    let all = 1e-12;
    for (let i = from; i <= to; i += 1) {
      const x = voice[i] ?? 0;
      const angle = (2 * Math.PI * (i - at[k]!)) / length;
      const energy = (0.5 + 0.5 * Math.cos(angle / 2)) * x * x;
      re[k] = re[k]! + energy * Math.cos(angle);
      im[k] = im[k]! + energy * Math.sin(angle);
      all += energy;
    }
    re[k] = re[k]! / all;
    im[k] = im[k]! / all;
    if (k % AT_ONCE === AT_ONCE - 1) yield;
  }

  const wanted = new Float64Array(count);
  const sure = new Float64Array(count);
  for (let k = 0; k < count; k += 1) {
    let x = 0;
    let y = 0;
    let weight = 0;
    for (let n = Math.max(0, k - AGREE); n <= Math.min(count - 1, k + AGREE); n += 1) {
      const w = bell(n - k, AGREE);
      x += w * re[n]!;
      y += w * im[n]!;
      weight += w;
    }
    wanted[k] = Math.atan2(y, x) / (2 * Math.PI);
    sure[k] = Math.min(1, Math.hypot(x, y) / weight / 0.3);
  }

  const shift = new Float64Array(count);
  shift[start] = wanted[start]!;
  const follow = (k: number, from: number): void => {
    const offset = wanted[k]! - shift[from]!;
    const nearest = offset - Math.round(offset);
    const most = DRIFT * sure[k]! * sure[k]!;
    shift[k] = shift[from]! + Math.min(most, Math.max(-most, nearest));
  };
  for (let k = start + 1; k < count; k += 1) follow(k, k - 1);
  for (let k = start - 1; k >= 0; k -= 1) follow(k, k + 1);
  const lengths = Float64Array.from(at, (_, k) => period(k));
  for (let k = 0; k < count; k += 1) at[k] = at[k]! + shift[k]! * lengths[k]!;
}
