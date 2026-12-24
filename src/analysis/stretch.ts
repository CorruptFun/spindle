/**
 * Making a sound longer or shorter at the same pitch: a loop to fit the beat.
 *
 * The sound is taken apart into its pitches, many times a second, and put
 * together again with these pictures further apart or closer together. Each
 * pitch carries on in the step it had, and what lies around it moves along, so
 * a steady tone stays one (a phase vocoder that locks phases to the peaks).
 *
 * That alone would smear drums. So the sound is first cut where something
 * begins (findHits). Every part starts out exactly as it was recorded, at the
 * place where it belongs, and only what follows the attack is stretched. No
 * part hears the next one coming.
 */
import { Fourier } from './fourier';
import { findHits, isNextPeriod, withCloseHits } from './hits';

export const LEAST_STRETCH = 0.5;
export const MOST_STRETCH = 2;

/** The longest picture of the sound. Low notes need it long, hits that follow each other fast need it short. */
const PICTURE_SEC = 0.085;
/** Pictures over each other at any place. */
const OVERLAP = 4;
/** How small a sound still counts as a hit. One too many does no harm. */
const SENSITIVITY = 0.7;
/** Stretched by no more than this, nothing within 50 ms of a hit is out of place by more than 4 ms. */
const LITTLE = 0.08;
/** Parts that would come out shorter than this are not worth a cut. */
const LEAST_PART_SEC = 0.009;
/**
 * What was left as it was at a hit is made up for by the time that twice as much
 * has been heard, or squeezed, over this many times as long. So a hit that was
 * not found is only out of place where it is right behind another.
 */
const SQUEEZED_IN = 0.7;
/** The new part has taken over this long before its hit, and does so over this long. */
const EARLY_SEC = 0.002;
const JOIN_SEC = 0.005;
/** A part does not listen this close to the next hit, which may have begun a little sooner than was found. */
const GUARD_SEC = 0.004;

/** One hit and what follows it, in samples, before and after. */
interface Part {
  readonly from: number;
  readonly to: number;
  readonly outFrom: number;
  readonly outTo: number;
}

/**
 * `ratio` is output length over input length, LEAST_STRETCH to MOST_STRETCH.
 * The result has exactly the length asked for, and both sides stay together.
 */
export function stretch(
  channels: readonly Float32Array[],
  sampleRate: number,
  ratio: number,
): Float32Array<ArrayBuffer>[] {
  if (!(ratio >= LEAST_STRETCH && ratio <= MOST_STRETCH)) {
    throw new RangeError(`Cannot stretch by ${ratio}`);
  }
  const frames = channels[0]?.length ?? 0;
  const length = Math.round(frames * ratio);
  if (length === frames || frames < 2) {
    return channels.map((samples) => {
      const same = new Float32Array(length);
      same.set(samples.subarray(0, length));
      return same;
    });
  }

  const out = channels.map(() => new Float32Array(length));
  const parts = partsOf(channels, sampleRate, frames, length);
  const early = Math.round(EARLY_SEC * sampleRate);
  const join = Math.max(1, Math.round(JOIN_SEC * sampleRate));
  parts.forEach((part, index) => {
    const lead = index === 0 ? 0 : early + join;
    const made = stretchPart(channels, sampleRate, part, lead);
    const begins = part.outFrom - lead;
    for (let c = 0; c < out.length; c += 1) {
      const samples = made[c]!;
      const to = out[c]!;
      for (let i = 0; i < samples.length; i += 1) {
        const at = begins + i;
        if (at < 0 || at >= length) continue;
        // What is there already is the part before, which goes on until this one has taken over.
        const share = index === 0 || i >= join ? 1 : (i + 0.5) / join;
        to[at] = to[at]! * (1 - share) + samples[i]! * share;
      }
    }
  });
  return out;
}

function partsOf(
  channels: readonly Float32Array[],
  sampleRate: number,
  frames: number,
  length: number,
): Part[] {
  const ratio = length / frames;
  const least = (LEAST_PART_SEC * sampleRate) / Math.min(1, ratio);
  const starts = [0];
  const found = findHits(channels, sampleRate, SENSITIVITY).filter(
    (sec) => !isNextPeriod(channels, sampleRate, sec),
  );
  // Close to its own length a small hit right behind a big one stays where it is well enough.
  const isMuch = Math.abs(ratio - 1) > LITTLE;
  for (const sec of isMuch ? withCloseHits(channels, sampleRate, found) : found) {
    const at = Math.round(sec * sampleRate);
    if (at - starts.at(-1)! >= least && frames - at >= least) starts.push(at);
  }
  return starts.map((from, i) => {
    const to = starts[i + 1] ?? frames;
    return { from, to, outFrom: Math.round(from * ratio), outTo: Math.round(to * ratio) };
  });
}

