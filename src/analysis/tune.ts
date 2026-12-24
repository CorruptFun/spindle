import { findMarks, type Marks } from './marks';
import { followNotes, voicedRuns, voiceNotes } from './note-path';
import { layPeriods } from './overlap-add';
import type { PitchTrack } from './pitch';
import { keepLowVoice, toVoiceBand } from './voice-band';

export interface TuneSettings {
  /** How far to go towards the note, 0..1. */
  readonly strength: number;
  /** How long it takes to get there. 0 is at once, which sounds like a robot. */
  readonly speedMs: number;
  /** The notes to choose from, null for all twelve. `root` is 0 for C, up to 11 for B. */
  readonly scale: { readonly root: number; readonly mode: 'major' | 'minor' } | null;
}

const STEPS = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };

/** What it takes to move on to another note: being off by a semitone for this long. Vibrato never is. */
const NOTE_PRICE_SEC = 0.05;
/** A pitch heard wrong for a moment (an octave out) counts as being this many semitones off, no more. */
const FARTHEST = 4;
/** Shorter voiced moments are left alone. */
const SHORTEST_RUN_SEC = 0.03;
const FEWEST_PERIODS = 4;
/** Marks at the very ends of a run where the sound does not repeat belong to a consonant. */
const CLEAR = 0.5;
/** Listening to at least this much on each side finds the period of a high note as surely as a low one's. */
const REACH_SEC = 0.003;

/**
 * Pulls a voice onto the notes of a scale and keeps its character.
 *
 * The voice is cut into single periods, which are laid down again closer
 * together or further apart (pitch-synchronous overlap-add). The ring of the
 * mouth lives inside each period, so the vowel and the singer stay the same.
 * Everything without a pitch is passed through untouched, in its place.
 *
 * Returns new arrays, as long as those given.
 */
export function tuneVoice(
  channels: readonly Float32Array[],
  sampleRate: number,
  pitch: PitchTrack,
  settings: TuneSettings,
): Float32Array[] {
  const out = channels.map((channel) => channel.slice());
  const strength = Math.min(1, Math.max(0, settings.strength || 0));
  const speedSec = Math.max(0, settings.speedMs || 0) / 1000;
  if (strength === 0 || !(sampleRate > 0) || !(pitch.hopSec > 0)) return out;
  const sung = channels.map(cleaned);
  const heard = loudestMix(sung);
  if (!heard) return out;

  const notes = voiceNotes(pitch);
  const ladder = notesOf(settings.scale);
  const band = toVoiceBand(heard, sampleRate);
  const voice = keepLowVoice(band.samples, band.sampleRate);
  const price = NOTE_PRICE_SEC / pitch.hopSec;
  const hop = pitch.hopSec * band.sampleRate;

  for (const run of voicedRuns(notes)) {
    const [first, end] = run;
    if (end - first < 2 || (end - first) * pitch.hopSec < SHORTEST_RUN_SEC) continue;
    const path = followNotes(notes, run, ladder, price, FARTHEST);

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
      findMarks(
        voice,
        Math.max(0, first * hop),
        Math.min(voice.length - 1, (end - 1) * hop),
        Math.min(voice.length - 1, start * hop),
        periodAt,
        REACH_SEC * band.sampleRate,
      ),
    );
    if (marks.at.length <= FEWEST_PERIODS) continue;

    const targetAt = (sample: number): number => {
      const f = Math.min(end - 1, Math.max(first, Math.round(sample / hop)));
      return ladder[path[f - first]!]!;
    };
    const ratios = findRatios(marks.at, band.sampleRate, noteAt, targetAt, strength, speedSec);
    for (let k = 0; k < marks.at.length; k += 1) marks.at[k] = marks.at[k]! * band.step;
    spareConsonants(heard, marks);
    layPeriods(sung, out, marks, ratios, sampleRate);
  }
  return out;
}

