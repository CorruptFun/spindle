import type { Marks } from './marks';
import { layPeriods, readersFor, type Reader } from './overlap-add';
import type { Steps } from './steps';
import { hearIn, type SungVoice } from './sung-voice';
import type { RunPlan } from './tune';

/** A recording is worked through in pieces of about this long, so that only a piece is there twice. */
const PIECE_SEC = 8;
/** What is read beyond the ends of a run of the voice, in samples. */
const BEYOND = 64;
/** How far out of tune a run may be so that it ends in step with the sound after it, in cents. */
const MOST_BEND = 4;
/** The same where the pitch was asked for exactly. */
const EXACT_BEND = 1;
/** Added voices may be less so: there are several, against each other. */
const BACKING_BEND = 2;
/** Nobody who is added comes in later than this, in seconds. */
const LATEST_SEC = 0.035;

/** A moment of the recording: how many samples late it is heard, and how loud. In between it is a straight line. */
export interface Knot {
  readonly at: number;
  readonly late: number;
  readonly gain: number;
}

/** What one of the added voices sings, and how it is heard. */
export interface Singer {
  /** How much faster each period of each run comes. */
  readonly ratios: readonly Float64Array[];
  readonly readers: readonly Reader[] | null;
  /** When it is heard, and how loud. */
  readonly knots: readonly Knot[];
  readonly left: number;
  readonly right: number;
}

export interface LayVoicesOptions {
  /** An array as long as the recording that nobody needs any more, for the other side. */
  readonly spare?: Float32Array;
  readonly pieceSec?: number;
}

/**
 * Lays a voice down again as planned, and the voices that are added to it.
 *
 * It does so in the recording itself, `sides`, from its beginning to its end:
 * a long one takes hundreds of megabytes, and every copy is one more. What is
 * still to be read of what has been written over is kept for as long as that
 * takes.
 *
 * Returns `sides`, or both sides of it all when there are others singing along.
 */
export function* layVoices(
  sides: readonly Float32Array[],
  voice: SungVoice,
  plans: readonly RunPlan[],
  formant: number,
  singers: readonly Singer[] | null = null,
  { spare, pieceSec = PIECE_SEC }: LayVoicesOptions = {},
): Steps<Float32Array[]> {
  const { runs, sampleRate, length } = voice;
  const [left, own] = sides as readonly [Float32Array, Float32Array?];
  const right = own ?? (singers ? (spare ?? new Float32Array(length)) : left);
  const readers = readersFor(formant);
  const moves = plans.map(({ by }) => (readers || by.some((x) => x !== 0) ? ratiosOf(by) : null));

  const kept = Math.ceil(LATEST_SEC * sampleRate) + BEYOND;
  /** The end of the piece before as it was, for those who come in late. */
  let before = sides.map(() => new Float32Array(0));
  // Room for one piece, used again for each.
  const rooms = sides.map(() => new Room());
  const soundRoom = new Room();
  let first = 0;
  for (let from = 0; from < length;) {
    let to = Math.min(length, from + Math.round(pieceSec * sampleRate));
    let end = first;
    // Never through a run, nor so soon after it that somebody is still singing it.
    for (; end < runs.length; end += 1) {
      const { at } = runs[end]!.marks;
      if (at[0]! - BEYOND >= to) break;
      to = Math.min(length, Math.max(to, Math.ceil(at[at.length - 1]!) + kept));
    }

    const start = from - before[0]!.length;
    const frames = Math.min(length, to + BEYOND) - start;
    const plain = sides.map((side, c) => {
      const piece = rooms[c]!.of(frames);
      piece.set(before[c]!);
      piece.set(side.subarray(from, start + frames), before[c]!.length);
      return piece;
    });
    yield;
    const written = sides.map((side) => side.subarray(start, start + frames));
    for (let r = first; r < end; r += 1) {
      const ratios = moves[r];
      if (!ratios) continue;
      yield* layPeriods(plain, written, marksFrom(runs[r]!.marks, start), ratios, sampleRate, {
        readers,
        mostBend: plans[r]!.exact ? EXACT_BEND : MOST_BEND,
      });
    }
    if (!own && singers) right.set(left.subarray(from, to), from);

    const heard = hearIn(voice, plain, 0, frames);
    for (const singer of singers ?? []) {
      const sound = soundRoom.of(frames);
      sound.set(heard);
      for (let r = first; r < end; r += 1) {
        const marks = marksFrom(runs[r]!.marks, start);
        yield* layPeriods([heard], [sound], marks, singer.ratios[r]!, sampleRate, {
          readers: singer.readers,
          mostBend: BACKING_BEND,
        });
      }
      mixIn(singer, { sound, start }, left, right, from, to);
      yield;
    }

    const rest = Math.min(kept, to - start);
    before = plain.map((piece) => piece.slice(to - start - rest, to - start));
    first = end;
    from = to;
  }
  return singers ? [left, right] : [...sides];
}

/** Samples that are written over again and again, rather than left behind for later. */
class Room {
  private samples = new Float32Array(0);

  /** The first so many of them, with whatever is in them. */
  of(frames: number): Float32Array {
    if (this.samples.length < frames) this.samples = new Float32Array(frames);
    return this.samples.subarray(0, frames);
  }
}

/** The same marks in a piece of the recording that begins at sample `start`. */
function marksFrom({ at, alike }: Marks, start: number): Marks {
  return { at: at.map((place) => place - start), alike };
}

/** How much faster each period has to come. */
export function ratiosOf(by: Float64Array): Float64Array {
  return by.map((semitones) => 2 ** (semitones / 12));
}

/** Some of a recording: `sound` has it from sample `start` on. */
interface Piece {
  readonly sound: Float32Array;
  readonly start: number;
}

/** Adds what a singer sings to both sides, from one sample to another. */
function mixIn(
  { knots, left: leftGain, right: rightGain }: Singer,
  { sound, start }: Piece,
  left: Float32Array,
  right: Float32Array,
  first: number,
  last: number,
): void {
  for (let k = 0; k + 1 < knots.length; k += 1) {
    const a = knots[k]!;
    const b = knots[k + 1]!;
    const from = a.at + a.late;
    const to = b.at + b.late;
    if (from >= last) return;
    if (!(to > from) || to <= first || (a.gain === 0 && b.gain === 0)) continue;
    const speed = (b.at - a.at) / (to - from);
    const slope = (b.gain - a.gain) / (to - from);
    const steady = Math.abs(speed - 1) < 1e-9;
    const end = Math.min(last, Math.ceil(to));
    for (let n = Math.max(first, Math.ceil(from)); n < end; n += 1) {
      const x = steady
        ? sound[n - a.late - start]!
        : between(sound, a.at - start + (n - from) * speed);
      const y = x * (a.gain + slope * (n - from));
      left[n] = left[n]! + leftGain * y;
      right[n] = right[n]! + rightGain * y;
    }
  }
}

/** Between two samples: a curve through the four around it, which is enough for breath and consonants. */
function between(sound: Float32Array, place: number): number {
  const i = Math.floor(place);
  const t = place - i;
  const a = sound[i - 1] ?? 0;
  const b = sound[i] ?? 0;
  const c = sound[i + 1] ?? 0;
  const d = sound[i + 2] ?? 0;
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}
