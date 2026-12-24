import { describe, expect, it } from 'vitest';
import { toMidi } from './note-path';
import { detectPitch } from './pitch';
import { addBurst, addNoise, EE, melody, sing, strengthAt } from './test-voice';
import { tuneVoice, type TuneSettings } from './tune';

const RATE = 24_000;
/** Every note but C, D, F, G and A. */
const B_MAJOR = [1, 3, 4, 6, 8, 10, 11];
const HARD: TuneSettings = { strength: 1, speedMs: 0, notes: null };
const NATURAL: TuneSettings = { strength: 1, speedMs: 80, notes: null };

/** The notes heard between two moments, one per frame. */
function heard(samples: Float32Array, fromSec: number, toSec: number): number[] {
  const { hz, hopSec } = detectPitch(samples, RATE);
  return Array.from(hz.slice(Math.ceil(fromSec / hopSec), Math.floor(toSec / hopSec)), toMidi);
}

const mean = (values: number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / values.length;
const spread = (values: number[]): number => Math.max(...values) - Math.min(...values);

function power(samples: Float32Array, fromSec: number, toSec: number): number {
  let sum = 0;
  for (let i = Math.round(fromSec * RATE); i < toSec * RATE; i += 1) sum += samples[i]! ** 2;
  return sum;
}

/** Largest bend of the wave near each moment of `after`, against the same moment in `before`. */
function worstKink(before: Float32Array, after: Float32Array): number {
  const reach = Math.round(0.005 * RATE);
  const bend = (x: Float32Array, i: number) =>
    Math.abs((x[i + 1] ?? 0) - 2 * (x[i] ?? 0) + (x[i - 1] ?? 0));
  const usual = new Float32Array(before.length);
  for (let i = 0; i < before.length; i += 1) {
    const x = bend(before, i);
    for (let n = Math.max(0, i - reach); n < Math.min(before.length, i + reach); n += 1) {
      if (x > usual[n]!) usual[n] = x;
    }
  }
  let worst = 0;
  for (let i = 0; i < after.length; i += 1) {
    if (bend(after, i) > 0.002) worst = Math.max(worst, bend(after, i) / usual[i]!);
  }
  return worst;
}

describe('tuneVoice', () => {
  const steps = [
    [null, 0.2],
    [57.35, 0.45],
    [58.7, 0.4],
    [60.4, 0.5],
    [null, 0.15],
    [64.3, 0.4],
    [61.75, 0.4],
    [null, 0.3],
  ] as const;
  const line = melody(steps, 0.05);
  const voice = sing({
    sampleRate: RATE,
    seconds: 2.8,
    midi: (sec) => {
      const note = line(sec);
      return note === null ? null : note + 0.35 * Math.sin(2 * Math.PI * 5.5 * sec);
    },
    jitter: 0.005,
    shimmer: 0.05,
    breath: 0.1,
  });
  addNoise(voice, 0.0005);
  addBurst(voice, RATE, 0.17, 0.03);
  addBurst(voice, RATE, 1.57, 0.12, 0.3, 3);
  const pitch = detectPitch(voice, RATE);
  /** [from, to, the nearest note]: the middle of every note. */
  const held = [
    [0.3, 0.6, 57],
    [0.75, 1, 59],
    [1.15, 1.5, 60],
    [1.75, 2.05, 64],
    [2.2, 2.45, 62],
  ] as const;

  it('puts every note on pitch, flat as a robot at speed 0', () => {
    const [out] = tuneVoice([voice], RATE, pitch, HARD);
    for (const [from, to, note] of held) {
      const notes = heard(out!, from, to);
      expect(Math.abs(mean(notes) - note)).toBeLessThan(0.05);
      expect(spread(notes)).toBeLessThan(0.12);
    }
  });

  it('keeps the vibrato at a natural speed, around the right note', () => {
    const [out] = tuneVoice([voice], RATE, pitch, NATURAL);
    for (const [from, to, note] of held) {
      const notes = heard(out!, from, to);
      expect(Math.abs(mean(notes) - note)).toBeLessThan(0.2);
      expect(spread(notes)).toBeGreaterThan(0.45);
    }
  });

  it('goes part of the way at half strength', () => {
    const [out] = tuneVoice([voice], RATE, pitch, { ...HARD, strength: 0.5 });
    const [from, to] = held[0];
    expect(mean(heard(out!, from, to))).toBeCloseTo(57 + 0.35 / 2, 1);
  });

  it('gives back the very same samples at strength 0, in new arrays', () => {
    const [out] = tuneVoice([voice], RATE, pitch, { ...HARD, strength: 0 });
    expect(out).not.toBe(voice);
    expect(out).toEqual(voice);
  });

  it('leaves everything without a pitch alone, to the sample', () => {
    const before = voice.slice();
    const [out] = tuneVoice([voice], RATE, pitch, HARD);
    expect(voice).toEqual(before);
    expect(out!.length).toBe(voice.length);
    const hop = pitch.hopSec * RATE;
    let changed = 0;
    let untouched = 0;
    for (let i = 0; i < voice.length; i += 1) {
      const f = Math.floor(i / hop);
      if (pitch.hz[f] || pitch.hz[f + 1]) continue;
      untouched += 1;
      if (out![i] !== voice[i]) changed += 1;
    }
    expect(untouched).toBeGreaterThan(0.4 * RATE);
    expect(changed).toBe(0);
  });

  it('never clicks, and stays as loud as it was', () => {
    for (const settings of [HARD, NATURAL]) {
      const [out] = tuneVoice([voice], RATE, pitch, settings);
      expect(worstKink(voice, out!)).toBeLessThan(1.6);
      for (const [from, to] of held) {
        const change = 10 * Math.log10(power(out!, from, to) / power(voice, from, to));
        expect(Math.abs(change)).toBeLessThan(0.3);
      }
    }
  });

  it('chooses from the scale', () => {
    const sharp = sing({ sampleRate: RATE, seconds: 0.8, midi: () => 60.8 });
    const track = detectPitch(sharp, RATE);
    const tuned = (notes: TuneSettings['notes']) =>
      mean(heard(tuneVoice([sharp], RATE, track, { ...HARD, notes })[0]!, 0.2, 0.6));
    expect(tuned(null)).toBeCloseTo(61, 1);
    expect(tuned([0, 2, 4, 5, 7, 9, 11])).toBeCloseTo(60, 1);
    // C sharp is in A major, and in B flat minor.
    expect(tuned([1, 2, 4, 6, 8, 9, 11])).toBeCloseTo(61, 1);
    expect(tuned([0, 1, 3, 5, 6, 8, 10])).toBeCloseTo(61, 1);
  });

  it('does not flutter when the voice hangs between two notes', () => {
    const between = sing({
      sampleRate: RATE,
      seconds: 1.4,
      midi: (sec) => 57.5 + 0.12 * Math.sin(2 * Math.PI * 5 * sec),
      jitter: 0.004,
    });
    const [out] = tuneVoice([between], RATE, detectPitch(between, RATE), HARD);
    expect(spread(heard(out!, 0.1, 1.3))).toBeLessThan(0.1);
  });

  it('keeps the rings of the mouth where they are', () => {
    // Low enough for partials to show where the mouth rings: at 280, 2250 and 2900 Hz.
    const singAt = (note: number) =>
      sing({ sampleRate: RATE, seconds: 1.2, midi: () => note, mouth: EE });
    const low = singAt(45.45);
    const [out] = tuneVoice([low], RATE, detectPitch(low, RATE), HARD);
    const inTune = singAt(45);
    const ringNear = (samples: Float32Array, from: number, to: number) => {
      const base = 110;
      let sum = 0;
      let weight = 0;
      for (let h = Math.ceil(from / base); h * base < to; h += 1) {
        const strength = strengthAt(samples, RATE, h * base, 0.3, 0.6) ** 2;
        sum += strength * h * base;
        weight += strength;
      }
      return sum / weight;
    };
    for (const [from, to] of [
      [1900, 2600],
      [2600, 3250],
    ] as const) {
      const wanted = ringNear(inTune, from, to);
      expect(Math.abs(ringNear(out!, from, to) / wanted - 1)).toBeLessThan(0.03);
    }
  });

  it('uses a consonant in the middle of a note once', () => {
    const bright = (samples: Float32Array, from: number, to: number) => {
      const energy: number[] = [];
      for (let i = Math.round(from * RATE); i < to * RATE; i += 1) {
        const x = samples[i]! - 3 * samples[i - 1]! + 3 * samples[i - 2]! - samples[i - 3]!;
        energy.push(x * x);
      }
      const sum = energy.reduce((all, x) => all + x, 0);
      const middle = energy.reduce((all, x, i) => all + x * i, 0) / sum;
      const width = Math.sqrt(energy.reduce((all, x, i) => all + x * (i - middle) ** 2, 0) / sum);
      return { sum, middle: middle / RATE, width };
    };
    const plain = sing({ sampleRate: RATE, seconds: 1, midi: () => 52.55 });
    // A period is used twice every 19 or so, that is about every 0.11 s: once within these.
    for (let at = 0.45; at < 0.57; at += 0.01) {
      const sung = plain.slice();
      addBurst(sung, RATE, at, 0.01, 0.6);
      const settings: TuneSettings = { ...HARD, notes: B_MAJOR };
      const [out] = tuneVoice([sung], RATE, detectPitch(sung, RATE), settings);
      const was = bright(sung, at - 0.02, at + 0.03);
      const is = bright(out!, at - 0.02, at + 0.03);
      expect(is.sum / was.sum).toBeGreaterThan(0.35);
      expect(is.sum / was.sum).toBeLessThan(1.2);
      expect(is.width / was.width).toBeLessThan(1.4);
      // Within a period of where it was.
      expect(Math.abs(is.middle - was.middle)).toBeLessThan(0.006);
    }
  });

  it('moves both channels together', () => {
    const left = voice.slice(0, RATE);
    const right = left.map((x) => 0.5 * x);
    const track = detectPitch(left, RATE);
    const [a, b] = tuneVoice([left, right], RATE, track, HARD);
    let off = 0;
    a!.forEach((x, i) => (off = Math.max(off, Math.abs(b![i]! - 0.5 * x))));
    expect(off).toBeLessThan(1e-6);
    // Even when they are each other's opposite, and together would be silence.
    const [c] = tuneVoice([left, left.map((x) => -x)], RATE, track, HARD);
    expect(mean(heard(c!, 0.3, 0.6))).toBeCloseTo(57, 1);
  });

  it('survives odd input', () => {
    const empty = { hopSec: 0.005, hz: new Float32Array(0), level: new Float32Array(0) };
    expect(tuneVoice([], RATE, empty, HARD)).toEqual([]);
    expect(tuneVoice([new Float32Array(0)], RATE, empty, HARD)).toEqual([new Float32Array(0)]);
    expect(tuneVoice([voice], RATE, empty, HARD)[0]).toEqual(voice);
    // A pitch that goes on after the recording ends.
    const short = voice.slice(0, Math.round(0.5 * RATE));
    expect(tuneVoice([short], RATE, pitch, HARD)[0]!.length).toBe(short.length);
    const broken = voice.slice();
    broken[10_000] = NaN;
    const [out] = tuneVoice([broken], RATE, pitch, HARD);
    expect(out!.every((x) => Number.isFinite(x))).toBe(true);
  });
});
