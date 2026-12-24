import { finish, type Steps } from './steps';
import { lowVoiceSteps, mixOf, voiceBandSteps } from './voice-band';

export interface PitchTrack {
  /** Frame `n` tells of the moment `n * hopSec`, and a little to each side of it. */
  readonly hopSec: number;
  /** The pitch of each frame, 0 where there is no clear note. */
  readonly hz: Float32Array;
  /** How loud each frame is (RMS). */
  readonly level: Float32Array;
}

/** From a low bass to the top of a soprano. */
const LOWEST_HZ = 65;
const HIGHEST_HZ = 1100;
const HOP_SEC = 0.005;

/** Hops one frame listens to on each side: 20 ms, shorter than any note and longer than any wobble. */
const REACH = 4;
/** Frames worked out at a time, to keep the memory small however long the take is. */
const BATCH = 512;
/** Guesses kept for each frame. The last word goes to the smoothest path through them. */
const GUESSES = 8;
/** Below this a repeat is too poor to be a voice. */
const WORST_REPEAT = 0.3;

/** How much each frame has to repeat itself to count as a note... */
const CLEAR_REPEAT = 0.52;
/** ...and what an octave is worth, since a sound that repeats after T also does after 2T. */
const HIGHER_IS_BETTER = 0.012;
/** The price of jumping an octave from one frame to the next, and of starting or ending a note. */
const JUMP_PRICE = 0.9;
const START_PRICE = 0.3;

/** Quieter than this is never a voice, however quiet the rest is. */
const SILENCE = 0.0004;

/**
 * Finds the note a voice is singing at every moment.
 *
 * Each frame is compared with itself a little later, for every pitch a voice
 * can have, which leaves a few guesses: the true one, an octave below, and
 * whatever the breath and the room add. The path through the guesses that jumps
 * the least then settles it, frame by frame, notes and gaps alike.
 */
export function detectPitch(samples: Float32Array, sampleRate: number): PitchTrack {
  return finish(pitchSteps(samples, sampleRate));
}

export function* pitchSteps(samples: Float32Array, sampleRate: number): Steps<PitchTrack> {
  return yield* followPitch(yield* hearVoice([samples], sampleRate));
}

/** All of a recording that it takes to find its pitch: a third of it, so the recording can go. */
export interface HeardVoice {
  readonly voice: Float32Array;
  readonly sampleRate: number;
  /** Samples of `voice` from one frame to the next. */
  readonly hop: number;
  readonly level: Float32Array;
}

export function* hearVoice(
  channels: readonly Float32Array[],
  sampleRate: number,
): Steps<HeardVoice> {
  const band = yield* voiceBandSteps(channels, sampleRate);
  const hop = Math.max(1, Math.round(band.sampleRate * HOP_SEC));
  const frames = Math.ceil(band.samples.length / hop);
  const level = measureLevel(channels, hop * band.step, frames);
  const voice = yield* lowVoiceSteps(band.samples, band.sampleRate, band.samples);
  return { voice, sampleRate: band.sampleRate, hop, level };
}

export function* followPitch({ voice, sampleRate, hop, level }: HeardVoice): Steps<PitchTrack> {
  const hopSec = hop / sampleRate;
  const frames = level.length;
  if (frames === 0) return { hopSec, hz: new Float32Array(0), level };
  const gate = findGate(measureLevel([voice], hop, frames));
  const guesses = yield* listen(voice, sampleRate, hop, frames);
  return { hopSec, hz: yield* settle(guesses, gate, sampleRate, frames), level };
}

/** RMS around each frame, two hops to each side. */
function measureLevel(
  channels: readonly Float32Array[],
  hop: number,
  frames: number,
): Float32Array {
  const energy = new Float64Array(frames);
  const length = channels[0]?.length ?? 0;
  for (let f = 0; f < frames; f += 1) {
    const samples = mixOf(channels, f * hop, Math.min(length, (f + 1) * hop));
    let sum = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const x = samples[i]! || 0;
      sum += x * x;
    }
    energy[f] = sum;
  }
  const level = new Float32Array(frames);
  for (let f = 0; f < frames; f += 1) {
    let sum = 0;
    for (let b = Math.max(0, f - 2); b < Math.min(frames, f + 2); b += 1) sum += energy[b]!;
    const from = Math.max(0, (f - 2) * hop);
    const to = Math.min(length, (f + 2) * hop);
    level[f] = Math.sqrt(sum / Math.max(1, to - from));
  }
  return level;
}

