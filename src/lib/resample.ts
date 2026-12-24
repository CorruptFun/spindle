/**
 * Changing how many samples a sound has, with a windowed sinc. Played at the
 * same rate as before, a shorter result sounds higher and a longer one lower.
 */

/** Zero crossings of the sinc on each side of its middle. */
const CROSSINGS = 16;
/** Table steps between two zero crossings; in between, a straight line is close enough. */
const STEPS = 512;
/** Kaiser window shape: what gets past the filter is about 70 dB down. */
const BETA = 7;
/** The filter needs room to fall, so it starts a little below the highest pitch that fits. */
const ROLLOFF = 0.91;
/** Six octaves either way. Anything further is a mistake by the caller. */
const MAX_RATIO = 64;

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; term > sum * 1e-12; k += 1) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

let table: Float64Array | null = null;

/** One half of the windowed sinc, from its middle to its last zero crossing, and a zero to lean on. */
function kernel(): Float64Array {
  if (table) return table;
  const size = CROSSINGS * STEPS;
  table = new Float64Array(size + 2);
  table[0] = 1;
  const top = besselI0(BETA);
  for (let i = 1; i < size; i += 1) {
    const t = i / STEPS;
    const window = besselI0(BETA * Math.sqrt(1 - (i / size) ** 2)) / top;
    table[i] = (Math.sin(Math.PI * t) / (Math.PI * t)) * window;
  }
  return table;
}

/** `ratio` is output length over input length. */
export function resample(samples: Float32Array, ratio: number): Float32Array {
  if (!(ratio >= 1 / MAX_RATIO && ratio <= MAX_RATIO)) {
    throw new RangeError(`Cannot resample by ${ratio}`);
  }
  if (ratio === 1) return samples.slice();
  const out = new Float32Array(Math.round(samples.length * ratio));
  const half = kernel();
  // Against the input's rate: what fits in the shorter of the two sounds.
  const cutoff = ROLLOFF * Math.min(1, ratio);
  const reach = CROSSINGS / cutoff;
  const scale = cutoff * STEPS;
  const last = samples.length - 1;

  for (let n = 0; n < out.length; n += 1) {
    const centre = n / ratio;
    const from = Math.max(0, Math.ceil(centre - reach));
    const to = Math.min(last, Math.floor(centre + reach));
    let sum = 0;
    for (let i = from; i <= to; i += 1) {
      const at = Math.abs(i - centre) * scale;
      const step = at | 0;
      const low = half[step] ?? 0;
      sum += (samples[i] ?? 0) * (low + ((half[step + 1] ?? 0) - low) * (at - step));
    }
    out[n] = sum * cutoff;
  }
  return out;
}
