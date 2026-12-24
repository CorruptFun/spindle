import { findMarks, type Marks } from './marks';
import { voicedRuns, voiceNotes } from './note-path';
import type { PitchTrack } from './pitch';
import type { Steps } from './steps';
import { lowVoiceSteps, mixOf, voiceBandSteps } from './voice-band';

/** A stretch of voice without a break, marked once in every period. */
export interface SungRun {
  /** Its frames in the pitch track, up to `end`. */
  readonly first: number;
  readonly end: number;
  /** In samples of the recording. */
  readonly marks: Marks;
  /** For every period between two marks: the note sung in it, */
  readonly sung: Float64Array;
  /** when its middle is and how long it lasts, in seconds, */
  readonly at: Float64Array;
  readonly length: Float64Array;
  /** and the frame of the pitch track it belongs to. */
  readonly frame: Int32Array;
}

/** A recording taken apart into what can be tuned. The rest of it has no pitch. */
export interface SungVoice {
  /** Which channels have all of the voice when they are heard together: see hearIn. */
  readonly sides: readonly number[];
  /** In samples. */
  readonly length: number;
  readonly sampleRate: number;
  readonly pitch: PitchTrack;
  /** The pitch as note numbers, 0 where there is none. */
  readonly notes: Float32Array;
  readonly runs: readonly SungRun[];
}

/** Shorter voiced moments are left alone. */
const SHORTEST_RUN_SEC = 0.03;
const FEWEST_PERIODS = 4;
/** Marks at the very ends of a run where the sound does not repeat belong to a consonant. */
const CLEAR = 0.5;
/** Listening to at least this much on each side finds the period of a high note as surely as a low one's. */
const REACH_SEC = 0.003;

/** Null when there is nothing to take apart. */
export function* takeApart(
  channels: readonly Float32Array[],
  sampleRate: number,
  pitch: PitchTrack,
): Steps<SungVoice | null> {
  if (!(sampleRate > 0) || !(pitch.hopSec > 0)) return null;
  const length = channels[0]?.length ?? 0;
  if (length === 0) return null;
  const sides = sidesWithVoice(channels);
  const heard = sides.map((side) => channels[side]!);
  yield;
  const notes = voiceNotes(pitch);
  const band = yield* voiceBandSteps(heard, sampleRate);
  const voice = yield* lowVoiceSteps(band.samples, band.sampleRate, band.samples);
  const hop = pitch.hopSec * band.sampleRate;

  const runs: SungRun[] = [];
  for (const [first, end] of voicedRuns(notes)) {
    if (end - first < 2 || (end - first) * pitch.hopSec < SHORTEST_RUN_SEC) continue;

    const noteAt = (sample: number): number => {
      const place = Math.min(end - 1, Math.max(first, sample / hop));
      const f = Math.min(end - 2, Math.floor(place));
      return notes[f]! + (notes[f + 1]! - notes[f]!) * (place - f);
    };
    const periodAt = (sample: number): number =>
      band.sampleRate / (440 * 2 ** ((noteAt(sample) - 69) / 12));

    let start = first;
    for (let f = first; f < end; f += 1) if (pitch.level[f]! > pitch.level[start]!) start = f;
    const marks = trim(
      yield* findMarks(
        voice,
        Math.max(0, first * hop),
        Math.min(voice.length - 1, (end - 1) * hop),
        Math.min(voice.length - 1, start * hop),
        periodAt,
        REACH_SEC * band.sampleRate,
      ),
    );
    if (marks.at.length <= FEWEST_PERIODS) continue;

    const count = marks.at.length - 1;
    const sung = new Float64Array(count);
    const at = new Float64Array(count);
    const lasts = new Float64Array(count);
    const frame = new Int32Array(count);
    for (let k = 0; k < count; k += 1) {
      const middle = (marks.at[k]! + marks.at[k + 1]!) / 2;
      at[k] = middle / band.sampleRate;
      lasts[k] = (marks.at[k + 1]! - marks.at[k]!) / band.sampleRate;
      frame[k] = Math.min(end - 1, Math.max(first, Math.round(middle / hop)));
      const near = noteAt(middle);
      const exact = 69 - 12 * Math.log2(lasts[k]! * 440);
      sung[k] = Math.min(near + 1, Math.max(near - 1, exact));
    }
    for (let k = 0; k <= count; k += 1) marks.at[k] = marks.at[k]! * band.step;
    spareConsonants(heard, marks);
    runs.push({ first, end, marks, sung, at, length: lasts, frame });
    yield;
  }
  return { sides, length, sampleRate, pitch, notes, runs };
}

/** What has all of the voice, from one sample to another. */
export function hearIn(
  { sides }: Pick<SungVoice, 'sides'>,
  channels: readonly Float32Array[],
  from: number,
  to: number,
): Float32Array {
  return mixOf(
    sides.map((side) => channels[side]!),
    from,
    to,
  );
}

/** Samples that are not numbers would spread; they count as silence from now on. */
export function silenceGaps(channel: Float32Array): void {
  for (let i = 0; i < channel.length; i += 1) if (!Number.isFinite(channel[i])) channel[i] = 0;
}

/** What to listen to: both channels together, unless they cancel out. */
function sidesWithVoice([left, right]: readonly Float32Array[]): readonly number[] {
  if (!left || !right) return [0];
  let leftPower = 0;
  let rightPower = 0;
  let mixPower = 0;
  for (let i = 0; i < left.length; i += 1) {
    const l = left[i]!;
    const r = right[i]!;
    const m = (l + r) / 2;
    leftPower += l * l;
    rightPower += r * r;
    mixPower += m * m;
  }
  if (mixPower >= 0.2 * Math.max(leftPower, rightPower)) return [0, 1];
  return leftPower >= rightPower ? [0] : [1];
}

function trim({ at, alike }: Marks): Marks {
  let first = 0;
  let end = at.length;
  while (end - first > FEWEST_PERIODS && alike[first]! < CLEAR) first += 1;
  while (end - first > FEWEST_PERIODS && alike[end - 2]! < CLEAR) end -= 1;
  return { at: at.slice(first, end), alike: alike.slice(first, end) };
}

/**
 * A consonant inside a voiced stretch is a sudden brightness in one or two
 * periods. They are marked as unlike their neighbours, so that they are the
 * last to be left out or used twice.
 */
function spareConsonants(channels: readonly Float32Array[], { at, alike }: Marks): void {
  // Only as much of it as there are marks, half a period more on each side, and two samples before.
  const start = Math.max(0, Math.floor(at[0]! - (at[1]! - at[0]!)) - 2);
  const last = at.length - 1;
  const sound = mixOf(channels, start, Math.ceil(at[last]! + (at[last]! - at[last - 1]!)) + 1);
  const bright = new Float64Array(at.length);
  for (let k = 0; k < at.length; k += 1) {
    const half = (k > 0 ? at[k]! - at[k - 1]! : at[1]! - at[0]!) / 2;
    const end = Math.min(sound.length, Math.floor(at[k]! + half) - start);
    let sum = 0;
    for (let i = Math.max(2, Math.ceil(at[k]! - half) - start); i < end; i += 1) {
      const bend = sound[i]! - 2 * sound[i - 1]! + sound[i - 2]!;
      sum += bend * bend;
    }
    bright[k] = sum;
  }
  for (let k = 0; k < at.length; k += 1) {
    const around = bright.slice(Math.max(0, k - 6), k + 7).sort();
    const usual = around[around.length >> 1]!;
    if (bright[k]! > 3 * usual) alike[k] = Math.min(alike[k]!, (3 * usual) / bright[k]!);
  }
}
