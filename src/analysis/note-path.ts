import type { PitchTrack } from './pitch';

/** The longest loss of pitch inside a note that is filled in, and the biggest step across it. */
const GAP_SEC = 0.02;
const GAP_SEMITONES = 1.5;

/** Hertz to a note number with fractions: 69 is the A of 440 Hz. */
export function toMidi(hz: number): number {
  return 69 + 12 * Math.log2(hz / 440);
}

/**
 * The voice as note numbers, 0 where there is none. Moments too short to hear
 * where the pitch got lost in the middle of a note are filled in.
 */
export function voiceNotes(pitch: PitchTrack): Float32Array {
  const notes = pitch.hz.map((hz) => (hz > 0 ? toMidi(hz) : 0));
  const longest = Math.floor(GAP_SEC / pitch.hopSec + 1e-6);
  let last = -1;
  for (let f = 0; f < notes.length; f += 1) {
    if (notes[f] === 0) continue;
    const from = notes[last] ?? 0;
    const step = notes[f]! - from;
    const gap = f - last - 1;
    if (last >= 0 && gap > 0 && gap <= longest && Math.abs(step) <= GAP_SEMITONES) {
      for (let g = 1; g <= gap; g += 1) notes[last + g] = from + (step * g) / (gap + 1);
    }
    last = f;
  }
  return notes;
}

/** Stretches where there is a voice, as [first frame, frame after the last]. */
export function voicedRuns(notes: Float32Array): [number, number][] {
  const runs: [number, number][] = [];
  let start = -1;
  for (let f = 0; f <= notes.length; f += 1) {
    const voiced = f < notes.length && notes[f]! > 0;
    if (voiced && start < 0) start = f;
    if (!voiced && start >= 0) {
      runs.push([start, f]);
      start = -1;
    }
  }
  return runs;
}

/**
 * Which of `ladder` (notes to choose from, rising) the voice is on in each
 * frame of a run. It stays on a note through vibrato and slips: moving to
 * another has a price, in semitones times frames, so it has to be worth it for
 * a while. Being off by more than `farthest` semitones costs no more than that,
 * so a moment far away does not move it either.
 */
export function followNotes(
  notes: Float32Array,
  [first, end]: readonly [number, number],
  ladder: readonly number[],
  price: number,
  farthest: number,
): Int16Array {
  const frames = end - first;
  const size = ladder.length;
  const path = new Int16Array(frames);
  if (size === 0 || frames <= 0) return path;

  const cameFrom = new Int16Array(frames * size);
  const cost = new Float64Array(size);
  let cheapest = 0;
  for (let f = 0; f < frames; f += 1) {
    const note = notes[first + f]!;
    const moving = f === 0 ? 0 : cost[cheapest]! + price;
    const before = cheapest;
    cheapest = 0;
    for (let n = 0; n < size; n += 1) {
      const stay = cost[n]!;
      const move = stay > moving;
      cameFrom[f * size + n] = move ? before : n;
      cost[n] = (move ? moving : stay) + Math.min(farthest, Math.abs(note - ladder[n]!));
      if (cost[n]! < cost[cheapest]!) cheapest = n;
    }
  }

  let n = cheapest;
  for (let f = frames - 1; f >= 0; f -= 1) {
    path[f] = n;
    n = cameFrom[f * size + n]!;
  }
  return path;
}