/** Instruments for one size of picture, made once and used again. */
interface Tools {
  readonly fourier: Fourier;
  readonly window: Float64Array;
}
const tools = new Map<number, Tools>();

function toolsFor(size: number): Tools {
  let made = tools.get(size);
  if (!made) {
    const window = Float64Array.from(
      { length: size },
      (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size),
    );
    made = { fourier: new Fourier(size), window };
    tools.set(size, made);
  }
  return made;
}

function sizeFor(part: Part, sampleRate: number): number {
  let size = 2 ** Math.round(Math.log2(PICTURE_SEC * sampleRate));
  const shortest = Math.min(part.to - part.from, part.outTo - part.outFrom);
  while (size > 256 && size > shortest * 0.7) size /= 2;
  return size;
}

/**
 * Where in a part to listen for what is to be heard at a place in it. After
 * `keep` it is ahead or behind, and gets back in line soon.
 */
function placeFor(inside: number, outside: number, keep: number): (at: number) => number {
  const slope = inside / outside;
  const off = keep * (1 - slope);
  const over = Math.min(keep * Math.max(SQUEEZED_IN, 2 / slope - 1), outside - keep);
  return (at) => {
    if (at <= keep) return at;
    return at * slope + off * Math.max(0, 1 - (at - keep) / over);
  };
}

/** One part at its new length, from `lead` samples before it. Both sides are turned alike, so that they stay in place. */
function stretchPart(
  channels: readonly Float32Array[],
  sampleRate: number,
  part: Part,
  lead: number,
): Float64Array[] {
  const size = sizeFor(part, sampleRate);
  const { fourier, window } = toolsFor(size);
  const half = size / 2;
  const hop = size / OVERLAP;
  const [inside, outside] = [part.to - part.from, part.outTo - part.outFrom];
  /** This much after the hit is left as it was: until a picture no longer has the hit in it. */
  const keep = Math.min(half, 0.5 * Math.min(inside, outside));
  const placeOf = placeFor(inside, outside, keep);

  const total = lead + outside;
  const made = channels.map(() => new Float64Array(total));
  const weight = new Float64Array(total);

  const end =
    part.to >= channels[0]!.length ? part.to : part.to - Math.round(GUARD_SEC * sampleRate);
  /** Beyond the ends of the part it is heard as in a mirror: as loud, and with nothing new in it. */
  const mirrored = (i: number, floor: number): number => {
    const at = i < end ? i : 2 * end - 1 - i;
    return at >= floor ? at : Math.min(end - 1, 2 * floor - at);
  };

  const bins = half + 1;
  const spectra = channels.map(() => ({
    re: new Float64Array(size),
    im: new Float64Array(size),
    /** The picture here, and one hop before it. */
    hereRe: new Float64Array(bins),
    hereIm: new Float64Array(bins),
    pastRe: new Float64Array(bins),
    pastIm: new Float64Array(bins),
    /** What was put down last. */
    outRe: new Float64Array(bins),
    outIm: new Float64Array(bins),
  }));
  const power = new Float64Array(bins);

  const first = Math.floor((-lead - half) / hop) + 1;
  for (let m = first; m * hop - half < outside; m += 1) {
    const centre = m * hop;
    const place = Math.round(placeOf(centre));
    const at = part.from + place - half;
    // Once the sound is stretched, the hit itself must not be heard in it again.
    const floor = place <= keep ? 0 : part.from + Math.round(keep * 0.5);
    power.fill(0);
    for (let c = 0; c < channels.length; c += 1) {
      const samples = channels[c]!;
      const s = spectra[c]!;
      const plain = at - hop >= floor && at + size <= end;
      for (let i = 0; i < size; i += 1) {
        const here = at + i;
        const past = here - hop;
        const w = window[i]!;
        if (plain) {
          s.re[i] = w * samples[here]!;
          s.im[i] = w * samples[past]!;
        } else {
          s.re[i] = here < 0 ? 0 : w * (samples[mirrored(here, floor)] ?? 0);
          s.im[i] = past < 0 ? 0 : w * (samples[mirrored(past, floor)] ?? 0);
        }
      }
      fourier.forward(s.re, s.im);
      for (let k = 0; k < bins; k += 1) {
        const mirror = k === 0 ? 0 : size - k;
        const a = s.re[k]!;
        const b = s.im[k]!;
        const x = s.re[mirror]!;
        const y = s.im[mirror]!;
        const re = (a + x) / 2;
        const im = (b - y) / 2;
        s.hereRe[k] = re;
        s.hereIm[k] = im;
        s.pastRe[k] = (b + y) / 2;
        s.pastIm[k] = (x - a) / 2;
        power[k] = power[k]! + re * re + im * im;
      }
    }
    turn(spectra, power, m === first);
    putDown(spectra, fourier, window, made, weight, lead + centre - half);
  }
  for (const samples of made) {
    for (let i = 0; i < total; i += 1) samples[i] = samples[i]! / Math.max(1e-6, weight[i]!);
  }
  return made;
}

