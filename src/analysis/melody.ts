import { followNotes, voicedRuns, voiceNotes } from './note-path';
import type { PitchTrack } from './pitch';

export interface MelodyNote {
  /** 60 is middle C. */
  readonly midi: number;
  readonly startSec: number;
  readonly lengthSec: number;
  /** 0.3 for the softest up to 1 for the loudest note of the take. */
  readonly velocity: number;
}

/** Nobody writes down a note shorter than this. */
const SHORTEST_SEC = 0.08;
/** What it takes to be a new note: being a semitone away from the last one for this long... */
const NOTE_PRICE_SEC = 0.05;
/** ...where further away counts as this many semitones. */
const FARTHEST = 1.5;
/** Softer than this next to the loud notes is the room, or somebody else. */
const FAINT = 0.02;
/** A note is struck again when the level falls and comes back by this much (7 dB), this fast. */
const DIP = 10 ** (-7 / 20);
const RISE_SEC = 0.12;
/** A pitch that gets lost for so short a time, without a dip, was not a new breath. */
const SLIP_SEC = 0.06;
/** A slide passes each note this fast, and moves at least this evenly (a straight line is 0.67). */
const SLIDE_SEC = 0.25;
const SLIDING = 0.5;
/** An octave away for no longer than this is a mistake of the pitch, not a leap. */
const STRAY_OCTAVE_SEC = 0.2;
/** One swing of a vibrato, and how far a held note may move in 40 ms once that is evened out. */
const WOBBLE_SEC = 0.18;
const STILL = 0.25;
/** People drift while singing alone. Notes about this far away share an idea of where the key is. */
const DRIFT_SEC = 5;

/** A note on its way: frames from `from` up to `to`. */
export interface Stretch {
  from: number;
  to: number;
  midi: number;
  /** Carries straight on from the one before. */
  tied: boolean;
}

/**
 * Turns a sung or hummed line into notes a person would write down: steady
 * ones, on the piano's keys, one at a time.
 *
 * Someone humming alone is rarely at concert pitch. How far off they are
 * altogether is worked out first, and notes are named from there.
 */
export function melodyNotes(pitch: PitchTrack): MelodyNote[] {
  const { hopSec, level } = pitch;
  const { notes, voice, off } = findStretches(pitch);
  if (notes.length === 0) return [];
  nameNotes(notes, voice, off, hopSec);

  const heard = notes.map((note) => percentile(level.subarray(note.from, note.to), 0.8));
  const loudest = Math.max(...heard) || 1;
  return notes.map((note, n) => ({
    midi: note.midi,
    startSec: note.from * hopSec,
    lengthSec: (note.to - note.from) * hopSec,
    // The ear hears a tenth of the power as about half as loud.
    velocity: 0.3 + 0.7 * Math.sqrt(heard[n]! / loudest),
  }));
}

/** The voice as the notes it holds, one after the other, before anyone gives them a name. */
export interface Stretches {
  readonly notes: Stretch[];
  /** Note numbers for every frame, 0 where nobody sings. */
  readonly voice: Float32Array;
  /** How far the singer is from concert pitch, in semitones. */
  readonly off: number;
}

