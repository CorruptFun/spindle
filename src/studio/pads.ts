/**
 * Own sounds on the pads: a stretch of a recording, played higher or lower,
 * brought to about the loudness of the kit's sounds and put in place of one.
 */
import { LEAST_STRETCH, MOST_STRETCH, stretch } from '@/analysis/stretch';
import type { PcmAudio } from '@/engine/core/types';
import { BANK_COUNT, BANK_SIZE, PAD_COUNT, type PadSound } from '@/engine/sampler/types';
import { clamp, faderToGain } from '@/lib/audio-math';
import { resample } from '@/lib/resample';
import { LOUDNESS_WINDOW_SEC, PAD_PEAK_LIMIT } from './kits';
import {
  DEFAULT_PAD_LEVEL,
  FIT_BEATS,
  HAT_CHOKE_GROUP,
  MAX_PAD_SEMITONES,
  PAD_GROUPS,
  PAD_MODES,
  type OwnPad,
  type StudioProject,
} from './types';

/** The longest a pad may sound. It is held in memory, once for every pad. */
export const MAX_PAD_SEC = 12;
export const MIN_PAD_SEC = 0.01;
export const MAX_PAD_NAME = 12;
/** A take's id is a short thing. Anything longer is damage, and would be saved over and over. */
const MAX_ID_LENGTH = 100;

const PAD_GROUP_NUMBERS = Array.from({ length: PAD_GROUPS }, (_, i) => i + 1);

const FADE_IN_SEC = 0.002;
const FADE_OUT_SEC = 0.008;
/** The end of a loop goes over into what leads up to its beginning in this time. */
const SEAM_SEC = 0.012;
/** An end may be moved this far to where it goes round better: one wave of a very low note. */
const SEAM_REACH_SEC = 0.012;
/** It has to be this much better, out of 1. */
const LEAST_GAIN = 0.05;
/** How much of a recording on either side of its part a loop may need: the above, two octaves up. */
export const PAD_MARGIN_SEC = 0.1;
/** A sound this close to the length it is to have is played that much faster or slower: one cent. */
const HARDLY = 0.0006;
/** About as loud as the snare and the clap of a kit, measured the same way. */
const LOUDNESS_DB = -17;
/** Quieter than this will bring there, and there is nothing in it but the noise of the room. */
const MAX_BOOST_DB = 36;

/** The loudest LOUDNESS_WINDOW_SEC of a sound, as RMS: a sound that swells is judged where it is loud. */
function loudness(channels: readonly Float32Array[], sampleRate: number): number {
  const third = Math.max(1, Math.round((LOUDNESS_WINDOW_SEC * sampleRate) / 3));
  const energy: number[] = [];
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i += 1) {
      const at = Math.floor(i / third);
      energy[at] = (energy[at] ?? 0) + samples[i]! * samples[i]!;
    }
  }
  const most = energy.reduce(
    (max, sum, i) => Math.max(max, sum + (energy[i + 1] ?? 0) + (energy[i + 2] ?? 0)),
    0,
  );
  return Math.sqrt(most / (3 * third * Math.max(1, channels.length)));
}

/** How much louder a sound is made so that it is about as loud as the kit's. */
export function evenGain(channels: readonly Float32Array[], sampleRate: number): number {
  let peak = 0;
  for (const samples of channels) for (const v of samples) peak = Math.max(peak, Math.abs(v));
  if (peak === 0) return 1;
  return Math.min(
    10 ** (LOUDNESS_DB / 20) / loudness(channels, sampleRate),
    PAD_PEAK_LIMIT / peak,
    10 ** (MAX_BOOST_DB / 20),
  );
}

function fadeStart(samples: Float32Array, sampleRate: number): void {
  const last = samples.length - 1;
  const frames = Math.max(1, Math.min(FADE_IN_SEC * sampleRate, last / 2));
  for (let i = 0; i < frames && i <= last; i += 1) samples[i] = samples[i]! * (i / frames);
}

