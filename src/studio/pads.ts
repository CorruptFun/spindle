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
  bestRound,
  heldPart,
  isKinked,
  joinEnds,
  LOOP_MARGIN_SEC,
  meetEnds,
  type Part,
} from './loop-ends';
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
/** It was this much before pads could go round. A pad from then, played lower, still ends there. */
const OLD_MAX_PAD_SEC = 10;
export const MIN_PAD_SEC = 0.01;
export const MAX_PAD_NAME = 12;
/** A take's id is a short thing. Anything longer is damage, and would be saved over and over. */
const MAX_ID_LENGTH = 100;

const PAD_GROUP_NUMBERS = Array.from({ length: PAD_GROUPS }, (_, i) => i + 1);

const FADE_IN_SEC = 0.002;
const FADE_OUT_SEC = 0.008;
/** How much of a recording on either side of its part a loop may need. */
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
interface Piece extends Part {
  readonly channels: readonly Float32Array[];
  /** All of a recording, which goes round as it is: its end is on one side of it, its beginning on the other. */
  readonly round: boolean;
}

/** The sinc of `resample` reaches this many samples to each side, at the lower of the two rates. */
const FILTER_REACH = 18;

/** The part that a pad plays. A loop gets what it needs on either side of it, as far as that is there. */
function takeOut(pad: OwnPad, audio: PcmAudio, sampleRate: number): Piece {
  // resample goes no further than this, and no real recording asks it to.
  const ratio = clamp((sampleRate / audio.sampleRate) * 2 ** (-pad.semitones / 12), 1 / 64, 64);
  const length = audio.channels[0]?.length ?? 0;
  const from = Math.max(0, Math.round(pad.startSec * audio.sampleRate));
  let part: Part = {
    from,
    frames: Math.max(
      0,
      Math.min(
        Math.round(pad.lengthSec * audio.sampleRate),
        Math.floor((MAX_PAD_SEC * sampleRate) / ratio),
        length - from,
      ),
    ),
  };
  let margin = 0;
  if (pad.mode === 'loop' && part.frames > 0) {
    margin = Math.ceil(
      Math.min((LOOP_MARGIN_SEC * sampleRate) / ratio, PAD_MARGIN_SEC * audio.sampleRate),
    );
    const held = heldPart(audio.channels, audio.sampleRate, part, pad.reverse);
    const isHeld = held.from !== part.from || held.frames !== part.frames;
    if (part.frames === length && !(isHeld && isKinked(audio.channels, audio.sampleRate))) {
      return takeRound(audio, ratio, margin);
    }
    part = held;
  }
  const before = Math.min(part.from, margin);
  const channels = audio.channels.map((samples) =>
    resample(samples.subarray(part.from - before, part.from + part.frames + margin), ratio),
  );
  return {
    channels,
    from: Math.round(before * ratio),
    frames: Math.min(Math.round(part.frames * ratio), MAX_PAD_SEC * sampleRate),
    round: false,
  };
}

/** All of a recording that goes round, so that it still does at another rate, to the sample. */
function takeRound(audio: PcmAudio, ratio: number, least: number): Piece {
  const length = audio.channels[0]!.length;
  const frames = Math.max(1, Math.round(length * ratio));
  const margin = Math.max(least, Math.ceil(FILTER_REACH / Math.min(1, ratio)));
  const own = audio.channels.map((samples) => samples.slice());
  meetEnds(own, audio.sampleRate);
  const channels = own.map((samples) => {
    const more = new Float32Array(length + 2 * margin);
    more.set(samples, margin);
    for (let i = 1; i <= margin; i += 1) {
      more[margin - i] = more[margin - i + length]!;
      more[margin + length - 1 + i] = more[margin - 1 + i]!;
    }
    return resample(more, frames / length);
  });
  return { channels, from: Math.round((margin * frames) / length), frames, round: true };
}

/** So many times as long at the same pitch, or as near to that as it goes. */
function stretchBy(
  channels: readonly Float32Array[],
  ratio: number,
  sampleRate: number,
): readonly Float32Array[] {
  return Math.abs(ratio - 1) < HARDLY
    ? channels.map((samples) => resample(samples, ratio))
    : stretch(channels, sampleRate, clamp(ratio, LEAST_STRETCH, MOST_STRETCH));
}

/** The first `frames` of a sound, faded out where they are cut off or there is no more of it: then silence. */
function cutTo(
  channels: readonly Float32Array[],
  frames: number,
  sampleRate: number,
): readonly Float32Array[] {
  return channels.map((samples) => {
    const exact = new Float32Array(frames);
    exact.set(samples.subarray(0, frames));
    fadeEnd(exact.subarray(0, Math.min(frames, samples.length)), sampleRate);
    return exact;
  });
}

/** Exactly `frames` long at the same pitch, as far as that goes. Turned round, if it is to be, once it is stretched: only the right way round do hits begin suddenly and are found. */
function fitTo(
  channels: readonly Float32Array[],
  frames: number,
  reverse: boolean,
  sampleRate: number,
): readonly Float32Array[] {
  const ratio = frames / channels[0]!.length;
  const fitted = ratio === 1 ? channels : stretchBy(channels, ratio, sampleRate);
  if (reverse) turnRound(fitted);
  return fitted[0]!.length === frames ? fitted : cutTo(fitted, frames, sampleRate);
}

