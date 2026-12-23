/**
 * How long sound takes to leave the speaker and come back in through the
 * microphone: the shape of the test click, and finding it again in what was heard.
 */

/** The longest round trip looked for. Wireless headphones reach about a third of a second. */
export const MAX_ROUND_TRIP_SEC = 0.6;

/**
 * A quick upward chirp. It is high enough for a phone's speaker and to stand
 * clear of rumble and hum, and its sweep makes it unlike anything else in a room,
 * so it can be told apart even when it is quieter than the hiss.
 */
const CLICK_SEC = 0.012;
const CLICK_FROM_HZ = 2000;
const CLICK_TO_HZ = 6000;

/** The peak must stand this far above what is usual between clicks. Noise alone reaches about 3. */
const CLEAR = 5;
/** What counts as the sound arriving, before a louder echo: against the peak, and against the usual. */
const ARRIVAL = 0.5;
const ARRIVAL_CLEAR = 3.5;
/** Echoes of a room follow this closely. A stronger sound later than that is something else. */
const ROOM_SEC = 0.05;
/** Quieter than this (against full scale) is a microphone that hears nothing. */
const FAINTEST = 1e-4;

/** The click, its loudest near 1. With `turned`, every wave in it is a quarter further on. */
function chirp(sampleRate: number, turned: boolean): Float32Array<ArrayBuffer> {
  const wave = new Float32Array(Math.round(CLICK_SEC * sampleRate));
  const sweep = (CLICK_TO_HZ - CLICK_FROM_HZ) / CLICK_SEC;
  for (let i = 0; i < wave.length; i++) {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * (CLICK_FROM_HZ + (sweep / 2) * t) * t;
    const envelope = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (wave.length - 1));
    wave[i] = envelope * (turned ? Math.cos(phase) : Math.sin(phase));
  }
  return wave;
}

/** The sound to play at each of the times given to `measureRoundTrip`. */
export function clickWave(sampleRate: number): Float32Array<ArrayBuffer> {
  return chirp(sampleRate, false);
}

/**
 * The seconds from a click being played to its sound arriving. `samples` is
 * what was heard and `clickTimesSec` when each click was played, in seconds from
 * the first sample. Leave more than MAX_ROUND_TRIP_SEC between clicks, unevenly,
 * so that nothing regular can pass for them. Null when they are missing,
 * unclear, or do not agree.
 */
export function measureRoundTrip(
  samples: Float32Array,
  sampleRate: number,
  clickTimesSec: readonly number[],
): number | null {
  // One click proves nothing: there is no other to agree with it.
  if (clickTimesSec.length < 2) return null;

  // The likeness changes slowly next to the wave itself, so a few looks per wave are plenty.
  const step = Math.max(1, Math.floor(sampleRate / 12000));
  const looks = Math.floor((MAX_ROUND_TRIP_SEC * sampleRate) / step) + 1;
  const sine = chirp(sampleRate, false);
  const cosine = chirp(sampleRate, true);
  const perClick = clickTimesSec.map((time) =>
    likeness(samples, Math.round(time * sampleRate), sine, cosine, step, looks),
  );

  // For each delay, how clearly most of the clicks were heard there. A bang over one click
  // cannot raise this, and clicks that arrive at different delays cannot either.
  const agreed = new Float32Array(looks);
  const values = new Float32Array(perClick.length);
  const middle = Math.floor((perClick.length - 1) / 2);
  for (let look = 0; look < looks; look++) {
    for (let click = 0; click < values.length; click++)
      values[click] = perClick[click]?.[look] ?? 0;
    values.sort();
    agreed[look] = values[middle] ?? 0;
  }

  let best = 0;
  for (let look = 1; look < looks; look++) {
    if ((agreed[look] ?? 0) > (agreed[best] ?? 0)) best = look;
  }
  const peak = agreed[best] ?? 0;
  const usual = agreed.slice().sort()[looks >> 1] ?? 0;
  if (peak < FAINTEST || peak < CLEAR * usual) return null;

  // The first arrival is the direct sound. An echo off a desk or a wall can be the louder one.
  const enough = Math.max(ARRIVAL * peak, ARRIVAL_CLEAR * usual);
  let first = 0;
  while (first < best && !isArrival(agreed, first, enough)) first++;
  if ((best - first) * step > ROOM_SEC * sampleRate) return null;
  return (first * step) / sampleRate;
}

function isArrival(agreed: Float32Array, look: number, enough: number): boolean {
  const value = agreed[look] ?? 0;
  return value >= enough && value >= (agreed[look - 1] ?? 0) && value >= (agreed[look + 1] ?? 0);
}

/**
 * How much what was heard is like the click, at each delay after `from`, as the
 * loudness of the click found there. Comparing with the sine and the cosine
 * together makes it blind to how the speaker and microphone shift the wave.
 */
function likeness(
  samples: Float32Array,
  from: number,
  sine: Float32Array,
  cosine: Float32Array,
  step: number,
  looks: number,
): Float32Array {
  const found = new Float32Array(looks);
  let energy = 0;
  for (const value of sine) energy += value * value;
  for (let look = 0; look < looks; look++) {
    const at = from + look * step;
    // Not heard to the end: leave the rest at nothing.
    if (at < 0 || at + sine.length > samples.length) continue;
    let a = 0;
    let b = 0;
    for (let i = 0; i < sine.length; i++) {
      const sample = samples[at + i] ?? 0;
      a += sample * (sine[i] ?? 0);
      b += sample * (cosine[i] ?? 0);
    }
    found[look] = Math.hypot(a, b) / energy;
  }
  return found;
}