function fadeEnd(samples: Float32Array, sampleRate: number): void {
  const last = samples.length - 1;
  const frames = Math.max(1, Math.min(FADE_OUT_SEC * sampleRate, last / 2));
  for (let i = 0; i < frames && i <= last; i += 1) {
    samples[last - i] = samples[last - i]! * (i / frames);
  }
}

function fadeEnds(samples: Float32Array, sampleRate: number): void {
  fadeStart(samples, sampleRate);
  fadeEnd(samples, sampleRate);
}

/** A part of a recording at the rate it will be played at, and what lies on either side of it. */
interface Piece {
  readonly channels: readonly Float32Array[];
  /** Where the part begins in it, and how long it is. */
  readonly from: number;
  readonly frames: number;
}

/** `marginSec` is how much is wanted on either side, as it will be heard. There may be less. */
function takeOut(pad: OwnPad, audio: PcmAudio, sampleRate: number, marginSec: number): Piece {
  // resample goes no further than this, and no real recording asks it to.
  const ratio = clamp((sampleRate / audio.sampleRate) * 2 ** (-pad.semitones / 12), 1 / 64, 64);
  const from = Math.max(0, Math.round(pad.startSec * audio.sampleRate));
  const frames = Math.max(
    0,
    Math.min(
      Math.round(pad.lengthSec * audio.sampleRate),
      Math.floor((MAX_PAD_SEC * sampleRate) / ratio),
    ),
  );
  const margin = Math.min(marginSec * sampleRate, PAD_MARGIN_SEC * audio.sampleRate * ratio);
  const before = Math.min(from, Math.ceil(margin / ratio));
  const after = Math.ceil(margin / ratio);
  const channels = audio.channels.map((samples) =>
    resample(samples.subarray(from - before, from + frames + after), ratio),
  );
  const here = Math.round(before * ratio);
  const there = Math.max(0, Math.min((audio.channels[0]?.length ?? 0) - from, frames));
  return {
    channels,
    from: here,
    frames: Math.min(Math.round(there * ratio), MAX_PAD_SEC * sampleRate),
  };
}

/** Exactly `frames` long at the same pitch, as far as that goes: then silence, or cut off. */
function fitTo(
  channels: readonly Float32Array[],
  frames: number,
  sampleRate: number,
): readonly Float32Array[] {
  const ratio = frames / channels[0]!.length;
  if (ratio === 1) return channels;
  const near = Math.abs(ratio - 1) < HARDLY;
  const fitted = near
    ? channels.map((samples) => resample(samples, ratio))
    : stretch(channels, sampleRate, clamp(ratio, LEAST_STRETCH, MOST_STRETCH));
  if (fitted[0]!.length === frames) return fitted;
  return fitted.map((samples) => {
    const exact = new Float32Array(frames);
    exact.set(samples.subarray(0, frames));
    fadeEnd(exact.subarray(0, Math.min(frames, samples.length)), sampleRate);
    return exact;
  });
}

/** Turned round in place. */
const turnRound = (channels: readonly Float32Array[]): void =>
  channels.forEach((samples) => samples.reverse());

/** What the settings of a pad make of its sound besides the samples. */
export function padSettings({ mode, group }: OwnPad): Omit<PadSound, 'audio'> {
  return {
    ...(mode === 'loop' && { loop: true }),
    ...(mode === 'hold' && { held: true }),
    ...(group > 0 && { chokeGroup: HAT_CHOKE_GROUP + group }),
  };
}

