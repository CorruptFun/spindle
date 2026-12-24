/**
 * Where a loop ends and begins again. Going round, its end is followed by its
 * beginning, as they never were in the recording. What was recorded on either
 * side of the loop covers that up: what led up to the beginning, or what
 * followed the end, whichever there is something to be heard in.
 *
 * All of it works on samples in the order they will be heard, except heldPart
 * and isKinked, which look at the recording.
 */
type Samples = readonly Float32Array[];

/** A stretch of a recording, in samples. */
export interface Part {
  readonly from: number;
  readonly frames: number;
}

/** The end of a loop goes over into what leads up to its beginning in this time. */
const SEAM_SEC = 0.012;
/** An end may be moved this far to where it goes round better: one wave of a very low note. */
const REACH_SEC = 0.012;
/** It has to be this much better, out of 1. */
const LEAST_GAIN = 0.05;
/** What follows the end is heard under the beginning for this long at most, while that rises. */
const REST_SEC = 0.05;
/** With nothing to go over into, and at the edge of a recording, this is all the time there is. */
const EDGE_SEC = 0.002;
/** Two waves that go against each other are only lifted so far: there may be next to nothing left of them. */
const MOST_AGAINST = -0.95;
/** How long a level is listened to around a moment. */
const LISTEN_SEC = 0.006;
/** How much of a recording on either side of its part a loop has use for. */
export const LOOP_MARGIN_SEC = REACH_SEC + SEAM_SEC + REST_SEC;

/** Both sides together. */
function powerOf(channels: Samples, from: number, to: number): number {
  let sum = 0;
  for (const samples of channels) {
    for (let i = Math.max(0, from); i < Math.min(to, samples.length); i += 1) {
      sum += samples[i]! * samples[i]!;
    }
  }
  return sum / Math.max(1, to - from);
}

/** How alike two stretches are, from 1 through 0 to -1 for the opposite. */
function likeness(a: Samples, atA: number, b: Samples, atB: number, frames: number): number {
  let [both, first, second] = [0, 0, 0];
  for (const [c, samples] of a.entries()) {
    const other = b[c]!;
    for (let i = 0; i < frames; i += 1) {
      const x = samples[atA + i] ?? 0;
      const y = other[atB + i] ?? 0;
      both += x * y;
      first += x * x;
      second += y * y;
    }
  }
  return first > 0 && second > 0 ? both / Math.sqrt(first * second) : 0;
}

/** Loudness is followed this closely to tell a held sound from its silent ends. */
const HOP_SEC = 0.01;
const FEWEST_HOPS = 12;
/** A sound that is held stays within this much of its usual level: 8 dB up, 12 dB down. */
const MOST_UP = 2.5;
const MOST_DOWN = 0.25;
/** Softer than half its usual level it is on its way in or out, and past that once it is this loud. */
const LOUD = 0.5;
const THERE = 0.8;
/** Hops: a beginning this short is left as it is, an end may take this long to die away, */
const SHORT_START = 3;
const LONGEST_FADE = 30;
/** and be silent for this long after it, as soundEnd leaves it. A longer pause is wanted. */
const LONGEST_REST = 8;

/**
 * The part of a recording that had best go round, when `part` was asked for. A
 * sound that is held, a hum or the rain, goes round without the silence that
 * was recorded at its ends, and leaves a little of itself on one side to go
 * over into. Anything with a rhythm has its pauses for a reason and stays as it
 * is, and so does a pause that is longer than it takes to stop a recording.
 */
