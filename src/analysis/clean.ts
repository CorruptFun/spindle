import { Fourier } from './fourier';
import { finish, type Steps } from './steps';

/** One look at the sound lasts about this long: enough to tell a low voice's partials from the noise between them. */
const LOOK_SEC = 0.043;
/** Quieter than this is a recording that was switched off, not a room. */
const OFF = 1e-10;
/** How much quieter the noise gets when all of it is asked for. */
const MOST_DB = 30;

/** Frames that are worked on before letting go of the thread. */
const AT_ONCE = 16;
const BLENDED_AT_ONCE = 500_000;

/**
 * How quiet the noise is, as a first guess: the level each frequency falls to
 * for a tenth of the time, seen over about a tenth of a second.
 */
const QUIET_SHARE = 0.1;
const LEVELS = 160;
const LOWEST_DB = -140;

/** A pause has to last this many looks, half a look apart, and this many are enough to learn from. */
const SHORTEST_PAUSE = 5;
const SHORTEST_RISE = 16;
/** How uneven noise can look by chance. A voice as loud as the noise around it is past this. */
const PLAIN = 2.7;
/** So many times the power of what lies around it is a partial, and not chance. */
const STANDS_OUT = 10;
/** The share of the power that has to be in the partials that never stop. Of singing over a hum it is less than half. */
const ONE_NOTE = 0.95;
/** Within this much of the quietest moments, it is the same noise. */
const CLOSE_DB = 4;
const FEWEST_LOOKS = 8;
/** Longer pauses are learned from in pieces, since noise changes. */
const PIECE = 24;
/** Noise heard this long ago, or this long from now, counts for a third. */
const NEAR_SEC = 1.5;
/** How often the picture of the noise is brought up to date. */
const REFRESH_SEC = 0.25;

/** Looks on each side that say whether something is there, and the neighbours that agree. */
const AROUND = 3;

/**
 * Takes away what goes on behind a voice: hiss, hum, a fan. What the noise
 * sounds like is learned from the moments when nobody sings, which are found by
 * themselves. `amount` is how far to go, 0..1; some of the noise always stays,
 * because a voice over nothing at all sounds as if it were under water.
 *
 * Returns new arrays, as long as those given.
 */
export function cleanVoice(
  channels: readonly Float32Array[],
  sampleRate: number,
  amount: number,
): Float32Array[] {
  return blendClean(channels, finish(cleanSteps(channels, sampleRate)), amount);
}

/** The recording as clean as asked for: what is left of the noise is the noise itself, only quieter. */
export function blendClean(
  plain: readonly Float32Array[],
  bare: readonly Float32Array[],
  amount: number,
): Float32Array[] {
  const blended = plain.map((samples) => new Float32Array(samples.length));
  finish(blendSteps(plain, bare, amount, blended));
  return blended;
}

/** The same in steps. It may be written over the recording, when that is not needed any more. */
export function* blendSteps(
  plain: readonly Float32Array[],
  bare: readonly Float32Array[],
  amount: number,
  into: readonly Float32Array[],
): Steps<void> {
  const share = Math.min(1, Math.max(0, amount || 0));
  const left = share === 0 ? 1 : 10 ** ((-MOST_DB * share) / 20);
  for (let c = 0; c < plain.length; c += 1) {
    const samples = plain[c]!;
    const without = bare[c]!;
    const out = into[c]!;
    for (let from = 0; from < out.length; from += BLENDED_AT_ONCE) {
      yield;
      for (let i = from; i < Math.min(out.length, from + BLENDED_AT_ONCE); i += 1) {
        const x = samples[i]!;
        const all = Number.isFinite(x) ? x : 0;
        out[i] = left === 1 ? all : without[i]! + left * (all - without[i]!);
      }
    }
  }
}

/** The voice with as little of the noise as can be, in steps. For blendClean. */
export function* cleanSteps(
  channels: readonly Float32Array[],
  sampleRate: number,
): Steps<Float32Array[]> {
  const frames = channels[0]?.length ?? 0;
  const looks = new Looks(channels, sampleRate);
  const noise = frames >= looks.size ? yield* learnNoise(looks) : null;
  if (!noise) return channels.map((x) => x.map((y) => (Number.isFinite(y) ? y : 0)));
  return yield* takeAway(channels, looks, noise);
}