/** One pad's sound from its recording, at the rate it will be played at. Silent when there is nothing there. `bpm` is the tempo it is to fit, if it is. */
export function cutPad(pad: OwnPad, audio: PcmAudio, sampleRate: number, bpm?: number): PadSound {
  const fits = pad.fitBeats !== null && bpm !== undefined && bpm > 0;
  const settings = { ...padSettings(pad), ...(fits && { bpm }) };
  const loops = pad.mode === 'loop';
  const piece = takeOut(pad, audio, sampleRate, loops ? SEAM_SEC + SEAM_REACH_SEC : 0);
  if (!piece.channels[0]?.length || piece.frames === 0) {
    return { ...settings, audio: { sampleRate, channels: [new Float32Array(1)] } };
  }

  // Backwards, the beginning is where the end was, and what leads up to it is what came after.
  if (pad.reverse && loops) turnRound(piece.channels);
  const length = piece.channels[0].length;
  const from = pad.reverse && loops ? length - piece.from - piece.frames : piece.from;
  const lead = piece.channels.map((samples) => samples.subarray(0, from));
  const frames =
    loops && !fits ? bestRound(piece.channels, from, piece.frames, sampleRate) : piece.frames;
  let channels: readonly Float32Array[] = piece.channels.map((samples) =>
    samples.slice(from, from + frames),
  );
  if (fits) {
    // Stretched the right way round, where hits begin suddenly and are found.
    if (pad.reverse && loops) turnRound(channels);
    channels = fitTo(channels, Math.round((pad.fitBeats * 60 * sampleRate) / bpm), sampleRate);
  }
  if (pad.reverse && (fits || !loops)) turnRound(channels);
  if (loops) joinEnds(channels, lead, sampleRate);
  else for (const samples of channels) fadeEnds(samples, sampleRate);

  const gain =
    (evenGain(channels, sampleRate) * faderToGain(pad.level)) / faderToGain(DEFAULT_PAD_LEVEL);
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i += 1) samples[i] = samples[i]! * gain;
  }
  return { ...settings, audio: { sampleRate, channels } };
}

/** How alike two stretches are, from 1 through 0 to -1 for the opposite, and how loud each is. */
function compare(
  channels: readonly Float32Array[],
  a: number,
  others: readonly Float32Array[],
  b: number,
  frames: number,
): { alike: number; first: number; second: number } {
  let [both, first, second] = [0, 0, 0];
  for (const [c, samples] of channels.entries()) {
    const other = others[c]!;
    for (let i = 0; i < frames; i += 1) {
      const x = samples[a + i] ?? 0;
      const y = other[b + i] ?? 0;
      both += x * y;
      first += x * x;
      second += y * y;
    }
  }
  const alike = first > 0 && second > 0 ? both / Math.sqrt(first * second) : 0;
  return { alike, first, second };
}

/**
 * How long one round of a loop had best be, close to `frames`: where the waves
 * at its end are in step with those that lead up to its beginning, a held note
 * goes round as if it had never been cut.
 */
function bestRound(
  channels: readonly Float32Array[],
  from: number,
  frames: number,
  sampleRate: number,
): number {
  const seam = Math.min(Math.round(SEAM_SEC * sampleRate), from, frames >> 2);
  const reach = Math.min(Math.round(SEAM_REACH_SEC * sampleRate), frames >> 3);
  if (seam < 32) return frames;
  const at = (round: number) => compare(channels, from + round - seam, channels, from - seam, seam);
  const here = at(frames);
  if (here.second < 1e-4 * here.first) return frames;
  let best = frames;
  let most = here.alike + LEAST_GAIN;
  const longest = Math.min(frames + reach, channels[0]!.length - from);
  for (let round = frames - reach; round <= longest; round += 1) {
    // Of two that are as good, the nearer one.
    const alike = at(round).alike - (0.05 * Math.abs(round - frames)) / reach;
    if (alike > most) [best, most] = [round, alike];
  }
  return best;
}

/**
 * Have a loop end the way its beginning was led up to: its last moments go over
 * into `lead`, what came before the beginning. Then its beginning follows on
 * its end as it did in the recording.
 */
function joinEnds(
  channels: readonly Float32Array[],
  lead: readonly Float32Array[],
  sampleRate: number,
): void {
  const frames = channels[0]!.length;
  const seam = Math.max(1, Math.min(Math.round(SEAM_SEC * sampleRate), frames >> 2));
  const there = lead[0]!.length;
  const { alike } = compare(channels, frames - seam, lead, there - seam, seam);
  // Waves in step add up to more than waves that have nothing to do with each other.
  const together = clamp(alike, 0, 1);
  for (const [c, samples] of channels.entries()) {
    const before = lead[c]!;
    for (let i = 0; i < seam; i += 1) {
      const angle = ((i + 1) / seam) * (Math.PI / 2);
      const [out, into] = [Math.cos(angle), Math.sin(angle)];
      const even = 1 / Math.sqrt(1 + 2 * together * out * into);
      const at = frames - seam + i;
      samples[at] = even * (out * samples[at]! + into * (before[there - seam + i] ?? 0));
    }
    // With nothing before it, it begins out of silence.
    if (there === 0) fadeStart(samples, sampleRate);
  }
}

