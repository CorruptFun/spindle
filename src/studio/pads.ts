/**
 * Own sounds on the pads: a stretch of a recording, played higher or lower,
 * brought to about the loudness of the kit's sounds and put in place of one.
 */
import type { PcmAudio } from '@/engine/core/types';
import { PAD_COUNT, type PadSound } from '@/engine/sampler/types';
import { clamp, faderToGain } from '@/lib/audio-math';
import { resample } from '@/lib/resample';
import { LOUDNESS_WINDOW_SEC, PAD_PEAK_LIMIT, renderKit } from './kits';
import {
  DEFAULT_PAD_LEVEL,
  FIT_BEATS,
  MAX_PAD_SEMITONES,
  PAD_GROUPS,
  PAD_MODES,
  type OwnPad,
  type StudioProject,
} from './types';

/** The longest a pad may sound. It is held in memory, once for every pad. */
export const MAX_PAD_SEC = 10;
export const MIN_PAD_SEC = 0.01;
export const MAX_PAD_NAME = 12;
/** A take's id is a short thing. Anything longer is damage, and would be saved over and over. */
const MAX_ID_LENGTH = 100;

const PAD_GROUP_NUMBERS = Array.from({ length: PAD_GROUPS }, (_, i) => i + 1);

const FADE_IN_SEC = 0.002;
const FADE_OUT_SEC = 0.008;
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

function fadeEnds(samples: Float32Array, sampleRate: number): void {
  const last = samples.length - 1;
  const fadeIn = Math.max(1, Math.min(FADE_IN_SEC * sampleRate, last / 2));
  const fadeOut = Math.max(1, Math.min(FADE_OUT_SEC * sampleRate, last / 2));
  for (let i = 0; i < fadeIn && i <= last; i += 1) samples[i] = samples[i]! * (i / fadeIn);
  for (let i = 0; i < fadeOut && i <= last; i += 1) {
    samples[last - i] = samples[last - i]! * (i / fadeOut);
  }
}

/** One pad's sound from its recording, at the rate it will be played at. Silent when there is nothing there. */
export function cutPad(pad: OwnPad, audio: PcmAudio, sampleRate: number): PadSound {
  // resample goes no further than this, and no real recording asks it to.
  const ratio = clamp((sampleRate / audio.sampleRate) * 2 ** (-pad.semitones / 12), 1 / 64, 64);
  const from = Math.max(0, Math.round(pad.startSec * audio.sampleRate));
  const frames = Math.min(
    Math.round(pad.lengthSec * audio.sampleRate),
    Math.floor((MAX_PAD_SEC * sampleRate) / ratio),
  );
  const channels = audio.channels.map((samples) =>
    resample(samples.subarray(from, from + Math.max(0, frames)), ratio),
  );
  if (!channels[0]?.length) return { audio: { sampleRate, channels: [new Float32Array(1)] } };

  for (const samples of channels) fadeEnds(samples, sampleRate);
  let peak = 0;
  for (const samples of channels) for (const v of samples) peak = Math.max(peak, Math.abs(v));
  if (peak > 0) {
    const even = Math.min(
      10 ** (LOUDNESS_DB / 20) / loudness(channels, sampleRate),
      PAD_PEAK_LIMIT / peak,
      10 ** (MAX_BOOST_DB / 20),
    );
    const gain = (even * faderToGain(pad.level)) / faderToGain(DEFAULT_PAD_LEVEL);
    for (const samples of channels) {
      for (let i = 0; i < samples.length; i += 1) samples[i] = samples[i]! * gain;
    }
  }
  return { audio: { sampleRate, channels } };
}

/**
 * Every pad's sound: the kit's, with own ones in place of them. A pad whose
 * recording is not there, or not yet, has the kit's. The arrays are new on
 * every call, so the pad bank can take them.
 */
export function renderPads(
  kitId: string,
  pads: StudioProject['pads'],
  audioOf: (takeId: string) => PcmAudio | null | undefined,
  sampleRate: number,
): PadSound[] {
  return renderKit(kitId, sampleRate).map((sound, index) => {
    const pad = pads?.[index];
    const audio = pad && audioOf(pad.takeId);
    return audio ? { ...sound, ...cutPad(pad, audio, sampleRate) } : sound;
  });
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

/** How finely a recording is listened to for its beginning. */
const LISTEN_SEC = 0.001;
/** Kept ahead of it, so that the very start of a hit is not shaved off. */
const LEAD_SEC = 0.003;

/**
 * Where the first sound in a recording begins, in seconds: a hand that has just
 * pressed Record is not on the drum yet. 0 when it begins at once, or not at all.
 */
export function soundStart(channels: readonly Float32Array[], sampleRate: number): number {
  const block = Math.max(1, Math.round(LISTEN_SEC * sampleRate));
  const peaks = new Float32Array(Math.ceil((channels[0]?.length ?? 0) / block));
  for (const samples of channels) {
    for (let i = 0; i < samples.length; i += 1) {
      const at = Math.floor(i / block);
      peaks[at] = Math.max(peaks[at] ?? 0, Math.abs(samples[i]!));
    }
  }
  const sorted = peaks.slice().sort();
  const loudest = sorted[sorted.length - 1] ?? 0;
  if (loudest === 0) return 0;
  // Above the noise of the room, which is what the quietest fifth of it is taken for.
  const noise = sorted[Math.floor(sorted.length / 5)] ?? 0;
  const loud = Math.max(loudest * 0.05, Math.min(noise * 4, loudest / 2));
  const first = peaks.findIndex((level) => level >= loud);
  return Math.max(0, (first * block) / sampleRate - LEAD_SEC);
}