/** The sound seen through a short window: its power at every frequency. */
class Looks {
  readonly size: number;
  readonly bins: number;
  /** How far apart two looks are while listening for noise. */
  readonly hop: number;
  readonly count: number;
  readonly fourier: Fourier;
  private readonly re: Float64Array;
  private readonly im: Float64Array;
  private readonly bell: Float64Array;

  constructor(
    readonly channels: readonly Float32Array[],
    readonly sampleRate: number,
  ) {
    this.size = 2 ** Math.max(6, Math.round(Math.log2(LOOK_SEC * sampleRate)));
    this.bins = this.size / 2 + 1;
    this.hop = this.size / 2;
    const frames = channels[0]?.length ?? 0;
    this.count = Math.max(0, Math.floor((frames - this.size) / this.hop) + 1);
    this.fourier = new Fourier(this.size);
    this.re = new Float64Array(this.size);
    this.im = new Float64Array(this.size);
    this.bell = Float64Array.from(
      { length: this.size },
      (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.size),
    );
  }

  /** Power at every frequency in look `n`, all channels together. Returns the power of it all. */
  power(n: number, into: Float64Array): number {
    const { re, im, bell, size, bins } = this;
    const at = n * this.hop;
    into.fill(0);
    for (let c = 0; c < this.channels.length; c += 2) {
      const a = this.channels[c]!;
      const b = this.channels[c + 1];
      for (let i = 0; i < size; i += 1) {
        re[i] = finite(a[at + i]!) * bell[i]!;
        im[i] = b ? finite(b[at + i]!) * bell[i]! : 0;
      }
      this.fourier.forward(re, im);
      // Two real sounds in one transform: together their power is this.
      for (let k = 0; k < bins; k += 1) {
        const m = (size - k) & (size - 1);
        into[k] = into[k]! + (re[k]! ** 2 + im[k]! ** 2 + re[m]! ** 2 + im[m]! ** 2) / 2;
      }
    }
    let sum = 0;
    for (let k = 0; k < bins; k += 1) sum += into[k]!;
    return sum / size / size;
  }
}

/** Decibels for one unit of the natural logarithm of a power. */
const DB = 10 / Math.LN10;

function toDb(power: number): number {
  return DB * Math.log(power + 1e-30);
}

function finite(x: number): number {
  return Number.isFinite(x) ? x : 0;
}

/** What the noise sounds like at a moment. */
interface Noise {
  /** Its power at every frequency, at a moment in samples, as `Looks.power` measures it. */
  readonly at: (sample: number, into: Float64Array) => void;
}

function* learnNoise(looks: Looks): Steps<Noise | null> {
  const guess = yield* firstGuess(looks);
  if (!guess) return null;
  const { first, all } = guess;
  const between = lowestAround(first, 6);
  const pieces = isOneNote(first, between, all)
    ? []
    : yield* listenToPauses(looks, yield* findPauses(looks, first));
  // Nobody ever stops for breath. Whatever stands out may be a voice held for long, so
  // only what lies between is noise for certain.
  if (pieces.length === 0) return { at: (_, into) => into.set(between) };

  // The noise at a moment is that of the pauses around it, the nearest most of all.
  const { bins, sampleRate } = looks;
  const refresh = Math.max(1, Math.round(REFRESH_SEC * sampleRate));
  let known = -1;
  const now = new Float64Array(bins);
  return {
    at: (sample, into) => {
      const turn = Math.floor(sample / refresh);
      if (turn !== known) {
        known = turn;
        now.fill(0);
        let sum = 0;
        for (const { middle, power, count } of pieces) {
          const away = Math.abs(middle - (turn + 0.5) * refresh) / sampleRate;
          const weight = count * (Math.exp(-away / NEAR_SEC) + 1e-4);
          if (weight < 1e-3 * sum) continue;
          sum += weight;
          for (let k = 0; k < bins; k += 1) now[k] = now[k]! + weight * power[k]!;
        }
        for (let k = 0; k < bins; k += 1) now[k] = now[k]! / sum;
      }
      into.set(now);
    },
  };
}

