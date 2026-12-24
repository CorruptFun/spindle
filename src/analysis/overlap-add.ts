import type { Marks } from './marks';
import type { Steps } from './steps';

/** Samples on each side used to read the sound between two samples. */
const TAPS = 8;
/** The stretch over which loudness is compared with the original. */
const LEVEL_SEC = 0.005;
/** From one place to the next, the recording is gone through at most this many periods at a time: two octaves down. */
const MOST_LEFT_OUT = 5;
/** Periods that are laid down before letting go of the thread. */
const AT_ONCE = 48;

export interface LayOptions {
  /** How the periods are read, from `readersFor`. Null for as they were sung. */
  readonly readers?: readonly Reader[] | null;
  /** How far out of tune a run may be so that it ends in step with the untouched sound after it, in cents. */
  readonly mostBend?: number;
}

/**
 * Lays the periods between the first and the last mark down again, each one
 * `ratios` times as fast as it was sung. The first and the last one stay where
 * they are, so what comes before and after joins on.
 */
export function* layPeriods(
  channels: readonly Float32Array[],
  out: readonly Float32Array[],
  { at, alike }: Marks,
  ratios: Float64Array,
  sampleRate: number,
  { readers = null, mostBend = 4 }: LayOptions = {},
): Steps<void> {
  const last = at.length - 1;
  const places = findPlaces(at, ratios, fadesAway(channels, at) ? 0 : mostBend);
  const from = Math.ceil(at[0]!);
  const to = Math.ceil(at[last]!);
  for (const channel of out) channel.fill(0, from, to);

  let source = 0;
  for (let j = 0; j < places.length; j += 1) {
    const place = places[j]!;
    if (j === places.length - 1) source = last;
    else if (j > 0) source = chooseSource(at, alike, place, source, last);
    const mark = at[source]!;
    // The very ends join on to the sound around them, so the change comes over a few periods.
    const steps = Math.min(j, places.length - 1 - j);
    const reader = readers && steps > 0 ? readers[Math.min(readers.length, steps) - 1]! : null;
    const speed = reader?.speed ?? 1;
    // A period fades over its own length, or sooner if the next one comes sooner.
    const before =
      j === 0
        ? 0
        : Math.min(
            place - places[j - 1]!,
            source > 0 ? (mark - at[source - 1]!) / speed : Infinity,
          );
    const after =
      j === places.length - 1
        ? 0
        : Math.min(
            places[j + 1]! - place,
            source < last ? (at[source + 1]! - mark) / speed : Infinity,
          );
    for (let c = 0; c < out.length; c += 1) {
      if (reader) reader.addPeriod(channels[c]!, out[c]!, mark, place, before, after, from, to);
      else addPeriod(channels[c]!, out[c]!, mark, place, before, after, from, to);
    }
    if (j % AT_ONCE === AT_ONCE - 1) yield;
  }
  matchLevel(channels, out, from, to, Math.round(LEVEL_SEC * sampleRate));
}

/** The voice ends so softly that nobody hears how it joins what follows. */
function fadesAway(channels: readonly Float32Array[], at: Float64Array): boolean {
  const last = at.length - 1;
  const power = (from: number, to: number): number => {
    let sum = 0;
    for (const channel of channels) {
      for (let i = Math.ceil(from); i < to; i += 1) sum += channel[i]! * channel[i]!;
    }
    return sum / (to - from);
  };
  return power(at[last - 1]!, at[last]!) < 0.01 * power(at[0]!, at[last]!);
}

/** Where the periods go. The first and the last place are the first and the last mark. */
function findPlaces(at: Float64Array, ratios: Float64Array, bendCents: number): Float64Array {
  let periods = 0;
  for (const ratio of ratios) periods += ratio;
  const whole = Math.max(1, Math.round(periods));
  // Ending in step with the sound that follows takes a whole number of periods. What cannot be
  // had without being heard as out of tune is left to the last period, which is then an odd one.
  const most = 2 ** (bendCents / 1200);
  const bend = Math.min(most, Math.max(1 / most, whole / periods));

  const places = new Float64Array(whole + 1);
  places[0] = at[0]!;
  places[whole] = at[at.length - 1]!;
  let passed = 0;
  let next = 1;
  for (let k = 0; k < ratios.length && next < whole; k += 1) {
    const share = ratios[k]! * bend;
    while (next < whole && next <= passed + share) {
      places[next] = at[k]! + ((next - passed) / share) * (at[k + 1]! - at[k]!);
      next += 1;
    }
    passed += share;
  }
  // Rounding can leave the last few out.
  return next === whole ? places : Float64Array.from([...places.subarray(0, next), places[whole]!]);
}