/** A loop, and what was recorded on either side of it. */
interface Loop {
  readonly channels: readonly Float32Array[];
  readonly lead: readonly Float32Array[];
  readonly rest: readonly Float32Array[];
}

/** `frames` out of a sound, which has them. */
const loopOut = (channels: readonly Float32Array[], from: number, frames: number): Loop => ({
  channels: channels.map((samples) => samples.slice(from, from + frames)),
  lead: channels.map((samples) => samples.subarray(0, from)),
  rest: channels.map((samples) => samples.subarray(from + frames)),
});

/** A loop made `frames` long. What followed it is stretched along with it, so that it still goes on from its end. */
function fitLoop(piece: Piece, frames: number, reverse: boolean, sampleRate: number): Loop {
  const { channels, from } = piece;
  const ratio = frames / piece.frames;
  if (ratio === 1) return loopOut(channels, from, frames);
  if (Math.abs(ratio - 1) < HARDLY) {
    return loopOut(stretchBy(channels, ratio, sampleRate), Math.round(from * ratio), frames);
  }
  // The first moments of what is stretched stay as they were recorded, the last ones do not. So
  // forwards it begins with the loop, and backwards what leads up to the loop is stretched as well.
  const skipped = reverse ? 0 : from;
  const own = channels.map((samples) => samples.slice(skipped));
  if (reverse) turnRound(own);
  const made = stretchBy(own, ratio, sampleRate);
  if (reverse) turnRound(made);
  const by = made[0]!.length / own[0]!.length;
  const goes = Math.round(piece.frames * by);
  /** Not a sample short for having been rounded. */
  const isAll = goes >= frames - 2;
  const most = made[0]!.length - (isAll ? frames : goes);
  const begins = Math.max(0, Math.min(Math.round((from - skipped) * by), most));
  const lead = (reverse ? made : channels).map((samples) =>
    samples.subarray(0, reverse ? begins : from),
  );
  if (isAll) return { ...loopOut(made, begins, frames), lead };
  const sounds = made.map((samples) => samples.subarray(begins, begins + goes));
  return { channels: cutTo(sounds, frames, sampleRate), lead, rest: [new Float32Array(0)] };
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
  const piece = takeOut(pad, audio, sampleRate);
  if (!piece.channels[0]?.length || piece.frames === 0) {
    return { ...settings, audio: { sampleRate, channels: [new Float32Array(1)] } };
  }

  const wanted = fits ? Math.round((pad.fitBeats * 60 * sampleRate) / bpm) : piece.frames;
  let channels: readonly Float32Array[];
  if (pad.mode === 'loop') {
    // Backwards, the beginning is where the end was, and what leads up to it is what came after.
    if (pad.reverse) turnRound(piece.channels);
    const { frames } = piece;
    const from = pad.reverse ? piece.channels[0].length - piece.from - frames : piece.from;
    const turned = { ...piece, from };
    const loop = fits
      ? fitLoop(turned, wanted, pad.reverse, sampleRate)
      : loopOut(
          turned.channels,
          from,
          piece.round ? frames : bestRound(turned.channels, turned, sampleRate),
        );
    channels = loop.channels;
    joinEnds(channels, loop.lead, loop.rest, sampleRate);
  } else {
    const own = piece.channels.map((samples) => samples.slice(0, piece.frames));
    channels = fitTo(own, wanted, pad.reverse, sampleRate);
    for (const samples of channels) fadeEnds(samples, sampleRate);
  }

  const gain =
    (evenGain(channels, sampleRate) * faderToGain(pad.level)) / faderToGain(DEFAULT_PAD_LEVEL);
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i += 1) samples[i] = samples[i]! * gain;
  }
  return { ...settings, audio: { sampleRate, channels } };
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

/** Not only those that can be chosen: a part of a loop lasts its share of the loop's. */
const isBeats = (value: unknown): value is number =>
  typeof value === 'number' && value > 0 && value <= FIT_BEATS[FIT_BEATS.length - 1]!;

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
  const pitch = clamp(number(semitones, 0), -MAX_PAD_SEMITONES, MAX_PAD_SEMITONES);
  const longest = mode === undefined ? OLD_MAX_PAD_SEC * 2 ** (pitch / 12) : MAX_PAD_SEC;
  return {
    takeId,
    name: word.slice(0, MAX_PAD_NAME).trim() || 'Sound',
    startSec: Math.max(0, start),
    lengthSec: clamp(Math.min(length, longest), MIN_PAD_SEC, MAX_PAD_SEC),
    semitones: pitch,
    level: clamp(number(level, DEFAULT_PAD_LEVEL), 0, 1),
    mode: PAD_MODES.find((known) => known === mode) ?? 'once',
    reverse: reverse === true,
    fitBeats: isBeats(fitBeats) ? fitBeats : null,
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
