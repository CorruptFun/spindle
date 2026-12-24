import { findStretches } from './melody';
import { followNotes } from './note-path';
import { layPeriods, readersFor } from './overlap-add';
import { calmLine, evenOut, placeParts, type Part } from './pitch-plan';
import type { PitchTrack } from './pitch';
import { finish, type Steps } from './steps';
import { takeApart, withoutGaps, type SungRun, type SungVoice } from './sung-voice';

/** A stretch of the recording that belongs on a certain pitch. */
export interface PinnedNote {
  readonly startSec: number;
  readonly lengthSec: number;
  /** 60 is middle C, fractions allowed. */
  readonly midi: number;
}

export interface TuneSettings {
  /** How far to go towards the note, 0..1. */
  readonly strength: number;
  /** How long it takes to get there. 0 is at once, which sounds like a robot. */
  readonly speedMs: number;
  /** The notes to go to, 0 (C) to 11 (B), in any octave. Null for all twelve. */
  readonly notes: readonly number[] | null;
  /** How much of the voice's wavering is left before it is tuned, 0..1. */
  readonly vibrato: number;
  /** Semitones that everything sung moves by, once it is in tune. Pinned notes stay on their pitch. */
  readonly shift: number;
  /** Semitones that the ring of the mouth moves by: a smaller singer above 0, a bigger one below. */
  readonly formant: number;
  /** Notes put on a pitch by hand. They go there whole, whatever the rest says. In order. */
  readonly pins: readonly PinnedNote[];
}

/** Settings that leave a voice as it is. */
export const UNTUNED: TuneSettings = {
  strength: 0,
  speedMs: 80,
  notes: null,
  vibrato: 1,
  shift: 0,
  formant: 0,
  pins: [],
};

/** What it takes to move on to another note: being off by a semitone for this long. Vibrato never is. */
export const NOTE_PRICE_SEC = 0.05;
/** A pitch heard wrong for a moment (an octave out) counts as being this many semitones off, no more. */
export const FARTHEST = 4;
/** How far a voice can be moved before there is nothing of it left. */
export const MOST_MOVED = 24;
/** Too short to be sung on its own: it belongs to the pinned note beside it. */
const LEFT_OVER_SEC = 0.08;
/** How long the way from a pinned note to the next one takes, on each side of the join. */
const GLIDE_SEC = { least: 0.012, most: 0.06, perSpeed: 0.45 } as const;
/** How far out of tune a run may be so that it ends in step with the sound after it, in cents. */
const MOST_BEND = 4;
/** The same where the pitch was asked for exactly. */
const EXACT_BEND = 1;

/**
 * Pulls a voice onto the notes of a scale and keeps its character.
 *
 * The voice is cut into single periods, which are laid down again closer
 * together or further apart (pitch-synchronous overlap-add). The ring of the
 * mouth lives inside each period, so the vowel and the singer stay the same,
 * unless the periods themselves are played faster or slower.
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
  const tidy = tidySettings(settings);
  if (leavesAlone(tidy)) return channels.map((channel) => channel.slice());
  return finish(tuneSteps(channels.map(withoutGaps), sampleRate, pitch, tidy));
}

function* tuneSteps(
  sung: readonly Float32Array[],
  sampleRate: number,
  pitch: PitchTrack,
  settings: TuneSettings,
): Steps<Float32Array[]> {
  const voice = yield* takeApart(sung, sampleRate, pitch);
  if (!voice) return sung.map((channel) => channel.slice());
  return yield* layTuned(sung, voice, yield* planLead(voice, settings), settings);
}

/** The same settings with nothing in them that makes no sense. */
export function tidySettings(settings: TuneSettings): TuneSettings {
  const within = (value: number, low: number, high: number): number =>
    Math.min(high, Math.max(low, value || 0));
  return {
    strength: within(settings.strength, 0, 1),
    speedMs: within(settings.speedMs, 0, 10_000),
    notes: settings.notes,
    vibrato: within(settings.vibrato, 0, 1),
    shift: within(settings.shift, -MOST_MOVED, MOST_MOVED),
    formant: within(settings.formant, -12, 12),
    pins: settings.pins.filter((pin) => pin.lengthSec > 0 && Number.isFinite(pin.midi)),
  };
}

export function leavesAlone(settings: TuneSettings): boolean {
  const { strength, vibrato, shift, formant, pins } = settings;
  return strength === 0 && vibrato === 1 && shift === 0 && formant === 0 && pins.length === 0;
}

/** What becomes of one run of the voice. */
export interface RunPlan {
  /** The notes sung, less of their wavering. */
  readonly notes: Float64Array;
  /** The same without any wavering, where that has been worked out. */
  readonly calm: Float64Array;
  /** Semitones for every period. */
  readonly by: Float64Array;
  /** The notes it is meant to be on once it is tuned, one after the other. */
  readonly goals: readonly Part[];
  /** Where there is no such note, it is this far from what was sung. */
  readonly shift: number;
  /** Whether a few cents matter more than how the run ends. */
  readonly exact: boolean;
}

