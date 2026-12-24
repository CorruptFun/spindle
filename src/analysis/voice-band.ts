import { finish, type Steps } from './steps';

/** Fast enough to follow a voice, slow enough to be quick: all the listening is done near this rate. */
const LISTENING_RATE = 16_000;
/** Zero crossings on each side of the low-pass filter. */
const FILTER_REACH = 8;

/** Samples that are worked out before letting go of the thread. */
const AT_ONCE = 8192;

export interface VoiceBand {
  /** Sample `n` here is sample `n * step` of the recording. */
  readonly samples: Float32Array;
  readonly sampleRate: number;
  readonly step: number;
}

/**
 * The part of a recording where a voice lives, with fewer samples: every
 * `step`-th one, after taking out what could not be told apart at the lower
 * rate. Nothing moves in time. A sample that is not a number counts as silence.
 */
export function toVoiceBand(recording: Float32Array, sampleRate: number): VoiceBand {
  return finish(voiceBandSteps(recording, sampleRate));
}

export function* voiceBandSteps(recording: Float32Array, sampleRate: number): Steps<VoiceBand> {
  const step = Math.max(1, Math.round(sampleRate / LISTENING_RATE));
  const samples = new Float32Array(Math.ceil(recording.length / step));
  if (step === 1) {
    for (let n = 0; n < samples.length; n += 1) samples[n] = recording[n]! || 0;
    return { samples, sampleRate, step };
  }

  const reach = FILTER_REACH * step;
  const filter = new Float64Array(reach + 1);
  let sum = 0;
  for (let i = 0; i <= reach; i += 1) {
    const x = (0.9 * i) / step;
    const window = 0.5 + 0.5 * Math.cos((Math.PI * i) / (reach + 1));
    filter[i] = window * (i === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
    sum += i === 0 ? filter[i]! : 2 * filter[i]!;
  }
  for (let i = 0; i <= reach; i += 1) filter[i] = filter[i]! / sum;

  for (let from = 0; from < samples.length; from += AT_ONCE) {
    thinOut(recording, samples, step, filter, from, Math.min(samples.length, from + AT_ONCE));
    yield;
  }
  return { samples, sampleRate: sampleRate / step, step };
}

function thinOut(
  recording: Float32Array,
  samples: Float32Array,
  step: number,
  filter: Float64Array,
  from: number,
  to: number,
): void {
  const reach = filter.length - 1;
  const last = recording.length - 1;
  for (let n = from; n < to; n += 1) {
    const centre = n * step;
    let y = filter[0]! * (recording[centre]! || 0);
    const inside = centre >= reach && centre + reach <= last;
    for (let i = 1; i <= reach; i += 1) {
      const before = inside || centre >= i ? recording[centre - i]! || 0 : 0;
      const after = inside || centre + i <= last ? recording[centre + i]! || 0 : 0;
      y += filter[i]! * (before + after);
    }
    samples[n] = y;
  }
}

/**
 * Takes out rumble and mains hum below the voice, and softens everything above
 * its lower partials, where breath and consonants are louder than the note.
 */
export function keepLowVoice(samples: Float32Array, sampleRate: number): Float32Array {
  return finish(lowVoiceSteps(samples, sampleRate));
}

export function* lowVoiceSteps(samples: Float32Array, sampleRate: number): Steps<Float32Array> {
  // Second-order high-pass (Butterworth).
  const w = Math.tan((Math.PI * 60) / sampleRate);
  const norm = 1 / (1 + Math.SQRT2 * w + w * w);
  const a1 = 2 * (w * w - 1) * norm;
  const a2 = (1 - Math.SQRT2 * w + w * w) * norm;
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  // A short bell-shaped average, down 6 dB at about 1.2 kHz.
  const reach = Math.max(1, Math.round(sampleRate / 2500));
  const bell = new Float64Array(reach + 1);
  let sum = 0;
  for (let i = 0; i <= reach; i += 1) {
    bell[i] = 0.5 + 0.5 * Math.cos((Math.PI * i) / (reach + 1));
    sum += i === 0 ? 1 : 2 * bell[i]!;
  }

  const high = new Float32Array(samples.length + 2 * reach);
  for (let i = 0; i < samples.length; i += 1) {
    const x = samples[i]!;
    const y = norm * (x - 2 * x1 + x2) - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    high[i + reach] = y;
  }
  yield;
  const out = new Float32Array(samples.length);
  for (let from = 0; from < out.length; from += 4 * AT_ONCE) {
    soften(high, out, bell, sum, from, Math.min(out.length, from + 4 * AT_ONCE));
    yield;
  }
  return out;
}

function soften(
  high: Float32Array,
  out: Float32Array,
  bell: Float64Array,
  sum: number,
  from: number,
  to: number,
): void {
  const reach = bell.length - 1;
  for (let i = from; i < to; i += 1) {
    const centre = i + reach;
    let y = high[centre]!;
    for (let k = 1; k <= reach; k += 1) y += bell[k]! * (high[centre - k]! + high[centre + k]!);
    out[i] = y / sum;
  }
}