/** Samples that are not numbers would spread; they count as silence. Almost always the array itself. */
function cleaned(channel: Float32Array): Float32Array {
  for (let i = 0; i < channel.length; i += 1) {
    if (!Number.isFinite(channel[i])) return channel.map((x) => (Number.isFinite(x) ? x : 0));
  }
  return channel;
}

/** What to listen to: both channels together, unless they cancel out. */
function loudestMix(channels: readonly Float32Array[]): Float32Array | null {
  const [left, right] = channels;
  if (!left || left.length === 0) return null;
  if (!right) return left;
  const mix = new Float32Array(left.length);
  let leftPower = 0;
  let rightPower = 0;
  let mixPower = 0;
  for (let i = 0; i < mix.length; i += 1) {
    const l = left[i]! || 0;
    const r = right[i]! || 0;
    const m = (l + r) / 2;
    mix[i] = m;
    leftPower += l * l;
    rightPower += r * r;
    mixPower += m * m;
  }
  const louder = Math.max(leftPower, rightPower);
  if (mixPower >= 0.2 * louder) return mix;
  return leftPower >= rightPower ? left : right;
}

/** Every note of the scale a voice can reach. */
function notesOf(scale: TuneSettings['scale']): number[] {
  const notes: number[] = [];
  for (let note = 24; note <= 96; note += 1) {
    const step = (((note - (scale?.root ?? 0)) % 12) + 12) % 12;
    if (!scale || STEPS[scale.mode].includes(step)) notes.push(note);
  }
  return notes;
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
function spareConsonants(sound: Float32Array, { at, alike }: Marks): void {
  const bright = new Float64Array(at.length);
  for (let k = 0; k < at.length; k += 1) {
    const half = (k > 0 ? at[k]! - at[k - 1]! : at[1]! - at[0]!) / 2;
    const end = Math.min(sound.length, Math.floor(at[k]! + half));
    let sum = 0;
    for (let i = Math.max(2, Math.ceil(at[k]! - half)); i < end; i += 1) {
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

/**
 * How much faster each period has to come. How far the voice is from its note
 * is evened out over about `speedSec`, so that slips and drift go and vibrato,
 * which is quicker, stays.
 */
function findRatios(
  at: Float64Array,
  sampleRate: number,
  noteAt: (sample: number) => number,
  targetAt: (sample: number) => number,
  strength: number,
  speedSec: number,
): Float64Array {
  const count = at.length - 1;
  const off = new Float64Array(count);
  const length = new Float64Array(count);
  for (let k = 0; k < count; k += 1) {
    const middle = (at[k]! + at[k + 1]!) / 2;
    length[k] = (at[k + 1]! - at[k]!) / sampleRate;
    const sung = 69 - 12 * Math.log2(length[k]! * 440);
    const near = noteAt(middle);
    off[k] = targetAt(middle) - Math.min(near + 1, Math.max(near - 1, sung));
  }

  const even = off.slice();
  if (speedSec > 0) {
    // Fading memory, once forwards and once backwards: a correction is on time, neither early nor late.
    const sum = new Float64Array(count);
    const weight = new Float64Array(count);
    const pass = (from: number, to: number, by: 1 | -1): void => {
      let s = 0;
      let w = 0;
      for (let k = from; k !== to; k += by) {
        const keep = k === from ? 0 : Math.exp(-(length[k]! + length[k - by]!) / 2 / speedSec);
        s = s * keep + off[k]! * length[k]!;
        w = w * keep + length[k]!;
        sum[k] = sum[k]! + s;
        weight[k] = weight[k]! + w;
      }
    };
    pass(0, count, 1);
    pass(count - 1, -1, -1);
    for (let k = 0; k < count; k += 1) {
      // Both passes counted the period itself.
      even[k] = (sum[k]! - off[k]! * length[k]!) / (weight[k]! - length[k]!);
    }
  }
  return even.map((semitones) => 2 ** ((strength * semitones) / 12));
}