export function heldPart(
  channels: Samples,
  sampleRate: number,
  part: Part,
  reverse: boolean,
): Part {
  const length = channels[0]?.length ?? 0;
  const { from } = part;
  const end = Math.min(length, from + part.frames);
  const hop = Math.max(1, Math.round(HOP_SEC * sampleRate));
  const count = Math.floor((end - from) / hop) - 1;
  if (count < FEWEST_HOPS) return part;
  const levels = Array.from({ length: count }, (_, k) =>
    Math.sqrt(powerOf(channels, from + k * hop, from + (k + 2) * hop)),
  );
  const sorted = levels.slice().sort((a, b) => a - b);
  const usual = sorted[count >> 1]!;
  if (usual === 0 || sorted[count - 1]! > MOST_UP * usual) return part;
  let first = levels.findIndex((level) => level >= LOUD * usual);
  let last = count - 1;
  while (last > first && levels[last]! < LOUD * usual) last -= 1;
  if (levels.slice(first, last + 1).some((level) => level < MOST_DOWN * usual)) return part;

  const silence = Math.max(0.03 * usual, 1.5 * sorted[0]!);
  /** Whether what lies at an end is only what it takes to begin or stop a recording. */
  const isLeftOver = (ends: readonly number[]): boolean =>
    ends.length <= LONGEST_FADE + LONGEST_REST &&
    ends.filter((level) => level < silence).length <= LONGEST_REST;
  const spare = Math.round(SEAM_SEC * sampleRate) + hop;
  const isLoud = (at: number, frames: number): boolean =>
    powerOf(channels, at, at + frames) >= (THERE * usual) ** 2;
  let start = from;
  let stop = end;
  // Backwards the beginning is the end, which has to be loud up to the last.
  const isIn = reverse ? first === 0 && isLoud(from - spare, spare) : first <= SHORT_START;
  if (!isIn && isLeftOver(levels.slice(0, first))) {
    while (first < last && levels[first]! < THERE * usual) first += 1;
    start = from + (first + 1) * hop;
  } else if (!reverse && first === 0 && from < spare) {
    // It was going on already when the recording began.
    start = spare;
  }
  if (last < count - 1) {
    if (isLeftOver(levels.slice(last + 1))) {
      while (last > first && levels[last]! < THERE * usual) last -= 1;
      stop = from + Math.round((last + 0.5) * hop) - spare;
    }
  } else if (reverse) {
    stop = Math.min(stop, length - spare);
  } else if (!isLoud(start - spare, spare)) {
    // It was still going on when the recording ended.
    stop = Math.min(stop, length - Math.round(REST_SEC * sampleRate));
  }
  return { from: start, frames: stop - start };
}

/** Whether a whole recording would be heard to jump if it went round: its end does not lead into its beginning. */
export function isKinked(channels: Samples, sampleRate: number): boolean {
  const near = Math.round(0.005 * sampleRate);
  return channels.some((samples) => {
    const last = samples.length - 1;
    if (last < 2 * near) return false;
    const bend = (a: number, b: number, c: number): number => Math.abs(a - 2 * b + c);
    let usual = 0;
    for (let i = 1; i < near; i += 1) {
      const j = last - i;
      usual = Math.max(
        usual,
        bend(samples[i - 1]!, samples[i]!, samples[i + 1]!),
        bend(samples[j - 1]!, samples[j]!, samples[j + 1]!),
      );
    }
    const here = Math.max(
      bend(samples[last - 1]!, samples[last]!, samples[0]!),
      bend(samples[last]!, samples[0]!, samples[1]!),
    );
    return here > 2 * usual + 1e-4;
  });
}

/**
 * With nothing recorded on either side there is only the jump to take out, if
 * there is one. The end is bent towards the beginning, or fades out before a
 * beginning that comes out of silence. The beginning stays as it was.
 */
export function meetEnds(channels: Samples, sampleRate: number): void {
  const edge = Math.min(Math.round(EDGE_SEC * sampleRate), channels[0]!.length >> 2);
  if (edge < 1) return;
  for (const samples of channels) {
    const last = samples.length - 1;
    let usual = 0;
    for (let i = 1; i <= edge; i += 1) {
      const [a, b] = [samples[i]! - samples[i - 1]!, samples[last - i + 1]! - samples[last - i]!];
      usual = Math.max(usual, Math.abs(a), Math.abs(b));
    }
    const jump = samples[0]! - samples[last]!;
    if (Math.abs(jump) <= 1.5 * usual + 1e-4) continue;
    const soft = powerOf([samples], 0, edge) < 0.1 * powerOf([samples], last - edge, last);
    for (let i = 0; i < edge; i += 1) {
      const share = 0.5 - 0.5 * Math.cos((Math.PI * (i + 1)) / edge);
      const at = last - edge + 1 + i;
      samples[at] = soft ? samples[at]! * (1 - share) : samples[at]! + jump * share;
    }
  }
}