/** How loud a frame must be to be part of the singing, judged from the take itself. */
function findGate(level: Float32Array): Float32Array {
  const sorted = level.slice().sort();
  const loud = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  const quiet = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  // The quietest parts are the room, unless the singing never stops.
  const floor = Math.min(Math.max(quiet * 2, loud * 0.004), loud * 0.03);
  const gate = Math.max(SILENCE, floor);
  return level.map((value) => Math.min(1, value / gate));
}

interface Guesses {
  /** Samples until the sound repeats, GUESSES for each frame, 0 for none. */
  readonly lag: Float32Array;
  /** How well it repeats, 0..1. */
  readonly repeat: Float32Array;
}

function* listen(
  voice: Float32Array,
  sampleRate: number,
  hop: number,
  frames: number,
): Steps<Guesses> {
  const shortest = Math.max(2, Math.floor(sampleRate / HIGHEST_HZ) - 1);
  const longest = Math.ceil(sampleRate / LOWEST_HZ) + 1;
  const lags = longest - shortest + 1;
  const guesses: Guesses = {
    lag: new Float32Array(frames * GUESSES),
    repeat: new Float32Array(frames * GUESSES),
  };

  const bell = new Float64Array(2 * REACH);
  for (let b = 0; b < bell.length; b += 1) {
    bell[b] = Math.sin((Math.PI * (b + 0.5)) / bell.length) ** 2;
  }

  // The stretch of sound one batch needs, with silence beyond both ends of the take.
  const blocks = BATCH + 2 * REACH;
  const margin = longest + 1;
  const sound = new Float32Array(blocks * hop + 2 * margin);
  const energy = new Float64Array(sound.length + 1);
  const alike = new Float64Array(blocks);
  const total = new Float64Array(blocks);
  const rows = new Float32Array(BATCH * lags);

  for (let first = 0; first < frames; first += BATCH) {
    const count = Math.min(BATCH, frames - first);
    const origin = (first - REACH) * hop - margin;
    for (let i = 0; i < sound.length; i += 1) {
      const x = voice[origin + i] ?? 0;
      sound[i] = x;
      energy[i + 1] = energy[i]! + x * x;
    }

    for (let l = 0; l < lags; l += 1) {
      const lag = shortest + l;
      // Both halves of every pair lie evenly around the frame, so a slide is not heard early.
      let i = margin - (lag >> 1);
      for (let b = 0; b < count + 2 * REACH; b += 1) {
        const end = i + hop;
        total[b] = energy[end]! - energy[i]! + energy[end + lag]! - energy[i + lag]!;
        let sum = 0;
        for (; i < end; i += 1) sum += sound[i]! * sound[i + lag]!;
        alike[b] = sum;
      }
      for (let f = 0; f < count; f += 1) {
        let same = 0;
        let all = 1e-9;
        for (let b = 0; b < bell.length; b += 1) {
          same += bell[b]! * alike[f + b]!;
          all += bell[b]! * total[f + b]!;
        }
        rows[f * lags + l] = (2 * same) / all;
      }
      if (l % 32 === 31) yield;
    }

    for (let f = 0; f < count; f += 1) {
      const row = rows.subarray(f * lags, (f + 1) * lags);
      pickGuesses(row, shortest, guesses, (first + f) * GUESSES);
    }
  }
  return guesses;
}

/** Keeps the best peaks of one frame's row, best first is not promised. */
function pickGuesses(row: Float32Array, shortest: number, guesses: Guesses, at: number): void {
  const { lag, repeat } = guesses;
  let used = 0;
  for (let l = 1; l < row.length - 1; l += 1) {
    const here = row[l]!;
    if (here < WORST_REPEAT || here < row[l - 1]! || here <= row[l + 1]!) continue;
    const peak = peakBetween(row, l);
    let place = at + used;
    if (used < GUESSES) {
      used += 1;
    } else {
      // Full: the worst one goes, if this is better.
      place = at;
      for (let g = 1; g < GUESSES; g += 1) {
        if (worth(repeat[at + g]!, lag[at + g]!) < worth(repeat[place]!, lag[place]!)) {
          place = at + g;
        }
      }
      if (worth(peak.height, shortest + peak.place) <= worth(repeat[place]!, lag[place]!)) continue;
    }
    lag[place] = sharpen(row, shortest, shortest + peak.place, peak.height);
    repeat[place] = Math.min(1, peak.height);
  }
}

