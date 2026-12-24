/**
 * Finds how high a sound gets between its samples, where a converter or an MP3
 * takes it although no sample shows it.
 *
 * Each gap between two samples is filled with three more (four times the rate,
 * as ITU-R BS.1770 asks), and the top of the wave is taken to be the top of a
 * parabola through the highest three points: with that, the worst error up to
 * 19 kHz is a few hundredths of a dB instead of half a dB.
 */

/**
 * Samples each point between two samples is worked out from. Meters make do with
 * 12, and miss a few tenths of a dB where cymbals are: this is what the limiter
 * goes by, and it is to be right.
 */
const TAPS = 48;
const HALF = TAPS / 2;
/** A reading is for the gap that begins this many samples ago. */
export const PEAK_DELAY = HALF;
/** How sharply the filter is cut off at its ends: more keeps out more of what is not sound. */
const KAISER_BETA = 3.5;
/** Blocks are read in pieces of at most this. */
const PIECE = 128;
/** A parabola through three points a quarter of a sample apart is at most this much higher than they are. */
const MOST_ABOVE = 1.09;

function bessel(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 30; k += 1) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

/** What each of the samples around a gap adds to the point `part` of the way through it. */
function weights(part: number): number[] {
  const raw = Array.from({ length: TAPS }, (_, tap) => {
    const x = HALF - 1 + part - tap;
    const sinc = Math.sin(Math.PI * x) / (Math.PI * x);
    return sinc * bessel(KAISER_BETA * Math.sqrt(Math.max(0, 1 - (x / HALF) ** 2)));
  });
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((value) => value / sum);
}

/*
 * The points a quarter and three quarters of the way are mirror images, and so is each half of the
 * one in the middle: with the sums and the differences of the samples to either side, half the work.
 */
const quarter = weights(0.25);
const middle = weights(0.5);
const EVEN = new Float64Array(HALF);
const ODD = new Float64Array(HALF);
const MIDDLE = new Float64Array(HALF);
for (let tap = 0; tap < HALF; tap += 1) {
  const mirrored = TAPS - 1 - tap;
  EVEN[tap] = (quarter[tap]! + quarter[mirrored]!) / 2;
  ODD[tap] = (quarter[tap]! - quarter[mirrored]!) / 2;
  MIDDLE[tap] = middle[tap]!;
}
/** No point between samples can be higher than the highest sample times this. */
const MOST_OVER = MOST_ABOVE * middle.reduce((sum, value) => sum + Math.abs(value), 0);

/** Reads one channel. Nothing is allocated while it does. */
export class PeakReader {
  /** The last samples of the piece before, and the piece. */
  private readonly line = new Float64Array(TAPS + PIECE);
  /** The last point before the gap being read. */
  private before = 0;

  /**
   * For each sample, the highest the sound gets in the gap that begins
   * PEAK_DELAY samples before it, its first sample included. Where nothing can
   * reach `floor`, that is only the sample: it saves nearly all of the work.
   */
  read(input: Float32Array, frames: number, floor: number, out: Float32Array): void {
    for (let at = 0; at < frames; at += PIECE) {
      this.piece(input, at, Math.min(PIECE, frames - at), floor, out);
    }
  }

  private piece(
    input: Float32Array,
    from: number,
    frames: number,
    floor: number,
    out: Float32Array,
  ): void {
    const { line } = this;
    for (let i = 0; i < frames; i += 1) line[TAPS + i] = input[from + i]!;
    let top = 0;
    for (let i = 0; i < TAPS + frames; i += 1) {
      const level = Math.abs(line[i]!);
      if (level > top) top = level;
    }
    if (top * MOST_OVER < floor) {
      // The sample at the start of each gap: see below for where that is.
      for (let i = 0; i < frames; i += 1) out[from + i] = Math.abs(line[i + HALF]!);
      // Not worked out, and no top can be there that matters.
      this.before = Infinity;
    } else {
      this.fill(frames, floor / MOST_ABOVE, from, out);
    }
    line.copyWithin(0, frames, frames + TAPS);
  }

  private fill(frames: number, near: number, from: number, out: Float32Array): void {
    const { line } = this;
    let { before } = this;
    for (let i = 0; i < frames; i += 1) {
      // The newest sample is line[TAPS + i], and the gap lies between line[i + HALF] and the next.
      const first = i + 1;
      const last = i + TAPS;
      let even = 0;
      let odd = 0;
      let half = 0;
      for (let tap = 0; tap < HALF; tap += 1) {
        const a = line[first + tap]!;
        const b = line[last - tap]!;
        const sum = a + b;
        even += EVEN[tap]! * sum;
        odd += ODD[tap]! * (a - b);
        half += MIDDLE[tap]! * sum;
      }
      const y0 = Math.abs(line[i + HALF]!);
      const y1 = Math.abs(even + odd);
      const y2 = Math.abs(half);
      const y3 = Math.abs(even - odd);
      let peak = Math.max(y0, y1, y2, y3);
      if (peak > near) {
        const y4 = Math.abs(line[i + HALF + 1]!);
        if (y0 >= before && y0 >= y1) peak = Math.max(peak, summit(before, y0, y1));
        if (y1 >= y0 && y1 >= y2) peak = Math.max(peak, summit(y0, y1, y2));
        if (y2 >= y1 && y2 >= y3) peak = Math.max(peak, summit(y1, y2, y3));
        if (y3 >= y2 && y3 >= y4) peak = Math.max(peak, summit(y2, y3, y4));
      }
      out[from + i] = peak;
      before = y3;
    }
    this.before = before;
  }
}

/** The top of the parabola through three points, the middle one the highest. */
function summit(a: number, b: number, c: number): number {
  const bend = 2 * b - a - c;
  return bend > 0 ? b + (a - c) ** 2 / (8 * bend) : b;
}