/** Whether what leads up to a beginning is loud enough for the end to go over into it. */
function isLedUpTo(
  lead: Samples,
  loop: { readonly channels: Samples; readonly from: number; readonly to: number },
  sampleRate: number,
): boolean {
  const { channels, from, to } = loop;
  const there = lead[0]!.length;
  const seam = Math.min(Math.round(SEAM_SEC * sampleRate), there, (to - from) >> 2);
  if (seam < EDGE_SEC * sampleRate) return false;
  const ends = powerOf(channels, to - seam, to);
  let begins = 0;
  for (let at = from; at < from + 4 * seam; at += seam) {
    begins = Math.max(begins, powerOf(channels, at, Math.min(to, at + seam)));
  }
  return powerOf(lead, there - seam, there) >= 0.5 * Math.min(ends, begins);
}

/**
 * How long one round of a loop had best be, close to `frames`: where the waves
 * at its end are in step with those at its beginning, a held note goes round as
 * if it had never been cut.
 */
export function bestRound(channels: Samples, { from, frames }: Part, sampleRate: number): number {
  const seconds = (sec: number): number => Math.round(sec * sampleRate);
  const reach = Math.min(seconds(REACH_SEC), frames >> 3);
  const longest = Math.min(frames + reach, channels[0]!.length - from);
  const lead = channels.map((samples) => samples.subarray(0, from));
  let seam = Math.min(seconds(SEAM_SEC), from, frames >> 2);
  let at = from - seam;
  if (!isLedUpTo(lead, { channels, from, to: from + frames }, sampleRate)) {
    // Where the beginning has risen, against what follows the end.
    seam = Math.min(seconds(SEAM_SEC), frames >> 2);
    const most = powerOf(channels, from, from + seconds(REST_SEC));
    at = from;
    const last = from + seconds(REST_SEC) - seam;
    while (at < last && powerOf(channels, at, at + (seam >> 2)) < 0.5 * most) at += seam >> 2;
    if (longest + at + seam > channels[0]!.length) return frames;
  }
  if (seam < 32) return frames;
  // In a pause there is nothing to be in step with, only the noise of the room.
  const ends = powerOf(channels, at + frames, at + frames + seam);
  if (ends < 1e-3 * powerOf(channels, from, from + frames)) return frames;
  const alikeAt = (round: number): number => likeness(channels, at + round, channels, at, seam);
  let best = frames;
  let most = alikeAt(frames) + LEAST_GAIN;
  for (let round = frames - reach; round <= longest; round += 1) {
    // Of two that are as good, the nearer one.
    const alike = alikeAt(round) - (0.05 * Math.abs(round - frames)) / reach;
    if (alike > most) [best, most] = [round, alike];
  }
  return best;
}

/**
 * Have a loop go round without a gap or a click. `lead` is what came before its
 * beginning in the recording, and `rest` what followed its end. Either may be
 * silent, or nothing at all.
 */
export function joinEnds(loop: Samples, lead: Samples, rest: Samples, sampleRate: number): void {
  const frames = loop[0]!.length;
  if (isLedUpTo(lead, { channels: loop, from: 0, to: frames }, sampleRate)) {
    goOverInto(loop, lead, sampleRate);
  } else if (rest[0]!.length >= EDGE_SEC * sampleRate) {
    ringOut(loop, lead, rest, sampleRate);
  } else {
    meetEnds(loop, sampleRate);
  }
}

/** The last moments go over into what came before the beginning, which then follows on as it did in the recording. */
function goOverInto(loop: Samples, lead: Samples, sampleRate: number): void {
  const frames = loop[0]!.length;
  const there = lead[0]!.length;
  const seam = Math.min(Math.round(SEAM_SEC * sampleRate), there, frames >> 2);
  // Waves in step add up to more than waves that have nothing to do with each other, and those
  // that go against each other to less.
  const together = Math.max(MOST_AGAINST, likeness(loop, frames - seam, lead, there - seam, seam));
  for (const [c, samples] of loop.entries()) {
    const before = lead[c]!;
    for (let i = 0; i < seam; i += 1) {
      const angle = ((i + 1) / seam) * (Math.PI / 2);
      const [out, into] = [Math.cos(angle), Math.sin(angle)];
      const even = 1 / Math.sqrt(1 + 2 * together * out * into);
      const at = frames - seam + i;
      samples[at] = even * (out * samples[at]! + into * before[there - seam + i]!);
    }
  }
}