export function findStretches(pitch: PitchTrack): Stretches {
  const { hopSec, level } = pitch;
  const loud = percentile(
    level.filter((_, f) => pitch.hz[f]! > 0),
    0.9,
  );
  const voice = voiceNotes(pitch).map((note, f) => (level[f]! >= FAINT * loud ? note : 0));
  const runs = voicedRuns(voice);
  if (runs.length === 0) return { notes: [], voice, off: 0 };

  const frames = (sec: number): number => Math.round(sec / hopSec);
  const off = offPitch(voice, runs, frames(WOBBLE_SEC));
  const ladder: number[] = [];
  for (let note = 24; note <= 96; note += 1) ladder.push(note + off);

  let notes: Stretch[] = [];
  for (const run of runs) {
    const path = followNotes(voice, run, ladder, NOTE_PRICE_SEC / hopSec, FARTHEST);
    const inRun: Stretch[] = [];
    for (let f = 0; f < path.length; f += 1) {
      const midi = 24 + path[f]!;
      const at = run[0] + f;
      const last = inRun[inRun.length - 1];
      if (last?.midi === midi) last.to = at + 1;
      else inRun.push({ from: at, to: at + 1, midi, tied: inRun.length > 0 });
    }
    notes.push(...dropSlides(inRun, voice, frames(SLIDE_SEC)));
  }

  notes = joinSlips(notes, level, frames(SLIP_SEC));
  notes = dropStrayOctaves(notes, frames(STRAY_OCTAVE_SEC));
  notes = notes.flatMap((note) => splitStrikes(note, level, frames(RISE_SEC)));
  notes = absorbShort(notes, frames(SHORTEST_SEC));
  return { notes, voice, off };
}

function percentile(values: Float32Array, share: number): number {
  const sorted = values.slice().sort();
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
}

/** The middle of numbers that go round: 0.9 and 0.1 meet at 0, not at 0.5. */
class RoundMean {
  private x = 0;
  private y = 0;

  add(value: number, weight: number): void {
    this.x += weight * Math.cos(2 * Math.PI * value);
    this.y += weight * Math.sin(2 * Math.PI * value);
  }

  /** From -0.5 to 0.5. */
  get value(): number {
    return Math.atan2(this.y, this.x) / (2 * Math.PI);
  }
}

/** How far the singer is from concert pitch, in semitones, going by the moments the pitch holds still. */
function offPitch(voice: Float32Array, runs: readonly [number, number][], wobble: number): number {
  const mean = new RoundMean();
  for (const [from, to] of runs) {
    // Vibrato swings evenly around its note: over one swing it averages out.
    const reach = Math.min(wobble >> 1, (to - from) >> 1);
    const calm = new Float32Array(to - from);
    for (let f = from; f < to; f += 1) {
      const side = Math.min(reach, f - from, to - 1 - f);
      calm[f - from] = average(voice.subarray(f - side, f + side + 1));
    }
    for (let f = reach; f < calm.length - reach; f += 1) {
      const moving = Math.abs(calm[f + 4]! - calm[f - 4]!);
      if (!(moving > STILL)) mean.add(calm[f]!, 1);
    }
  }
  return mean.value;
}

/** The note of a stretch: without its ends, where the voice is arriving or leaving. */
export function sungNote(voice: Float32Array, { from, to }: Stretch): number {
  const edge = Math.floor((to - from) * 0.15);
  const inner = voice.subarray(from + edge, to - edge).filter((note) => note > 0);
  const middle = percentile(inner, 0.5);
  return average(inner.filter((note) => Math.abs(note - middle) <= FARTHEST));
}

/**
 * Takes out notes the voice only passes on the way between its neighbours. On a
 * note it means, it arrives and stays; in a slide it moves all the time.
 */
function dropSlides(notes: Stretch[], voice: Float32Array, longest: number): Stretch[] {
  const kept: Stretch[] = [];
  notes.forEach((note, n) => {
    const last = kept[kept.length - 1];
    const next = notes[n + 1];
    if (last && next && note.to - note.from <= longest) {
      const third = Math.ceil((note.to - note.from) / 3);
      const early = average(voice.subarray(note.from, note.from + third));
      const late = average(voice.subarray(note.to - third, note.to));
      const up = Math.sign(note.midi - last.midi);
      const across = up * (voice[note.to - 1]! - voice[note.from]!);
      const same = up === Math.sign(next.midi - note.midi);
      if (same && across > 0 && up * (late - early) > SLIDING * across) {
        const middle = (note.from + note.to) >> 1;
        last.to = middle;
        next.from = middle;
        return;
      }
    }
    kept.push(note);
  });
  return kept;
}

function average(values: Float32Array): number {
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}