/** How many beats a sound of this length most likely is, at a tempo: what changes its length the least. */
export function guessBeats(lengthSec: number, bpm: number): number {
  const beats = (lengthSec * bpm) / 60;
  const far = (count: number): number => Math.abs(Math.log(beats / count));
  return FIT_BEATS.reduce<number>(
    (best, each) => (far(each) < far(best) ? each : best),
    FIT_BEATS[0],
  );
}

/** An own sound as it was saved or asked for, with its values where they can go. Null when it makes no sense. */
export function normalizePad(value: unknown): OwnPad | null {
  if (typeof value !== 'object' || value === null) return null;
  const { takeId, name, startSec, lengthSec, semitones, level, mode, reverse, fitBeats, group } =
    value as Record<string, unknown>;
  if (typeof takeId !== 'string' || takeId === '' || takeId.length > MAX_ID_LENGTH) return null;
  const number = (given: unknown, fallback: number) =>
    typeof given === 'number' && Number.isFinite(given) ? given : fallback;
  const [start, length] = [number(startSec, NaN), number(lengthSec, 0)];
  if (Number.isNaN(start) || length <= 0) return null;
  const word = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  return {
    takeId,
    name: word.slice(0, MAX_PAD_NAME).trim() || 'Sound',
    startSec: Math.max(0, start),
    lengthSec: clamp(length, MIN_PAD_SEC, MAX_PAD_SEC),
    semitones: clamp(number(semitones, 0), -MAX_PAD_SEMITONES, MAX_PAD_SEMITONES),
    level: clamp(number(level, DEFAULT_PAD_LEVEL), 0, 1),
    mode: PAD_MODES.find((known) => known === mode) ?? 'once',
    reverse: reverse === true,
    fitBeats: FIT_BEATS.find((beats) => beats === fitBeats) ?? null,
    group: PAD_GROUP_NUMBERS.find((known) => known === group) ?? 0,
  };
}

/** Own sounds as read back from storage. Undefined when every pad is the kit's. */
export function normalizePads(value: unknown): StudioProject['pads'] {
  if (!Array.isArray(value)) return undefined;
  const pads = Array.from({ length: PAD_COUNT }, (_, pad) => normalizePad(value[pad]));
  return pads.some((pad) => pad !== null) ? pads : undefined;
}

/** The pads that are worth writing down: whole banks, up to the last with a sound in it. */
export function padsToWrite(pads: NonNullable<StudioProject['pads']>): readonly (OwnPad | null)[] {
  const last = pads.reduce((found, pad, index) => (pad ? index : found), 0);
  return pads.slice(0, (Math.floor(last / BANK_SIZE) + 1) * BANK_SIZE);
}

/** Where to look for room among the banks of own sounds: from the one being shown, all of them once. */
function ownPadsFrom(bank: number): number[] {
  const own = BANK_COUNT - 1;
  const first = bank >= 1 && bank < BANK_COUNT ? bank - 1 : 0;
  return Array.from(
    { length: own * BANK_SIZE },
    (_, i) => BANK_SIZE + ((first * BANK_SIZE + i) % (own * BANK_SIZE)),
  );
}

/** The next pad of the person's own banks with nothing on it, from the bank being shown on. Null when all are taken. */
export function nextFreePad(pads: StudioProject['pads'], bank: number): number | null {
  return ownPadsFrom(bank).find((pad) => !pads?.[pad]) ?? null;
}