/**
 * The beginning comes out of silence, or nearly, and is left as it is. What
 * followed the end goes on under it, less and less as it rises, so that the two
 * together stay as loud as the end was.
 */
function ringOut(loop: Samples, lead: Samples, rest: Samples, sampleRate: number): void {
  const frames = loop[0]!.length;
  const half = Math.max(1, Math.round((LISTEN_SEC * sampleRate) / 2));
  const seam = Math.min(Math.round(SEAM_SEC * sampleRate), frames >> 2);
  const longest = Math.min(rest[0]!.length, Math.round(REST_SEC * sampleRate), frames >> 2);
  const ends = powerOf(loop, frames - seam, frames);

  // Counted from the seam: the end with what followed it, and the beginning with what led up to it.
  const goesOn = (c: number, i: number): number =>
    (i < 0 ? loop[c]![frames + i] : rest[c]![i]) ?? 0;
  const before = lead.map((samples) => samples.slice(Math.max(0, samples.length - seam)));
  const there = before[0]!.length;
  for (const samples of before) {
    for (let i = 0; i < there; i += 1) {
      samples[i] = samples[i]! * Math.sin(((Math.PI / 2) * (i + 1)) / there);
    }
  }
  // Where the recording itself begins with the loop, it has to come in quickly.
  const edge = there === 0 ? Math.round(EDGE_SEC * sampleRate) : 0;
  const begins = (c: number, i: number): number => {
    if (i < 0) return before[c]![there + i] ?? 0;
    return (loop[c]![i] ?? 0) * (i < edge ? Math.sin(((Math.PI / 2) * i) / edge) : 1);
  };
  /** The power around every moment from the seam's first on. */
  const follow = (sound: (c: number, i: number) => number): Float64Array => {
    const at = (i: number): number => loop.reduce((sum, _, c) => sum + sound(c, i) ** 2, 0);
    let sum = 0;
    for (let i = -seam - half; i < half - seam; i += 1) sum += at(i);
    return Float64Array.from({ length: seam + longest }, (_, n) => {
      const here = Math.max(0, sum) / (2 * half);
      sum += at(n - seam + half) - at(n - seam - half);
      return here;
    });
  };

  // Something new after the end, the next beat most likely, does not belong here.
  const fresh = follow(goesOn).findIndex((power, n) => n >= seam && power > 4 * ends);
  const most = fresh < 0 ? longest : Math.max(half >> 1, fresh - seam);
  const levels = follow(begins).map((power) => (ends > 0 ? Math.sqrt(power / ends) : 1));
  const risen = Math.max(0, levels.findIndex((level) => level > 0.7) - seam);
  const both = Math.min(seam, longest - risen);
  const alike = both > 0 ? likeness(rest, risen, loop, risen, both) : 0;
  const together = Math.max(0, alike);
  // Where the two go against each other they would all but cancel out for a moment.
  const against = Math.max(MOST_AGAINST, Math.min(0, alike));
  let level = 0;
  const rising = levels.map((here) => (level = Math.min(1, Math.max(level, here))));
  const wanted = rising.map(
    (here) => Math.sqrt(1 - here * here * (1 - together * together)) - together * here,
  );
  const made = loop.map(() => new Float32Array(seam + most));
  // Evened out over a moment: it would break off at the end, where the beginning has all but risen.
  let sum = 0;
  for (let n = -half; n < half; n += 1) sum += wanted[Math.max(0, n)]!;
  for (let n = 0; n < seam + most; n += 1) {
    const i = n - seam;
    const share = (sum / (2 * half)) * (i < 0 ? 1 : Math.cos(((Math.PI / 2) * i) / most));
    sum += (wanted[n + half] ?? 0) - wanted[Math.max(0, n - half)]!;
    const lift = 1 / Math.sqrt(1 + 2 * against * share * rising[n]!);
    for (let c = 0; c < loop.length; c += 1) {
      made[c]![n] = lift * (begins(c, i) + share * goesOn(c, i));
    }
  }
  loop.forEach((samples, c) => {
    samples.set(made[c]!.subarray(0, seam), frames - seam);
    samples.set(made[c]!.subarray(seam), 0);
  });
}
