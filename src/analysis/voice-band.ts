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
  return finish(voiceBandSteps([recording], sampleRate));
}

/** Of two channels it is the voice in the middle: half of each. */
export function* voiceBandSteps(
  channels: readonly Float32Array[],
  sampleRate: number,
): Steps<VoiceBand> {
  const step = Math.max(1, Math.round(sampleRate / LISTENING_RATE));
  const length = channels[0]?.length ?? 0;
  const samples = new Float32Array(Math.ceil(length / step));
  if (step === 1) {
    for (let from = 0; from < samples.length; from += AT_ONCE) {
      const to = Math.min(samples.length, from + AT_ONCE);
      const recording = mixOf(channels, from, to);
      for (let n = from; n < to; n += 1) samples[n] = recording[n - from]! || 0;
    }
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
    const to = Math.min(samples.length, from + AT_ONCE);
    const start = Math.max(0, from * step - reach);
    const recording = mixOf(channels, start, Math.min(length, to * step + reach));
    thinOut(recording, start, samples, step, filter, from, to);
    yield;
  }
  return { samples, sampleRate: sampleRate / step, step };
}

/** What is heard of both channels together from one sample to another. Of one channel, that part of it. */
export function mixOf(channels: readonly Float32Array[], from: number, to: number): Float32Array {
  const [left, right] = channels.map((channel) => channel.subarray(from, to));
  return left && right ? left.map((x, i) => (x + right[i]!) / 2) : (left ?? new Float32Array(0));
}

/** `recording` is the part of it that is needed, from sample `start` on. */
function thinOut(
  recording: Float32Array,
  start: number,
  samples: Float32Array,
  step: number,
  filter: Float64Array,
  from: number,
  to: number,
): void {
  const reach = filter.length - 1;
  const last = recording.length - 1;
  for (let n = from; n < to; n += 1) {
    const centre = n * step - start;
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

/** `into` may be the samples themselves, when they are not needed any more. */
export function* lowVoiceSteps(
  samples: Float32Array,
  sampleRate: number,
  into: Float32Array = new Float32Array(samples.length),
): Steps<Float32Array> {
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

  // The average looks a little ahead, so it is always `reach` samples behind the high-pass.
  const high = new Float32Array(4 * AT_ONCE + 2 * reach);
  for (let from = 0; from < samples.length + reach; from += 4 * AT_ONCE) {
    high.copyWithin(0, 4 * AT_ONCE);
    for (let i = 0; i < 4 * AT_ONCE; i += 1) {
      if (from + i >= samples.length) {
        high[2 * reach + i] = 0;
        continue;
      }
      const x = samples[from + i]!;
      const y = norm * (x - 2 * x1 + x2) - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      high[2 * reach + i] = y;
    }
    const to = Math.min(samples.length, from + 4 * AT_ONCE - reach);
    for (let n = Math.max(0, from - reach); n < to; n += 1) {
      const centre = n - from + 2 * reach;
      let y = high[centre]!;
      for (let k = 1; k <= reach; k += 1) y += bell[k]! * (high[centre - k]! + high[centre + k]!);
      into[n] = y / sum;
    }
    yield;
  }
  return into;
}
