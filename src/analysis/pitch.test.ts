import { describe, expect, it } from 'vitest';
import { toMidi } from './note-path';
import { detectPitch, type PitchTrack } from './pitch';
import { AH, addBurst, addNoise, EE, melody, MM, OO, sing, type Mouth } from './test-voice';

const RATE = 24_000;

/** How far off each voiced frame is, in cents, and how many frames are wrong about there being a voice. */
function compare(track: PitchTrack, sung: (sec: number) => number | null) {
  const cents: number[] = [];
  let missed = 0;
  let voiced = 0;
  let invented = 0;
  let silent = 0;
  track.hz.forEach((hz, f) => {
    const sec = f * track.hopSec;
    const note = sung(sec);
    // Within 20 ms of a start or an end either answer is right.
    if ((sung(sec - 0.02) === null) !== (sung(sec + 0.02) === null)) return;
    if (note === null) {
      silent += 1;
      if (hz > 0) invented += 1;
      return;
    }
    voiced += 1;
    if (hz === 0) missed += 1;
    else cents.push(100 * Math.abs(toMidi(hz) - note));
  });
  cents.sort((a, b) => a - b);
  return {
    typical: cents[Math.floor(cents.length / 2)] ?? NaN,
    worst: cents[Math.floor(cents.length * 0.98)] ?? NaN,
    missed: missed / Math.max(1, voiced),
    invented: invented / Math.max(1, silent),
  };
}

/** Quieter lows, as a phone's microphone hears them. */
function throughPhone(samples: Float32Array): Float32Array {
  const keep = 1 / (1 + (2 * Math.PI * 150) / RATE);
  let y = 0;
  let before = 0;
  return samples.map((x) => {
    y = keep * (y + x - before);
    before = x;
    return y;
  });
}

describe('detectPitch', () => {
  it.each<[string, number, Mouth]>([
    ['a low bass', 36.4, AH],
    ['a man', 47.7, OO],
    ['a woman', 62.2, EE],
    ['a child humming', 71.6, MM],
    ['the top of a soprano', 84, AH],
  ])('finds the steady note of %s within a few cents', (_, note, mouth) => {
    const sung = (sec: number) => (sec > 0.1 && sec < 0.7 ? note : null);
    const voice = sing({ sampleRate: RATE, seconds: 0.8, midi: sung, mouth });
    const result = compare(detectPitch(voice, RATE), sung);
    expect(result.typical).toBeLessThan(1);
    expect(result.worst).toBeLessThan(4);
    expect(result.missed).toBe(0);
  });

  it.each([8_000, 44_100, 48_000, 96_000])('works at %i Hz', (sampleRate) => {
    const voice = sing({ sampleRate, seconds: 0.4, midi: () => 57.3 });
    const track = detectPitch(voice, sampleRate);
    expect(track.hopSec).toBeCloseTo(0.005, 3);
    expect(track.hz.length).toBe(track.level.length);
    expect(track.hz.length * track.hopSec).toBeCloseTo(0.4, 1);
    expect(toMidi(track.hz[Math.round(0.2 / track.hopSec)]!)).toBeCloseTo(57.3, 1);
  });

  it('follows a rough, breathy voice on a phone in a noisy room, with consonants, slides and vibrato', () => {
    const line = melody(
      [
        [null, 0.3],
        [45, 0.4],
        [47, 0.3],
        [52, 0.5],
        [null, 0.2],
        [57, 0.4],
        [64, 0.3],
        [52, 0.4],
        [null, 0.3],
        [69, 0.4],
        [null, 0.3],
      ],
      0.06,
    );
    const sung = (sec: number) => {
      const note = line(sec);
      return note === null ? null : note + 0.4 * Math.sin(2 * Math.PI * 5.5 * sec);
    };
    const voice = throughPhone(
      sing({
        sampleRate: RATE,
        seconds: 3.8,
        midi: sung,
        jitter: 0.008,
        shimmer: 0.08,
        breath: 0.3,
      }),
    );
    addNoise(voice, 0.015);
    addBurst(voice, RATE, 0.25, 0.04);
    addBurst(voice, RATE, 1.85, 0.08);
    addBurst(voice, RATE, 2.9, 0.1);
    const result = compare(detectPitch(voice, RATE), sung);
    expect(result.typical).toBeLessThan(8);
    // Not one octave wrong: nothing is even a semitone and a half off.
    expect(result.worst).toBeLessThan(60);
    expect(result.missed).toBeLessThan(0.06);
    expect(result.invented).toBeLessThan(0.05);
  });

  it('hears a soft ending almost to the end', () => {
    const voice = sing({
      sampleRate: RATE,
      seconds: 1.5,
      midi: () => 55,
      breath: 0.1,
      level: (sec) => 0.2 * Math.exp(-3.5 * sec),
    });
    addNoise(voice, 0.0005);
    const { hz, hopSec } = detectPitch(voice, RATE);
    expect(hz.slice(0, Math.floor(1.4 / hopSec)).every((value) => value > 0)).toBe(true);
  });

  it('hears no note in noise, mains hum, or silence', () => {
    const noise = new Float32Array(RATE);
    addNoise(noise, 0.01);
    expect(detectPitch(noise, RATE).hz.every((hz) => hz === 0)).toBe(true);
    const hum = noise.map(
      (x, i) =>
        x * 0.05 +
        0.0006 * Math.sin((2 * Math.PI * 50 * i) / RATE) +
        0.0002 * Math.sin((2 * Math.PI * 150 * i) / RATE),
    );
    expect(detectPitch(hum, RATE).hz.every((hz) => hz === 0)).toBe(true);
    expect(detectPitch(new Float32Array(RATE), RATE).hz.every((hz) => hz === 0)).toBe(true);
  });

  it('measures how loud each moment is', () => {
    const tone = new Float32Array(RATE).map((_, i) =>
      i < RATE / 2 ? 0 : 0.5 * Math.sin((2 * Math.PI * 440 * i) / RATE),
    );
    const { level, hopSec } = detectPitch(tone, RATE);
    expect(level[Math.round(0.25 / hopSec)]).toBe(0);
    expect(level[Math.round(0.75 / hopSec)]).toBeCloseTo(0.5 / Math.SQRT2, 2);
  });

  it('survives an empty take and samples that are not numbers', () => {
    expect(detectPitch(new Float32Array(0), RATE).hz.length).toBe(0);
    const voice = sing({ sampleRate: RATE, seconds: 0.5, midi: () => 57 });
    voice[3000] = NaN;
    const { hz, level } = detectPitch(voice, RATE);
    expect(hz.every((value) => Number.isFinite(value))).toBe(true);
    expect(level.every((value) => Number.isFinite(value))).toBe(true);
    expect(toMidi(hz[80]!)).toBeCloseTo(57, 1);
  });
});