/**
 * Whether it is one note from end to end, however loud and soft it gets. What
 * is there even in the quietest moments stands out like a note, and is all that
 * is ever there. With a hum under a voice, the voice is somewhere else.
 */
function isOneNote(first: Float64Array, between: Float64Array, all: Float64Array): boolean {
  let power = 0;
  let ofNote = 0;
  for (let k = 0; k < all.length; k += 1) {
    power += all[k]!;
    if (first[k]! > STANDS_OUT * between[k]!) ofNote += all[k]!;
  }
  return ofNote > ONE_NOTE * power;
}

/**
 * The level each frequency falls to again and again, and its power in all of the
 * recording. Null when there is nothing in the recording at all.
 */
function* firstGuess(looks: Looks): Steps<{ first: Float64Array; all: Float64Array } | null> {
  const { bins, count } = looks;
  const heights = new Uint32Array(bins * LEVELS);
  // Evened out over a few looks: a single one of plain noise can be anything.
  const span = 4;
  const recent = Array.from({ length: span }, () => new Float64Array(bins));
  const sum = new Float64Array(bins);
  const all = new Float64Array(bins);
  let held = 0;
  let seen = 0;
  for (let n = 0; n < count; n += 1) {
    const row = recent[n % span]!;
    if (looks.power(n, row) < OFF) {
      held = 0;
    } else {
      held += 1;
      for (let k = 0; k < bins; k += 1) all[k] = all[k]! + row[k]!;
      if (held >= span) {
        sum.fill(0);
        for (const each of recent) for (let k = 0; k < bins; k += 1) sum[k] = sum[k]! + each[k]!;
        seen += 1;
        for (let k = 0; k < bins; k += 1) {
          const db = toDb(sum[k]! / span);
          const level = Math.min(LEVELS - 1, Math.max(0, Math.floor(db - LOWEST_DB)));
          heights[k * LEVELS + level] = heights[k * LEVELS + level]! + 1;
        }
      }
    }
    if (n % AT_ONCE === AT_ONCE - 1) yield;
  }
  if (seen === 0) return null;
  const first = Float64Array.from({ length: bins }, (_, k) => {
    let level = 0;
    let below = 0;
    for (; level < LEVELS - 1; level += 1) {
      below += heights[k * LEVELS + level]!;
      if (below > QUIET_SHARE * seen) break;
    }
    return 10 ** ((level + 0.5 + LOWEST_DB) / 10);
  });
  return { first, all };
}

function lowestAround(values: Float64Array, reach: number): Float64Array {
  return values.map((_, k) =>
    Math.min(...values.subarray(Math.max(0, k - reach), Math.min(values.length, k + reach + 1))),
  );
}

/** Groups of neighbouring frequencies, half an octave each and never only a few. */
function bandsOf({ size, bins, sampleRate }: Looks, lowHz: number, highHz: number): number[] {
  const edges = [Math.max(1, Math.round((lowHz * size) / sampleRate))];
  const top = Math.min(bins - 1, Math.round((highHz * size) / sampleRate));
  for (;;) {
    const from = edges[edges.length - 1]!;
    const to = Math.max(from + 8, Math.round(from * Math.SQRT2));
    if (to > top) return edges;
    edges.push(to);
  }
}

/**
 * The looks in which there is only noise. Noise lies evenly between the
 * frequencies, where a voice stands out in partials, and it is the quietest of
 * what goes on around it, where an "s" or a breath is not.
 */