/**
 * Which period to lay down at a place: the next one, unless that has fallen too
 * far behind or ahead. Then one is left out or used twice, sooner where they
 * are all alike, later in the middle of a consonant.
 */
function chooseSource(
  at: Float64Array,
  alike: Float32Array,
  place: number,
  previous: number,
  last: number,
): number {
  let best = previous;
  let bestCost = Infinity;
  for (let k = previous; k <= Math.min(last, previous + MOST_LEFT_OUT); k += 1) {
    const length = k < last ? at[k + 1]! - at[k]! : at[k]! - at[k - 1]!;
    let cost = Math.abs(place - at[k]!) / length;
    if (k === previous) cost += 1 - alike[k]!;
    for (let skipped = previous + 1; skipped < k; skipped += 1) cost += 1 - alike[skipped]!;
    if (cost < bestCost) {
      bestCost = cost;
      best = k;
    }
  }
  return best;
}

/** Adds the sound around `mark` to the output around `place`, fading in before it and out after it. */
function addPeriod(
  input: Float32Array,
  out: Float32Array,
  mark: number,
  place: number,
  before: number,
  after: number,
  from: number,
  to: number,
): void {
  const offset = mark - place;
  const whole = Math.floor(offset);
  const part = offset - whole;
  // Reads between two samples: a windowed sinc, which is the sample itself when there is no part.
  const taps = new Float64Array(2 * TAPS);
  const sine = Math.sin(Math.PI * part) / Math.PI;
  let sum = 0;
  for (let t = 0; t < taps.length; t += 1) {
    const x = t - TAPS + 1 - part;
    const sign = (t - TAPS + 1) % 2 === 0 ? -1 : 1;
    const sinc = Math.abs(x) < 1e-9 ? 1 : (sign * sine) / x;
    taps[t] = sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / TAPS));
    sum += taps[t]!;
  }
  for (let t = 0; t < taps.length; t += 1) taps[t] = taps[t]! / sum;
  const exact = part < 1e-7;

  const fade = (start: number, end: number, length: number): void => {
    // cos(a + n * step) without calling cos for every sample.
    const step = Math.PI / length;
    const twice = 2 * Math.cos(step);
    let now = Math.cos((start - place) * step);
    let past = Math.cos((start - 1 - place) * step);
    for (let n = start; n < end; n += 1) {
      const gain = 0.5 + 0.5 * now;
      const next = twice * now - past;
      past = now;
      now = next;
      const base = n + whole;
      let x = 0;
      if (exact) {
        x = input[base] ?? 0;
      } else if (base >= TAPS && base + TAPS < input.length) {
        for (let t = 0; t < 2 * TAPS; t += 1) x += taps[t]! * input[base - TAPS + 1 + t]!;
      } else {
        for (let t = 0; t < 2 * TAPS; t += 1) x += taps[t]! * (input[base - TAPS + 1 + t] ?? 0);
      }
      out[n] = out[n]! + gain * x;
    }
  };
  const middle = Math.ceil(place);
  if (before > 0) fade(Math.max(from, Math.ceil(place - before)), Math.min(to, middle), before);
  if (after > 0) {
    fade(Math.max(from, middle), Math.min(to, Math.floor(place + after) + 1), after);
  }
}

