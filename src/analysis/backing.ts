import { createRng } from '@/synth/rng';
import { followNotes } from './note-path';
import { layPeriods, readersFor } from './overlap-add';
import { placeParts, type Part } from './pitch-plan';
import type { Steps } from './steps';
import type { SungVoice } from './sung-voice';
import { FARTHEST, MOST_MOVED, NOTE_PRICE_SEC, ratiosOf, type RunPlan } from './tune';

/** A voice added to a recorded one, made out of it. */
export interface BackingPart {
  /** Steps of the scale above or below what is sung. 0 sings the same again. */
  readonly steps: number;
  readonly gain: number;
  /** -1 left, 0 in the middle, 1 right. */
  readonly pan: number;
  /** What makes it a little different from the others, and the same every time. */
  readonly seed: number;
}

export interface BackingSettings {
  readonly parts: readonly BackingPart[];
  /** The notes there are to sing, 0 (C) to 11 (B). Null for all twelve. */
  readonly notes: readonly number[] | null;
}

/** How somebody singing along differs from the one they follow. */
interface Manner {
  /** They come in this much later, give or take a little from one breath to the next, in seconds. */
  readonly late: number;
  readonly give: number;
  /** They wander this far from the note, in semitones. */
  readonly stray: number;
  /** How much of the lead's wavering they have. */
  readonly wobble: number;
  /** How different their mouth is, in semitones. */
  readonly mouth: number;
  /** How loud breath and consonants are. All of them at once would hiss and clatter. */
  readonly breath: number;
}

const DOUBLE: Manner = {
  late: 0.024,
  give: 0.007,
  stray: 0.09,
  wobble: 0.6,
  mouth: 0.5,
  breath: 0.5,
};
const HARMONY: Manner = {
  late: 0.013,
  give: 0.006,
  stray: 0.03,
  wobble: 0.7,
  mouth: 0.3,
  breath: 0.35,
};
/** How much the mouth goes along for each semitone of a harmony: high voices come from smaller people. */
const MOUTH_PER_NOTE = 0.08;
const MOST_MOUTH = 1;
/** A harmony is on its note after this long, and takes this long from one to the next. */
const SPEED_SEC = 0.055;
const GLIDE_SEC = 0.03;
/** Cents that a breath may be out of tune to end in step with what comes after it. */
const MOST_BEND = 2;
/** Breath and consonants belong to the singing up to this far from it, and are gone a little later. */
const NEAR_SEC = 0.15;
const GONE_SEC = 0.21;
const FADE_SEC = 0.015;
/** Between two breaths a voice may be this much faster or slower to change how late it is. */
const MOST_HURRY = 0.15;
/** Samples that are mixed before letting go of the thread. */
const AT_ONCE = 65_536;

/**
 * Adds voices to a voice. `lead` is what is heard of the voice itself, `voice`
 * and `plans` what it was made from: the others are made from the recording as
 * well, not from the lead, so nothing is taken apart twice.
 *
 * Returns two channels, as long as the lead, with the lead as loud as it was.
 */
export function* addVoices(
  lead: readonly Float32Array[],
  voice: SungVoice,
  plans: readonly RunPlan[],
  { parts, notes }: BackingSettings,
): Steps<Float32Array[]> {
  const left = lead[0]!.slice();
  yield;
  const right = (lead[1] ?? lead[0]!).slice();
  yield;
  for (const part of parts) {
    if (!(part.gain > 0) || voice.runs.length === 0) continue;
    const manner = part.steps === 0 ? DOUBLE : HARMONY;
    const rng = createRng(part.seed);
    const moves: Float64Array[] = [];
    for (let r = 0; r < plans.length; r += 1) {
      const plan = plans[r]!;
      const wander = wanderer(rng.next, manner.stray);
      const by =
        part.steps === 0
          ? followLead(plan, manner)
          : harmonise(voice, r, plan, part.steps, notes, manner);
      const { at } = voice.runs[r]!;
      moves.push(by.map((x, k) => Math.min(MOST_MOVED, Math.max(-MOST_MOVED, x + wander(at[k]!)))));
      yield;
    }

    const lean = Math.min(MOST_MOUTH, Math.max(-MOST_MOUTH, MOUTH_PER_NOTE * usualOf(moves)));
    const readers = readersFor(lean + manner.mouth * (2 * rng.next() - 1));
    const own = voice.heard.slice();
    yield;
    for (let r = 0; r < plans.length; r += 1) {
      yield* layPeriods(
        [voice.heard],
        [own],
        voice.runs[r]!.marks,
        ratiosOf(moves[r]!),
        voice.sampleRate,
        {
          readers,
          mostBend: MOST_BEND,
        },
      );
    }

    const late = moves.map(() => manner.late + manner.give * (2 * rng.next() - 1));
    const angle = ((part.pan + 1) * Math.PI) / 4;
    yield* mixIn(own, knotsOf(voice, late, manner.breath), [
      [left, part.gain * Math.SQRT2 * Math.cos(angle)],
      [right, part.gain * Math.SQRT2 * Math.sin(angle)],
    ]);
  }
  return [left, right];
}