/** The top of the curve through three points: where it is, and how high. */
function peakBetween(row: Float32Array, l: number): { place: number; height: number } {
  const before = row[l - 1]!;
  const here = row[l]!;
  const after = row[l + 1]!;
  const bend = before - 2 * here + after;
  const shift = bend < 0 ? (0.5 * (before - after)) / bend : 0;
  return { place: l + shift, height: here - 0.25 * (before - after) * shift };
}

/**
 * A high note repeats after a handful of samples, too few to measure it well.
 * Several repeats on, the same error counts for a fraction of it.
 */
function sharpen(row: Float32Array, shortest: number, lag: number, height: number): number {
  let best = lag;
  for (let times = 2; times * lag < 100; times += 1) {
    const near = Math.round(times * best) - shortest;
    if (near + 2 >= row.length) break;
    let top = near;
    for (let l = near - 1; l <= near + 1; l += 1) if (row[l]! > row[top]!) top = l;
    if (row[top]! < 0.85 * height) break;
    const refined = (shortest + peakBetween(row, top).place) / times;
    if (Math.abs(refined - lag) > 0.03 * lag) break;
    best = refined;
  }
  return best;
}

function worth(repeat: number, lag: number): number {
  return repeat - HIGHER_IS_BETTER * Math.log2(lag);
}

/** The path through the guesses that is worth the most. State 0 is "no note". */
function* settle(
  guesses: Guesses,
  loudness: Float32Array,
  sampleRate: number,
  frames: number,
): Steps<Float32Array> {
  const states = GUESSES + 1;
  const cameFrom = new Uint8Array(frames * states);
  const octave = new Float32Array(frames * GUESSES);
  let score = new Float64Array(states);
  let next = new Float64Array(states);
  // Worth of a note that is just clear enough, about the middle of the range.
  const nothing = CLEAR_REPEAT - HIGHER_IS_BETTER * Math.log2(sampleRate / 250);

  for (let f = 0; f < frames; f += 1) {
    const row = f * GUESSES;
    let bestVoiced = -Infinity;
    let bestState = 0;
    for (let s = 1; s < states; s += 1) {
      if (score[s]! > bestVoiced) {
        bestVoiced = score[s]!;
        bestState = s;
      }
    }

    // Quiet frames have to be clearer to count.
    const quiet = 1 - loudness[f]!;
    const stay = score[0]!;
    const stop = bestVoiced - START_PRICE;
    next[0] = Math.max(stay, stop) + nothing + 0.6 * quiet;
    cameFrom[f * states] = stay >= stop ? 0 : bestState;

    for (let g = 0; g < GUESSES; g += 1) {
      const lag = guesses.lag[row + g]!;
      if (lag === 0) {
        next[g + 1] = -Infinity;
        continue;
      }
      const height = Math.log2(lag);
      octave[row + g] = height;
      let best = score[0]! - START_PRICE;
      let from = 0;
      if (f > 0) {
        for (let p = 0; p < GUESSES; p += 1) {
          const before = score[p + 1]!;
          if (before <= best) continue;
          const value = before - JUMP_PRICE * Math.abs(octave[row - GUESSES + p]! - height);
          if (value > best) {
            best = value;
            from = p + 1;
          }
        }
      }
      next[g + 1] = best + worth(guesses.repeat[row + g]!, lag);
      cameFrom[f * states + g + 1] = from;
    }
    [score, next] = [next, score];
    if (f % 4096 === 4095) yield;
  }

  let state = 0;
  for (let s = 1; s < states; s += 1) if (score[s]! > score[state]!) state = s;
  const hz = new Float32Array(frames);
  for (let f = frames - 1; f >= 0; f -= 1) {
    if (state > 0) hz[f] = sampleRate / guesses.lag[f * GUESSES + state - 1]!;
    state = cameFrom[f * states + state]!;
  }
  return hz;
}