function* findPauses(looks: Looks, first: Float64Array): Steps<Uint8Array> {
  const { bins, count, hop, sampleRate } = looks;
  const edges = bandsOf(looks, 80, 12_000);
  const power = new Float64Array(bins);
  /** How loud each look is altogether, and how far above the first guess on average, in dB. */
  const loudness = new Float32Array(count);
  const level = new Float32Array(count);
  const uneven = new Float32Array(count);
  for (let n = 0; n < count; n += 1) {
    const all = looks.power(n, power);
    loudness[n] = toDb(all);
    if (all < OFF) {
      level[n] = Infinity;
      uneven[n] = Infinity;
    } else {
      let levels = 0;
      let worst = 0;
      for (let b = 0; b < edges.length - 1; b += 1) {
        const from = edges[b]!;
        const to = edges[b + 1]!;
        let sum = 0;
        let logs = 0;
        for (let k = from; k < to; k += 1) {
          const x = power[k]! / first[k]! + 1e-9;
          sum += x;
          logs += Math.log(x);
        }
        const middle = Math.log(sum / (to - from));
        levels += middle;
        // For plain noise this is 0.58, give or take what chance does to so few frequencies.
        const spread = middle - logs / (to - from) - 0.58;
        worst = Math.max(worst, spread * Math.sqrt(to - from));
      }
      level[n] = (DB * levels) / Math.max(1, edges.length - 1);
      uneven[n] = worst;
    }
    if (n % AT_ONCE === AT_ONCE - 1) yield;
  }

  const calm = evenOut(uneven, 1);
  const flat = calm.map((x) => (x < PLAIN ? 1 : 0));
  const steady = evenOut(level, 2);
  const at = (values: Float32Array, share: number): number => {
    const sorted = values.filter(Number.isFinite).sort();
    return sorted[Math.floor(sorted.length * share)] ?? 0;
  };
  const quiet = at(steady, 0.02);
  // A voice that hardly ever stops is as flat next to the first guess as noise. It is the loudest there is.
  const most = at(loudness, 0.95) - 4;
  // With nothing but one steady sound from end to end, there is no telling what it is.
  const other = level.reduce((sum, x, n) => sum + (!flat[n] || x > quiet + 6 ? 1 : 0), 0);
  const pauses = new Uint8Array(count);
  if (other < 0.02 * count) return pauses;

  const reach = Math.round((1 * sampleRate) / hop);
  for (let n = 0; n < count; n += 1) {
    if (!flat[n] || loudness[n]! > most) continue;
    let floor = Infinity;
    for (let m = Math.max(0, n - reach); m < Math.min(count, n + reach + 1); m += 1) {
      if (flat[m] && steady[m]! < floor) floor = steady[m]!;
    }
    if (level[n]! < floor + 3) pauses[n] = 1;
  }

  // Only what lasts, and not its edges, which belong to a word.
  for (let from = 0; from < count; from += 1) {
    if (!pauses[from]) continue;
    let to = from;
    while (to < count && pauses[to]) to += 1;
    let sum = 0;
    for (let n = from; n < to; n += 1) sum += level[n]!;
    // Louder than the quietest there is: a noise that has come up goes on for longer than an "s".
    const least = sum / (to - from) < quiet + CLOSE_DB ? SHORTEST_PAUSE : SHORTEST_RISE;
    if (to - from < least) pauses.fill(0, from, to);
    else {
      if (from > 0) pauses[from] = 0;
      if (to < count) pauses[to - 1] = 0;
    }
    from = to;
  }
  return pauses;
}

function evenOut(values: Float32Array, reach: number): Float32Array {
  return values.map((_, n) => {
    let sum = 0;
    let count = 0;
    for (let m = Math.max(0, n - reach); m <= Math.min(values.length - 1, n + reach); m += 1) {
      sum += values[m]!;
      count += 1;
    }
    return sum / count;
  });
}

interface Piece {
  /** In samples. */
  readonly middle: number;
  readonly power: Float64Array;
  readonly count: number;
}

function* listenToPauses(looks: Looks, pauses: Uint8Array): Steps<Piece[]> {
  const pieces: Piece[] = [];
  const row = new Float64Array(looks.bins);
  let heard = 0;
  for (let n = 0; n < pauses.length;) {
    if (!pauses[n]) {
      n += 1;
      continue;
    }
    const from = n;
    const power = new Float64Array(looks.bins);
    while (n < pauses.length && pauses[n] && n - from < PIECE) {
      looks.power(n, row);
      for (let k = 0; k < row.length; k += 1) power[k] = power[k]! + row[k]!;
      n += 1;
    }
    const count = n - from;
    for (let k = 0; k < row.length; k += 1) power[k] = power[k]! / count;
    pieces.push({ middle: ((from + n - 1) / 2) * looks.hop + looks.size / 2, power, count });
    heard += count;
    yield;
  }
  return heard >= FEWEST_LOOKS ? pieces : [];
}