/** Periods closer together or further apart change the level a little. This takes the change out. */
function matchLevel(
  channels: readonly Float32Array[],
  out: readonly Float32Array[],
  from: number,
  to: number,
  hop: number,
): void {
  const blocks = Math.floor((to - from) / hop);
  if (blocks < 2) return;
  const wanted = new Float64Array(blocks);
  const got = new Float64Array(blocks);
  for (let c = 0; c < out.length; c += 1) {
    for (let b = 0; b < blocks; b += 1) {
      for (let i = from + b * hop; i < from + (b + 1) * hop; i += 1) {
        const x = channels[c]![i] ?? 0;
        const y = out[c]![i] ?? 0;
        wanted[b] = wanted[b]! + x * x;
        got[b] = got[b]! + y * y;
      }
    }
  }
  const reach = 5;
  const gain = new Float64Array(blocks + 1);
  for (let b = 0; b <= blocks; b += 1) {
    let w = 1e-12;
    let g = 1e-12;
    for (let n = Math.max(0, b - reach); n < Math.min(blocks, b + reach); n += 1) {
      const weight = 1 - Math.abs(n + 0.5 - b) / (reach + 1);
      w += weight * wanted[n]!;
      g += weight * got[n]!;
    }
    gain[b] = Math.min(1.5, Math.max(0.67, Math.sqrt(w / g)));
  }
  // Nothing changes at the joins.
  gain[0] = 1;
  gain[blocks] = 1;
  for (const channel of out) {
    for (let i = from; i < from + blocks * hop; i += 1) {
      const along = (i - from) / hop;
      const b = Math.floor(along);
      channel[i] = channel[i]! * (gain[b]! + (gain[b + 1]! - gain[b]!) * (along - b));
    }
  }
}

/** Places between two samples that a reader knows by heart. What lies between those is a straight line. */
const PHASES = 256;

/** Reads sound faster or slower than it was recorded, at any place, without letting it fold over. */
export class Reader {
  private readonly side: number;
  private readonly table: Float32Array;

  /** Above 1 is faster: everything sounds higher. */
  constructor(readonly speed: number) {
    // Read faster, the top of the sound would go past what there is room for.
    const cut = Math.min(1, 1 / speed);
    this.side = Math.ceil(TAPS / cut);
    const { side } = this;
    this.table = new Float32Array((PHASES + 1) * 2 * side);
    for (let phase = 0; phase <= PHASES; phase += 1) {
      const row = this.table.subarray(phase * 2 * side, (phase + 1) * 2 * side);
      let sum = 0;
      for (let t = 0; t < row.length; t += 1) {
        const x = t - side + 1 - phase / PHASES;
        const angle = Math.PI * cut * x;
        const sinc = Math.abs(angle) < 1e-9 ? 1 : Math.sin(angle) / angle;
        row[t] = Math.abs(x) >= side ? 0 : sinc * (0.5 + 0.5 * Math.cos((Math.PI * x) / side));
        sum += row[t]!;
      }
      for (let t = 0; t < row.length; t += 1) row[t] = row[t]! / sum;
    }
  }

  /** The sound at a place between two samples. */
  at(input: Float32Array, place: number): number {
    const { side, table } = this;
    const whole = Math.floor(place);
    const phase = (place - whole) * PHASES;
    const line = Math.floor(phase);
    const along = phase - line;
    const row = line * 2 * side;
    const next = row + 2 * side;
    const first = whole - side + 1;
    let x = 0;
    if (first >= 0 && first + 2 * side <= input.length) {
      for (let t = 0; t < 2 * side; t += 1) {
        const a = table[row + t]!;
        x += (a + along * (table[next + t]! - a)) * input[first + t]!;
      }
      return x;
    }
    for (let t = 0; t < 2 * side; t += 1) {
      const a = table[row + t]!;
      x += (a + along * (table[next + t]! - a)) * (input[first + t] ?? 0);
    }
    return x;
  }

  addPeriod(
    input: Float32Array,
    out: Float32Array,
    mark: number,
    place: number,
    before: number,
    after: number,
    from: number,
    to: number,
  ): void {
    const { speed } = this;
    const fade = (start: number, end: number, length: number): void => {
      const step = Math.PI / length;
      const twice = 2 * Math.cos(step);
      let now = Math.cos((start - place) * step);
      let past = Math.cos((start - 1 - place) * step);
      for (let n = start; n < end; n += 1) {
        const gain = 0.5 + 0.5 * now;
        const next = twice * now - past;
        past = now;
        now = next;
        out[n] = out[n]! + gain * this.at(input, mark + (n - place) * speed);
      }
    };
    const middle = Math.ceil(place);
    if (before > 0) fade(Math.max(from, Math.ceil(place - before)), Math.min(to, middle), before);
    if (after > 0) {
      fade(Math.max(from, middle), Math.min(to, Math.floor(place + after) + 1), after);
    }
  }
}

/** Readers that make the mouth `semitones` smaller or bigger, a little at first and then all of it. */
export function readersFor(semitones: number): readonly Reader[] | null {
  if (semitones === 0) return null;
  return [0.25, 0.5, 0.75, 1].map((share) => new Reader(2 ** ((share * semitones) / 12)));
}