interface Spectrum {
  readonly re: Float64Array;
  readonly im: Float64Array;
  readonly hereRe: Float64Array;
  readonly hereIm: Float64Array;
  readonly pastRe: Float64Array;
  readonly pastIm: Float64Array;
  readonly outRe: Float64Array;
  readonly outIm: Float64Array;
}

/**
 * Turn every pitch so that it carries on from what was put down last. In the
 * recording it went from `past` to `here` in one hop, so it does the same now.
 * Everything around a peak turns with it.
 */
function turn(spectra: readonly Spectrum[], power: Float64Array, begins: boolean): void {
  const bins = power.length;
  const set = (from: number, to: number, x: number, y: number): void => {
    for (const s of spectra) {
      for (let k = from; k < to; k += 1) {
        const a = s.hereRe[k]!;
        const b = s.hereIm[k]!;
        s.outRe[k] = a * x - b * y;
        s.outIm[k] = a * y + b * x;
      }
    }
  };
  if (begins) {
    set(0, bins, 1, 0);
    return;
  }
  let from = 0;
  let peak = nextPeak(power, 0);
  while (from < bins) {
    const next = peak < 0 ? -1 : nextPeak(power, peak + 1);
    // The border is where it is quietest between the two.
    let to = bins;
    if (next >= 0) {
      to = peak + 1;
      for (let k = peak + 1; k <= next; k += 1) if (power[k]! < power[to]!) to = k;
    }
    let x = 1;
    let y = 0;
    if (peak >= 0) {
      let loudest = spectra[0]!;
      let most = -1;
      for (const s of spectra) {
        const here = s.hereRe[peak]! ** 2 + s.hereIm[peak]! ** 2;
        if (here > most) [most, loudest] = [here, s];
      }
      const [a, b] = [loudest.outRe[peak]!, loudest.outIm[peak]!];
      const [p, q] = [loudest.pastRe[peak]!, loudest.pastIm[peak]!];
      x = a * p + b * q;
      y = b * p - a * q;
      const size = Math.hypot(x, y);
      if (size > 1e-20) {
        x /= size;
        y /= size;
      } else {
        x = 1;
        y = 0;
      }
    }
    set(from, to, x, y);
    from = to;
    peak = next;
    if (next < 0) break;
  }
}

/** The next bin that is louder than the two on each side of it, or -1. */
function nextPeak(power: Float64Array, from: number): number {
  for (let k = Math.max(1, from); k < power.length - 1; k += 1) {
    const p = power[k]!;
    if (
      p > power[k - 1]! &&
      p >= power[k + 1]! &&
      p > (power[k - 2] ?? 0) &&
      p >= (power[k + 2] ?? 0)
    ) {
      return k;
    }
  }
  return -1;
}

/** Back to sound, and into place. */
function putDown(
  spectra: readonly Spectrum[],
  fourier: Fourier,
  window: Float64Array,
  made: readonly Float64Array[],
  weight: Float64Array,
  from: number,
): void {
  const size = window.length;
  const half = size / 2;
  const { re, im } = spectra[0]!;
  const left = spectra[0]!;
  const right = spectra[1];
  for (let k = 0; k <= half; k += 1) {
    // Both sides in one go: the right one goes along as the imaginary part.
    const real = k === 0 || k === half;
    const a = left.outRe[k]!;
    const b = real ? 0 : left.outIm[k]!;
    const c = right?.outRe[k] ?? 0;
    const d = real ? 0 : (right?.outIm[k] ?? 0);
    re[k] = a - d;
    im[k] = b + c;
    if (real) continue;
    re[size - k] = a + d;
    im[size - k] = c - b;
  }
  fourier.inverse(re, im);
  const total = weight.length;
  for (let i = Math.max(0, -from); i < Math.min(size, total - from); i += 1) {
    const w = window[i]!;
    made[0]![from + i] = made[0]![from + i]! + w * re[i]!;
    if (right) made[1]![from + i] = made[1]![from + i]! + w * im[i]!;
    weight[from + i] = weight[from + i]! + w * w;
  }
}