/** Where the voice itself goes. One plan for each run. `calm` is always worked out when asked for. */
export function* planLead(
  voice: SungVoice,
  settings: TuneSettings,
  wantCalm = false,
): Steps<RunPlan[]> {
  const { pitch, notes: heard } = voice;
  const { hopSec } = pitch;
  const { strength, vibrato, shift } = settings;
  const speedSec = settings.speedMs / 1000;
  const breaks = wantCalm || vibrato < 1 || settings.pins.length > 0 ? noteBreaks(pitch) : [];
  yield;

  const ladder = ladderOf(settings.notes);
  const plans: RunPlan[] = [];
  for (const run of voice.runs) {
    const { first, end, sung, at, length, frame } = run;
    const fromSec = at[0]!;
    const toSec = at[at.length - 1]!;
    const parts = partsOf(settings.pins, fromSec, toSec);
    const pinned = parts.some(({ goal }) => goal !== null);
    const calm = wantCalm || vibrato < 1 || pinned ? calmLine(run, breaks) : sung;
    const notes =
      vibrato < 1 ? sung.map((note, k) => calm[k]! + vibrato * (note - calm[k]!)) : sung;

    const path = followNotes(heard, [first, end], ladder, NOTE_PRICE_SEC / hopSec, FARTHEST);
    const target = Float64Array.from(frame, (f) => ladder[path[f - first]!]!);
    const off = target.map((note, k) => note - notes[k]!);
    /** The way of everything that is not pinned. */
    const free = (from: number, to: number): Float64Array =>
      strength === 0
        ? new Float64Array(off.length).fill(shift)
        : evenOut(off, length, speedSec, from, to).map((x) => strength * x + shift);

    const glide = Math.min(
      GLIDE_SEC.most,
      Math.max(GLIDE_SEC.least, GLIDE_SEC.perSpeed * speedSec),
    );
    const placed = pinned
      ? placeParts(run, notes, calm, parts, speedSec, glide, free)
      : free(0, notes.length);
    const by = placed.map((move, k) => {
      const all = move + (notes[k]! - sung[k]!);
      return Math.min(MOST_MOVED, Math.max(-MOST_MOVED, all));
    });

    const tuned = strength > 0 ? target.map((note) => note + shift) : null;
    const exact = pinned || vibrato < 1 || shift !== 0;
    plans.push({ notes, calm, by, goals: goalsOf(run, tuned, parts), shift, exact });
    yield;
  }
  return plans;
}

/** Every one of the notes that a voice can reach. */
function ladderOf(wanted: TuneSettings['notes']): number[] {
  const notes: number[] = [];
  for (let note = 24; note <= 96; note += 1) {
    if (!wanted?.length || wanted.includes(note % 12)) notes.push(note);
  }
  return notes;
}

/** The moments where one sung note ends and another begins, in seconds. */
function noteBreaks(pitch: PitchTrack): number[] {
  const { notes } = findStretches(pitch);
  const breaks = notes.flatMap(({ from, to }) => [from, to]).map((f) => f * pitch.hopSec);
  return breaks.sort((a, b) => a - b).filter((sec, n) => n === 0 || sec > breaks[n - 1]! + 0.02);
}

/** A run divided into the notes pinned in it and what lies between them. */
function partsOf(pins: readonly PinnedNote[], fromSec: number, toSec: number): Part[] {
  const least = Math.min(LEFT_OVER_SEC, (toSec - fromSec) / 2);
  const own: { from: number; to: number; goal: number }[] = [];
  for (const { startSec, lengthSec, midi } of pins) {
    const from = Math.max(fromSec, startSec);
    const to = Math.min(toSec, startSec + lengthSec);
    // The end of another breath, touched by a hair.
    if (to - from < Math.min(0.04, 0.4 * lengthSec, 0.5 * (toSec - fromSec))) continue;
    const last = own[own.length - 1];
    if (last && last.to > from) last.to = from;
    own.push({ from, to, goal: midi });
  }
  const parts: Part[] = [];
  let at = fromSec;
  own.forEach((pin, n) => {
    if (pin.to - pin.from < 1e-6) return;
    const next = own[n + 1]?.from ?? toSec;
    const nextIsPin = n + 1 < own.length;
    const from = pin.from - at < least ? at : pin.from;
    const gap = next - pin.to;
    const to = gap >= least ? pin.to : nextIsPin ? pin.to + gap / 2 : toSec;
    if (from > at) parts.push({ fromSec: at, toSec: from, goal: null });
    parts.push({ fromSec: from, toSec: to, goal: pin.goal });
    at = to;
  });
  if (at < toSec || parts.length === 0) parts.push({ fromSec: at, toSec, goal: null });
  return parts;
}

/** The notes a run ends up on, for other voices to go by. Null as a goal: whatever was sung there. */
function goalsOf(
  { at }: SungRun,
  tuned: Float64Array | null,
  parts: readonly Part[],
): readonly Part[] {
  return parts.flatMap((part): Part[] => {
    if (part.goal !== null || !tuned) return [part];
    const goals: { fromSec: number; toSec: number; goal: number }[] = [];
    for (let k = 0; k < at.length; k += 1) {
      if (at[k]! < part.fromSec || at[k]! > part.toSec) continue;
      const last = goals[goals.length - 1];
      if (last?.goal === tuned[k]) continue;
      const sec = last ? at[k]! : part.fromSec;
      if (last) last.toSec = sec;
      goals.push({ fromSec: sec, toSec: part.toSec, goal: tuned[k]! });
    }
    return goals;
  });
}

/** The recording with its voice laid down again as planned. */
export function* layTuned(
  sung: readonly Float32Array[],
  voice: SungVoice,
  plans: readonly RunPlan[],
  settings: Pick<TuneSettings, 'formant'>,
): Steps<Float32Array[]> {
  const out = sung.map((channel) => channel.slice());
  yield;
  const readers = readersFor(settings.formant);
  for (let r = 0; r < plans.length; r += 1) {
    const { by, exact } = plans[r]!;
    if (!readers && by.every((x) => x === 0)) continue;
    yield* layPeriods(sung, out, voice.runs[r]!.marks, ratiosOf(by), voice.sampleRate, {
      readers,
      mostBend: exact ? EXACT_BEND : MOST_BEND,
    });
  }
  return out;
}

/** How much faster each period has to come. */
export function ratiosOf(by: Float64Array): Float64Array {
  return by.map((semitones) => 2 ** (semitones / 12));
}