/** The way of the lead, with less of its wavering. */
function followLead({ notes, calm, by }: RunPlan, { wobble }: Manner): Float64Array {
  return by.map((move, k) => move - (1 - wobble) * (notes[k]! - calm[k]!));
}

/** Onto the notes that lie `steps` of the scale from those the lead sings. */
function harmonise(
  { runs, notes: heard, pitch }: SungVoice,
  r: number,
  { calm, notes, shift, goals }: RunPlan,
  steps: number,
  scale: readonly number[] | null,
  { wobble }: Manner,
): Float64Array {
  const run = runs[r]!;
  const { at, frame, first, end } = run;
  const ladder = Array.from({ length: 128 }, (_, note) => note).filter(
    (note) => !scale?.length || scale.includes(note % 12),
  );
  const parts: { fromSec: number; toSec: number; goal: number }[] = [];
  const add = (fromSec: number, toSec: number, base: number): void => {
    const goal = ladder[Math.min(ladder.length - 1, Math.max(0, nearest(ladder, base) + steps))]!;
    const last = parts[parts.length - 1];
    if (last?.goal === goal) last.toSec = toSec;
    else parts.push({ fromSec, toSec, goal });
  };

  let path: Int16Array | null = null;
  for (const { fromSec, toSec, goal } of goals) {
    if (goal !== null) {
      add(fromSec, toSec, goal);
      continue;
    }
    // Nobody said which note it is, so it is the one nearest to what is heard of the lead.
    path ??= followNotes(
      heard,
      [first, end],
      ladder.map((note) => note - shift),
      NOTE_PRICE_SEC / pitch.hopSec,
      FARTHEST,
    );
    let from = fromSec;
    let now = -1;
    for (let k = 0; k < at.length; k += 1) {
      if (at[k]! < fromSec || at[k]! > toSec) continue;
      const rung = path[frame[k]! - first]!;
      if (now >= 0 && rung !== now) {
        add(from, at[k]!, ladder[now]!);
        from = at[k]!;
      }
      now = rung;
    }
    if (now >= 0) add(from, toSec, ladder[now]!);
  }

  const own = notes.map((note, k) => calm[k]! + wobble * (note - calm[k]!));
  const placed = placeParts(run, own, calm, tidyParts(parts), SPEED_SEC, GLIDE_SEC, () => own);
  return placed.map((move, k) => own[k]! + move - run.sung[k]!);
}

/** Parts that are too short to be a note go to the one before them, or after. */
function tidyParts(parts: readonly Part[]): Part[] {
  const kept: Part[] = [];
  parts.forEach((part) => {
    const last = kept[kept.length - 1];
    if (last && (part.toSec - part.fromSec < 0.04 || last.goal === part.goal)) {
      kept[kept.length - 1] = { ...last, toSec: part.toSec };
    } else if (last && last.toSec - last.fromSec < 0.04) {
      kept[kept.length - 1] = { ...part, fromSec: last.fromSec };
    } else {
      kept.push(part);
    }
  });
  return kept;
}

/** The rung nearest to a note, the lower of two as near. */
function nearest(ladder: readonly number[], note: number): number {
  let best = 0;
  ladder.forEach((rung, n) => {
    if (Math.abs(rung - note) < Math.abs(ladder[best]! - note) - 1e-9) best = n;
  });
  return best;
}

/** How far a voice is from the lead most of the time. */
function usualOf(moves: readonly Float64Array[]): number {
  let sum = 0;
  let count = 0;
  for (const by of moves) {
    for (const x of by) sum += x;
    count += by.length;
  }
  return count > 0 ? sum / count : 0;
}