/** A look on its way through: its spectrum for every channel, and how far above the noise it is. */
interface Frame {
  readonly re: Float64Array[];
  readonly im: Float64Array[];
  /** Power as a multiple of the noise, each frequency evened out with its neighbours. */
  readonly over: Float32Array;
  /** The same for each band as a whole. */
  readonly bands: Float32Array;
}

function* takeAway(
  channels: readonly Float32Array[],
  looks: Looks,
  noise: Noise,
): Steps<Float32Array[]> {
  const { size, bins, fourier } = looks;
  const frames = channels[0]!.length;
  const out = channels.map(() => new Float32Array(frames));
  const hop = size / 4;
  const count = Math.ceil((frames + size - hop) / hop);
  const startOf = (n: number): number => n * hop - (size - hop);
  // The root of a bell, once before and once after: together they add up to 2 everywhere.
  const bell = Float64Array.from({ length: size }, (_, i) => Math.sin((Math.PI * i) / size));

  const edges = bandsOf(looks, 0, looks.sampleRate / 2);
  edges[edges.length - 1] = bins;
  const bandCount = edges.length - 1;
  const held = Array.from({ length: 2 * AROUND + 2 }, (): Frame => ({
    re: channels.map(() => new Float64Array(bins)),
    im: channels.map(() => new Float64Array(bins)),
    over: new Float32Array(bins),
    bands: new Float32Array(bandCount),
  }));
  const frameOf = (n: number): Frame => held[n % held.length]!;

  const x = new Float64Array(size);
  const y = new Float64Array(size);
  const usual = new Float64Array(bins);
  const raw = new Float64Array(bins);
  /** The noise was learned through a narrower bell than this one, which lets less of it in. */
  const wider = 4 / 3;
  const load = (into: Float64Array, channel: Float32Array | undefined, n: number): void => {
    const start = startOf(n);
    for (let i = 0; i < size; i += 1) into[i] = finite(channel?.[start + i] ?? 0) * bell[i]!;
  };
  /** The spectra of two real sounds out of one transform. */
  const split = (a: Frame, ca: number, b: Frame, cb: number): void => {
    const [ar, ai, br, bi] = [a.re[ca]!, a.im[ca]!, b.re[cb]!, b.im[cb]!];
    for (let k = 0; k < bins; k += 1) {
      const m = (size - k) & (size - 1);
      ar[k] = (x[k]! + x[m]!) / 2;
      ai[k] = (y[k]! - y[m]!) / 2;
      br[k] = (y[k]! + y[m]!) / 2;
      bi[k] = (x[m]! - x[k]!) / 2;
    }
  };
  const compare = (n: number): void => {
    const frame = frameOf(n);
    noise.at(startOf(n) + size / 2, usual);
    for (let k = 0; k < bins; k += 1) {
      let sum = 0;
      for (let c = 0; c < channels.length; c += 1) {
        sum += frame.re[c]![k]! ** 2 + frame.im[c]![k]! ** 2;
      }
      raw[k] = sum / (wider * usual[k]! + 1e-15);
    }
    const { over, bands } = frame;
    for (let k = 0; k < bins; k += 1) {
      const before = raw[k === 0 ? 1 : k - 1]!;
      const after = raw[k === bins - 1 ? bins - 2 : k + 1]!;
      over[k] = 0.25 * before + 0.5 * raw[k]! + 0.25 * after;
    }
    for (let b = 0; b < bandCount; b += 1) {
      let sum = 0;
      for (let k = edges[b]!; k < edges[b + 1]!; k += 1) sum += raw[k]!;
      bands[b] = sum / (edges[b + 1]! - edges[b]!);
    }
  };

  const gain = new Float64Array(bins);
  const kept = new Float64Array(bandCount + 2);
  const wide = new Float64Array(bins);
  /** How much of each frequency is the voice in look `n`, from the looks on both sides of it. */
  const weigh = (n: number): void => {
    let weight = 0;
    kept.fill(0);
    wide.fill(0);
    for (let m = Math.max(0, n - AROUND); m <= Math.min(count - 1, n + AROUND); m += 1) {
      const w = AROUND + 1 - Math.abs(m - n);
      const { over, bands } = frameOf(m);
      for (let b = 0; b < bandCount; b += 1) kept[b + 1] = kept[b + 1]! + w * bands[b]!;
      for (let k = 0; k < bins; k += 1) wide[k] = wide[k]! + w * over[k]!;
      weight += w;
    }
    for (let b = 0; b < bandCount; b += 1) {
      // The fewer frequencies there are in a band, the more of it is chance.
      const chance = 1.2 / Math.sqrt(edges[b + 1]! - edges[b]!);
      kept[b + 1] = rise(kept[b + 1]! / weight, 1.35 + chance, 2 + 3 * chance);
    }
    const { over } = frameOf(n);
    for (let b = 0; b < bandCount; b += 1) {
      const there = Math.max(kept[b + 1]!, 0.5 * kept[b]!, 0.5 * kept[b + 2]!);
      for (let k = edges[b]!; k < edges[b + 1]!; k += 1) {
        const near = there === 0 ? 0 : Math.max(over[k]!, wide[k]! / weight);
        gain[k] = near <= 1.6 ? 0 : there * rise(near, 1.6, 4) * Math.sqrt(1 - 1 / near);
      }
    }
    gain[0] = gain[1]!;
  };

  const lay = (from: Float64Array, channel: Float32Array, n: number): void => {
    const start = startOf(n);
    const end = Math.min(size, frames - start);
    for (let i = Math.max(0, -start); i < end; i += 1) {
      channel[start + i] = channel[start + i]! + 0.5 * bell[i]! * from[i]!;
    }
  };
  const apply = (frame: Frame): void => {
    for (let c = 0; c < channels.length; c += 1) {
      const re = frame.re[c]!;
      const im = frame.im[c]!;
      for (let k = 0; k < bins; k += 1) {
        re[k] = re[k]! * gain[k]!;
        im[k] = im[k]! * gain[k]!;
      }
    }
  };
  const back = (a: Frame, ca: number, b: Frame | null, cb: number): void => {
    const [ar, ai] = [a.re[ca]!, a.im[ca]!];
    const br = b?.re[cb];
    const bi = b?.im[cb];
    for (let k = 0; k < bins; k += 1) {
      const m = (size - k) & (size - 1);
      const [pr, pi, qr, qi] = [ar[k]!, ai[k]!, br?.[k] ?? 0, bi?.[k] ?? 0];
      x[k] = pr - qi;
      y[k] = pi + qr;
      x[m] = pr + qi;
      y[m] = qr - pi;
    }
    fourier.inverse(x, y);
  };

  // Mono: two looks go through one transform. Stereo: the two sides do.
  const mono = channels.length === 1;
  const see = (n: number): void => {
    if (mono) {
      if (n % 2 === 1) return;
      load(x, channels[0], n);
      load(y, channels[0], n + 1);
      fourier.forward(x, y);
      split(frameOf(n), 0, frameOf(n + 1), 0);
      return;
    }
    load(x, channels[0], n);
    load(y, channels[1], n);
    fourier.forward(x, y);
    split(frameOf(n), 0, frameOf(n), 1);
  };
  const give = (n: number): void => {
    if (mono) {
      const last = n === count - 1;
      if (n % 2 === 0 && !last) return;
      const first = n % 2 === 0 ? n : n - 1;
      back(frameOf(first), 0, first === n ? null : frameOf(n), 0);
      lay(x, out[0]!, first);
      if (first !== n) lay(y, out[0]!, n);
      return;
    }
    back(frameOf(n), 0, frameOf(n), 1);
    lay(x, out[0]!, n);
    lay(y, out[1]!, n);
  };

  for (let n = 0; n < count + AROUND; n += 1) {
    if (n < count) {
      see(n);
      compare(n);
    }
    const now = n - AROUND;
    if (now >= 0) {
      weigh(now);
      apply(frameOf(now));
      give(now);
    }
    if (n % AT_ONCE === AT_ONCE - 1) yield;
  }
  return out;
}

/** 0 up to `from`, 1 from `to` on, and evenly in between as the ear hears level. */
function rise(value: number, from: number, to: number): number {
  if (value <= from) return 0;
  if (value >= to) return 1;
  const along = Math.log(value / from) / Math.log(to / from);
  return along * along * (3 - 2 * along);
}
