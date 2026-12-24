/**
 * What a clap sounds like in a room, a steel plate and a hall: made, not
 * recorded, so there is nothing to load. Noise that dies away, losing its top
 * end first, different in each ear. Always the same noise, so that a song
 * sounds the same every time. No Web Audio here.
 */
import type { ReverbKind } from './types';

interface Space {
  /** Until it has died away by 60 dB. */
  readonly ringSec: number;
  /** Before the first of it is heard. */
  readonly waitSec: number;
  /** A big space takes a moment to fill. */
  readonly swellSec: number;
  /** Nothing above the first at the start and above the second in the end, and how fast that goes. */
  readonly brightHz: number;
  readonly darkHz: number;
  readonly darkenSec: number;
}

const SPACES: Readonly<Record<ReverbKind, Space>> = {
  room: {
    ringSec: 0.6,
    waitSec: 0.004,
    swellSec: 0.002,
    brightHz: 7000,
    darkHz: 2200,
    darkenSec: 0.12,
  },
  plate: {
    ringSec: 1.8,
    waitSec: 0.01,
    swellSec: 0.003,
    brightHz: 12000,
    darkHz: 3000,
    darkenSec: 0.45,
  },
  hall: {
    ringSec: 3.5,
    waitSec: 0.024,
    swellSec: 0.03,
    brightHz: 7000,
    darkHz: 1400,
    darkenSec: 0.7,
  },
};

/** Rumble in the tail only muddies the mix. */
const LOW_CUT_HZ = 110;
/** Loudness is matched by what is left below this, where most of the power of music is. */
const WEIGH_HZ = 1000;
/** The last part goes to nothing, so that the end cannot be heard. */
const FADE_PART = 0.15;

/** How long each kind goes on, all told. */
export const REVERB_SEC: Readonly<Record<ReverbKind, number>> = {
  room: lengthOf(SPACES.room),
  plate: lengthOf(SPACES.plate),
  hall: lengthOf(SPACES.hall),
};

function lengthOf({ waitSec, ringSec }: Space): number {
  return waitSec + ringSec;
}

/**
 * Left and right. Music sent in at some level comes out at about the same
 * level, in every kind.
 */
export function reverbImpulse(
  kind: ReverbKind,
  sampleRate: number,
): [left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>] {
  const space = SPACES[kind];
  // Every curve below is a running product: a power for each sample would take ten times as long.
  const follow = (hz: number) => 1 - Math.exp((-2 * Math.PI * hz) / sampleRate);
  const shrink = (seconds: number) => Math.exp(-1 / (seconds * sampleRate));
  const frames = Math.round(lengthOf(space) * sampleRate);
  const start = Math.round(space.waitSec * sampleRate);
  const fadeFrom = Math.round(frames * (1 - FADE_PART));
  const fall = 10 ** (-3 / (space.ringSec * sampleRate));
  const swell = shrink(space.swellSec);
  const darken = shrink(space.darkenSec);
  const dark = follow(space.darkHz);
  const cut = follow(LOW_CUT_HZ);
  const weigh = follow(WEIGH_HZ);

  const make = (seed: number) => {
    const out = new Float32Array(frames);
    let random = seed;
    let level = 1;
    let unfilled = 1;
    let brighter = follow(space.brightHz) - dark;
    let smooth = 0;
    let low = 0;
    let weighed = 0;
    let power = 0;
    for (let i = start; i < frames; i += 1) {
      random ^= random << 13;
      random ^= random >>> 17;
      random ^= random << 5;
      smooth += (dark + brighter) * (random / 0x80000000 - smooth);
      low += cut * (smooth - low);
      unfilled *= swell;
      let sample = (smooth - low) * level * (1 - unfilled);
      if (i > fadeFrom) sample *= (frames - 1 - i) / (frames - 1 - fadeFrom);
      out[i] = sample;
      weighed += weigh * (sample - weighed);
      power += weighed * weighed;
      level *= fall;
      brighter *= darken;
    }
    // Against a single click of full height, weighed in the same way.
    const gain = Math.sqrt(weigh / (2 - weigh) / power);
    for (let i = start; i < frames; i += 1) out[i]! *= gain;
    return out;
  };
  return [make(0x2f6e2b1), make(0x5bd1e995)];
}