/** Joins a note to the same one before it when only the pitch was lost for a moment, not the voice. */
function joinSlips(notes: Stretch[], level: Float32Array, longest: number): Stretch[] {
  const joined: Stretch[] = [];
  for (const note of notes) {
    const last = joined[joined.length - 1];
    if (last && last.midi === note.midi && note.from - last.to <= longest) {
      const gap = level.subarray(last.to, Math.max(note.from, last.to + 1));
      const sides = Math.min(level[last.to - 1]!, level[note.from]!);
      if (note.tied || gap.every((value) => value > DIP * sides)) {
        last.to = note.to;
        continue;
      }
    }
    joined.push(note);
  }
  return joined;
}

/** A moment exactly an octave from the notes it touches belongs to them. */
function dropStrayOctaves(notes: Stretch[], longest: number): Stretch[] {
  const kept: Stretch[] = [];
  notes.forEach((note, n) => {
    const last = kept[kept.length - 1];
    const next = notes[n + 1];
    const short = note.to - note.from <= longest;
    if (short && note.tied && last && Math.abs(last.midi - note.midi) === 12) {
      last.to = note.to;
    } else if (short && next?.tied && Math.abs(next.midi - note.midi) === 12) {
      next.from = note.from;
      next.tied = note.tied;
    } else if (note.tied && last?.midi === note.midi) {
      last.to = note.to;
    } else {
      kept.push(note);
    }
  });
  return kept;
}

/** Splits a note where it is struck again: the level dips and comes back fast. */
function splitStrikes(note: Stretch, level: Float32Array, rise: number): Stretch[] {
  const pieces: Stretch[] = [];
  let from = note.from;
  let peak = 0;
  let low = note.from;
  for (let f = note.from; f < note.to; f += 1) {
    const here = level[f]!;
    if (here <= level[low]! || f - low > rise) {
      // The lowest moment lately. A slow swell is not a new note.
      low = f;
      for (let b = Math.max(from, f - rise); b < f; b += 1) if (level[b]! < level[low]!) low = b;
    }
    if (level[low]! < DIP * peak && level[low]! < DIP * here) {
      // The new note begins where the level climbs the most.
      let climb = low + 1;
      for (let c = low + 1; c <= f; c += 1) {
        if (level[c]! - level[c - 1]! > level[climb]! - level[climb - 1]!) climb = c;
      }
      pieces.push({ ...note, from, to: climb, tied: pieces.length > 0 || note.tied });
      from = climb;
      low = f;
      peak = here;
    }
    peak = Math.max(peak, here);
  }
  pieces.push({ ...note, from, tied: pieces.length > 0 || note.tied });
  return pieces;
}

/** Gives notes too short to write down to the one they touch, or drops them. */
function absorbShort(notes: Stretch[], shortest: number): Stretch[] {
  const kept: Stretch[] = [];
  notes.forEach((note, n) => {
    if (note.to - note.from >= shortest) {
      kept.push(note);
      return;
    }
    const last = kept[kept.length - 1];
    const next = notes[n + 1];
    if (next?.tied && next.from === note.to) {
      next.from = note.from;
      next.tied = note.tied;
    } else if (note.tied && last && last.to === note.from) {
      last.to = note.to;
    }
  });
  return kept;
}

/** Names the notes from where the singer's own key is at the time, which may wander. */
function nameNotes(notes: Stretch[], voice: Float32Array, off: number, hopSec: number): void {
  const sung = notes.map((note) => sungNote(voice, note));
  const middle = notes.map((note) => ((note.from + note.to) / 2) * hopSec);
  let key = off;
  notes.forEach((note, n) => {
    const mean = new RoundMean();
    notes.forEach((other, m) => {
      const apart = (middle[m]! - middle[n]!) / DRIFT_SEC;
      if (Math.abs(apart) > 3) return;
      mean.add(sung[m]!, (other.to - other.from) * Math.exp(-0.5 * apart * apart));
    });
    // Carries on past half a semitone, where counting from the nearest key would jump.
    key += mean.value - key - Math.round(mean.value - key);
    note.midi = Math.round(sung[n]! - key);
  });
}