/** The first of `count` pads in a row with nothing on them, from the bank being shown on. Null when there is no such row. */
export function nextFreeRow(
  pads: StudioProject['pads'],
  bank: number,
  count: number,
): number | null {
  const isFree = (first: number): boolean =>
    first + count <= PAD_COUNT &&
    Array.from({ length: count }, (_, i) => !pads?.[first + i]).every(Boolean);
  return ownPadsFrom(bank).find(isFree) ?? null;
}

function samePad(a: OwnPad | null, b: OwnPad | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.takeId === b.takeId &&
    a.name === b.name &&
    a.startSec === b.startSec &&
    a.lengthSec === b.lengthSec &&
    a.semitones === b.semitones &&
    a.level === b.level &&
    a.mode === b.mode &&
    a.reverse === b.reverse &&
    a.fitBeats === b.fitBeats &&
    a.group === b.group
  );
}

/** Put an own sound on a pad, or give it back the kit's with null. The very same project when nothing changed. */
export function changePad(
  project: StudioProject,
  pad: number,
  value: OwnPad | null,
): StudioProject {
  const next = normalizePad(value);
  const was = project.pads?.[pad] ?? null;
  if (!Number.isInteger(pad) || pad < 0 || pad >= PAD_COUNT) return project;
  if (samePad(was, next) || (value && !next)) return project;
  const { pads, ...rest } = project;
  const changed = normalizePads(
    Array.from({ length: PAD_COUNT }, (_, i) => (i === pad ? next : pads?.[i])),
  );
  return changed ? { ...rest, pads: changed } : rest;
}

/** How finely a recording is listened to for its beginning and its end. */
const LISTEN_SEC = 0.001;
/** Kept ahead of it, so that the very start of a hit is not shaved off. */
const LEAD_SEC = 0.003;
/** Kept after it, for what dies away below that. */
const TRAIL_SEC = 0.06;

interface Levels {
  /** The highest peak in every LISTEN_SEC. */
  readonly peaks: Float32Array;
  readonly blockSec: number;
  readonly loudest: number;
  /** The noise of the room, which is what the quietest fifth of it is taken for. */
  readonly noise: number;
}

function levels(channels: readonly Float32Array[], sampleRate: number): Levels {
  const block = Math.max(1, Math.round(LISTEN_SEC * sampleRate));
  const peaks = new Float32Array(Math.ceil((channels[0]?.length ?? 0) / block));
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i += 1) {
      const at = Math.floor(i / block);
      peaks[at] = Math.max(peaks[at] ?? 0, Math.abs(samples[i]!));
    }
  }
  const sorted = peaks.slice().sort();
  return {
    peaks,
    blockSec: block / sampleRate,
    loudest: sorted[sorted.length - 1] ?? 0,
    noise: sorted[Math.floor(sorted.length / 5)] ?? 0,
  };
}

/**
 * Where the first sound in a recording begins, in seconds: a hand that has just
 * pressed Record is not on the drum yet. 0 when it begins at once, or not at all.
 */
export function soundStart(channels: readonly Float32Array[], sampleRate: number): number {
  const { peaks, blockSec, loudest, noise } = levels(channels, sampleRate);
  if (loudest === 0) return 0;
  const loud = Math.max(loudest * 0.05, Math.min(noise * 4, loudest / 2));
  const first = peaks.findIndex((level) => level >= loud);
  return Math.max(0, first * blockSec - LEAD_SEC);
}

/**
 * Where the last sound in a recording has died away, in seconds: the hand has
 * to find its way back to the button. All of it when it goes on to the end.
 */
export function soundEnd(channels: readonly Float32Array[], sampleRate: number): number {
  const { peaks, blockSec, loudest, noise } = levels(channels, sampleRate);
  const lengthSec = (channels[0]?.length ?? 0) / sampleRate;
  if (loudest === 0) return lengthSec;
  // Lower than for the beginning: a sound begins at once, and takes its time to end.
  const heard = Math.max(loudest * 0.01, Math.min(noise * 3, loudest / 4));
  let last = peaks.length - 1;
  while (last > 0 && peaks[last]! < heard) last -= 1;
  return Math.min(lengthSec, (last + 1) * blockSec + TRAIL_SEC);
}
