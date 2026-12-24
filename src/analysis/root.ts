import { toVoiceBand } from './voice-band';

/** From the lowest string of a bass to the top of a piano. */
const LOWEST_HZ = 27;
const HIGHEST_HZ = 4300;
/** One listen takes in two of the longest waves, and there are this many over the whole sound. */
const FRAME_SEC = 0.075;
const MOST_FRAMES = 32;
/** Quieter than this next to the loudest part, it is the room or the last of the ringing. */
const FAINT = 0.05;
const SILENCE = 1e-4;
/** How well a sound has to repeat itself to have a pitch. */
const CLEAR = 0.6;
/** Of the lengths after which it repeats, the shortest that does it nearly as well as the best. */
const NEARLY = 0.9;
/** This much of what is heard has to have a pitch, or it is a noise with a tone in it. */
const LEAST_SHARE = 0.35;
/** Semitones to each side that still count as the same note: a voice wavers. */
const SAME_NOTE = 0.8;
/** The shortest wave worth looking for, in samples, and how many of them may look like one. */
const SHORTEST = 3.5;
const MOST_PARTS = 12;
/** A length measured over this many samples is good to a cent. */
const PRECISE = 200;

interface Heard {
  readonly midi: number;
  readonly weight: number;
}

/**
 * The key a sound is at, 60 for middle C, with what it is off by as a fraction.
 * Null for one without a pitch: a clap, a hiss. Where the pitch moves it is the
 * one that is heard the longest and the loudest.
 */
export function guessRoot(channels: readonly Float32Array[], sampleRate: number): number | null {
  const { samples, sampleRate: rate } = toVoiceBand(sumOf(channels), sampleRate);
  withoutRumble(samples, rate);
  const size = Math.min(samples.length, Math.round(FRAME_SEC * rate));
  const longest = Math.min(Math.ceil(rate / LOWEST_HZ), Math.floor(size / 2));
  if (longest < 4) return null;

  const levels: { at: number; level: number }[] = [];
  const frames = Math.max(1, Math.floor(samples.length / size));
  for (let f = 0; f < frames; f += 1)
    levels.push({ at: f * size, level: rms(samples, f * size, size) });
  const loudest = Math.max(...levels.map(({ level }) => level));
  if (!(loudest > SILENCE)) return null;
  const loud = levels.filter(({ level }) => level >= FAINT * loudest);
  // The loudest of a long sound will do. They are many, and more would not say anything else.
  const chosen = [...loud].sort((a, b) => b.level - a.level).slice(0, MOST_FRAMES);

  const heard: Heard[] = [];
  let all = 0;
  const alike = new Float64Array(longest + 1);
  for (const { at, level } of chosen) {
    all += level;
    const wave = repeatsAfter(samples, at, size, alike);
    const hz = wave > 0 ? rate / wave : 0;
    if (hz >= LOWEST_HZ && hz <= HIGHEST_HZ) {
      heard.push({ midi: 69 + 12 * Math.log2(hz / 440), weight: level });
    }
  }
  const pitched = heard.reduce((sum, { weight }) => sum + weight, 0);
  return pitched >= LEAST_SHARE * all ? mostHeard(heard) : null;
}

function sumOf(channels: readonly Float32Array[]): Float32Array {
  const [first, ...rest] = channels;
  const sum = first ? first.slice() : new Float32Array(0);
  for (const samples of rest) {
    for (let i = 0; i < sum.length; i += 1) sum[i] = sum[i]! + (samples[i] ?? 0);
  }
  return sum;
}

/** Takes out what is too low to be a note, and any steady offset: either would drown the search. */
function withoutRumble(samples: Float32Array, rate: number): void {
  const keep = Math.exp((-2 * Math.PI * (LOWEST_HZ / 2)) / rate);
  let low = samples[0] ?? 0;
  for (let i = 0; i < samples.length; i += 1) {
    low = keep * low + (1 - keep) * samples[i]!;
    samples[i] = samples[i]! - low;
  }
}

function rms(samples: Float32Array, at: number, size: number): number {
  let sum = 0;
  for (let i = at; i < at + size; i += 1) sum += samples[i]! ** 2;
  return Math.sqrt(sum / size);
}