/** A pitch that is never quite still: a few slow waves on top of each other, and a little beside the note. */
function wanderer(next: () => number, stray: number): (sec: number) => number {
  const beside = 0.35 * stray * (2 * next() - 1);
  const waves = [0.35, 0.8, 1.7].map((hz, n) => ({
    turn: 2 * Math.PI * hz * (0.8 + 0.4 * next()),
    start: 2 * Math.PI * next(),
    size: stray * [0.45, 0.35, 0.2][n]!,
  }));
  return (sec) =>
    waves.reduce((sum, { turn, start, size }) => sum + size * Math.sin(turn * sec + start), beside);
}

/** A moment of the recording: how many samples late it is heard, and how loud. In between it is a straight line. */
interface Knot {
  readonly at: number;
  readonly late: number;
  readonly gain: number;
}

/** Everything that is sung comes whole. What lies between is quieter, and nothing far from it is heard at all. */
function knotsOf(
  { runs, heard, sampleRate }: SungVoice,
  late: readonly number[],
  breath: number,
): Knot[] {
  const lates: number[] = [];
  runs.forEach(({ marks }, r) => {
    const wanted = late[r]! * sampleRate;
    if (r === 0) {
      lates.push(Math.round(wanted));
      return;
    }
    const before = runs[r - 1]!.marks.at;
    const most = MOST_HURRY * (marks.at[0]! - before[before.length - 1]!);
    const was = lates[r - 1]!;
    // Towards where it was, so that it never changes faster than it may.
    lates.push(was + Math.trunc(Math.min(most, Math.max(-most, wanted - was))));
  });

  const [fade, near, gone] = [FADE_SEC, NEAR_SEC, GONE_SEC].map((sec) => sec * sampleRate) as [
    number,
    number,
    number,
  ];
  const away = (distance: number): number => {
    if (distance <= 0) return 1;
    if (distance < fade) return 1 - ((1 - breath) * distance) / fade;
    if (distance < near) return breath;
    return distance < gone ? (breath * (gone - distance)) / (gone - near) : 0;
  };
  const knots: Knot[] = [];
  for (let r = 0; r <= runs.length; r += 1) {
    const before = r > 0 ? runs[r - 1]!.marks.at : null;
    const after = r < runs.length ? runs[r]!.marks.at : null;
    const from = before ? before[before.length - 1]! : 0;
    const to = after ? after[0]! : heard.length;
    const lateFrom = lates[Math.max(0, r - 1)]!;
    const lateTo = lates[Math.min(runs.length - 1, r)]!;
    const bends = [0, fade, near, gone];
    const places = [
      from,
      to,
      ...(before ? bends.map((x) => from + x) : []),
      ...(after ? bends.map((x) => to - x) : []),
    ]
      .filter((at) => at >= from && at <= to)
      .sort((a, b) => a - b);
    for (const at of places) {
      const gain = Math.max(before ? away(at - from) : 0, after ? away(to - at) : 0);
      const share = to > from ? (at - from) / (to - from) : 0;
      knots.push({ at, late: lateFrom + (lateTo - lateFrom) * share, gain });
    }
  }
  return knots;
}

function* mixIn(
  own: Float32Array,
  knots: readonly Knot[],
  into: readonly (readonly [Float32Array, number])[],
): Steps<void> {
  let done = 0;
  for (let k = 0; k + 1 < knots.length; k += 1) {
    const a = knots[k]!;
    const b = knots[k + 1]!;
    const from = a.at + a.late;
    const to = b.at + b.late;
    if (!(to > from) || (a.gain === 0 && b.gain === 0)) continue;
    const speed = (b.at - a.at) / (to - from);
    const slope = (b.gain - a.gain) / (to - from);
    const steady = Math.abs(speed - 1) < 1e-9;
    const end = Math.min(into[0]![0].length, Math.ceil(to));
    for (let n = Math.max(0, Math.ceil(from)); n < end; n += 1) {
      const x = steady ? own[n - a.late]! : between(own, a.at + (n - from) * speed);
      const y = x * (a.gain + slope * (n - from));
      for (const [out, gain] of into) out[n] = out[n]! + gain * y;
    }
    done += to - from;
    if (done > AT_ONCE) {
      done = 0;
      yield;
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