/** After how many samples a stretch of sound repeats itself. 0 when it does not. */
function repeatsAfter(
  samples: Float32Array,
  at: number,
  size: number,
  alike: Float64Array,
): number {
  const longest = alike.length - 1;
  // How much alike the stretch and itself a little later are, 1 for the same: every lag in turn.
  let energy = 0;
  for (let i = at; i < at + size; i += 1) energy += 2 * samples[i]! ** 2;
  for (let lag = 0; lag <= longest; lag += 1) {
    const end = at + size - lag;
    let same = 0;
    for (let i = at; i < end; i += 1) same += samples[i]! * samples[i + lag]!;
    alike[lag] = energy > 0 ? (2 * same) / energy : 0;
    energy -= samples[at + lag]! ** 2 + samples[end - 1]! ** 2;
  }

  // Everything is like itself a moment later. A repeat comes after it has been unlike itself.
  let from = 1;
  while (from < longest && alike[from]! > 0) from += 1;
  const peaks: number[] = [];
  let best = 0;
  for (let lag = from; lag < longest; lag += 1) {
    if (alike[lag]! < alike[lag - 1]! || alike[lag]! <= alike[lag + 1]!) continue;
    peaks.push(lag);
    best = Math.max(best, heightAt(alike, lag));
  }
  if (best < CLEAR) return 0;
  const first = peaks.find((lag) => heightAt(alike, lag) >= NEARLY * best);
  if (first === undefined) return 0;
  const wave = measured(alike, first);
  // The peak of a high, bright sound is narrower than a sample, and may have been missed. Several
  // of them on, one was found.
  const shortest = Math.max(SHORTEST, from);
  for (let parts = Math.floor(Math.min(wave / shortest, MOST_PARTS)); parts > 1; parts -= 1) {
    if (between(alike, wave / parts) >= NEARLY * best) return wave / parts;
  }
  return wave;
}

/** The curve between two of its points. It is the same on both sides of 0. */
function between(alike: Float64Array, lag: number): number {
  const middle = Math.floor(lag);
  let sum = 0;
  for (let i = middle - 7; i <= middle + 8; i += 1) {
    const away = lag - i;
    const x = Math.PI * away;
    const window = 0.5 + 0.5 * Math.cos(x / 9);
    sum += (alike[Math.abs(i)] ?? 0) * window * (Math.abs(x) < 1e-9 ? 1 : Math.sin(x) / x);
  }
  return sum;
}

/** The top of the curve through a peak and its neighbours: how far from the peak, and how high. */
function top(alike: Float64Array, lag: number): { shift: number; height: number } {
  const [before, here, after] = [alike[lag - 1]!, alike[lag]!, alike[lag + 1]!];
  const bend = before - 2 * here + after;
  const shift = bend < 0 ? (0.5 * (before - after)) / bend : 0;
  return { shift, height: here - 0.25 * (before - after) * shift };
}

const heightAt = (alike: Float64Array, lag: number) => top(alike, lag).height;

/** The length of one wave, taken over as many of them as it takes to be exact. */
function measured(alike: Float64Array, first: number): number {
  let wave = first + top(alike, first).shift;
  for (let times = 2; times * wave < alike.length - 2; times += 1) {
    if ((times - 1) * wave > PRECISE) break;
    let near = Math.round(times * wave);
    if (alike[near + 1]! > alike[near]!) near += 1;
    else if (alike[near - 1]! > alike[near]!) near -= 1;
    if (near >= alike.length - 1 || alike[near]! < CLEAR) break;
    wave = (near + top(alike, near).shift) / times;
  }
  return wave;
}

/** The note that most of it is at. */
function mostHeard(heard: readonly Heard[]): number {
  const near = (midi: number) => heard.filter((each) => Math.abs(each.midi - midi) <= SAME_NOTE);
  const weigh = (all: readonly Heard[]) => all.reduce((sum, { weight }) => sum + weight, 0);
  let best: readonly Heard[] = [];
  for (const { midi } of heard) {
    const group = near(midi);
    if (weigh(group) > weigh(best)) best = group;
  }
  return best.reduce((sum, { midi, weight }) => sum + midi * weight, 0) / weigh(best);
}
