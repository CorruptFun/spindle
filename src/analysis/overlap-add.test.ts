import { describe, expect, it } from 'vitest';
import { findMarks, type Marks } from './marks';
import { toMidi } from './note-path';
import { layPeriods } from './overlap-add';
import { detectPitch } from './pitch';
import { finish } from './steps';
import { AH, EE, sing, strengthAt, type Mouth } from './test-voice';
import { keepLowVoice, toVoiceBand } from './voice-band';

const RATE = 24_000;
const hzOf = (midi: number): number => 440 * 2 ** ((midi - 69) / 12);

function marksOf(voice: Float32Array, midi: number, from: number, to: number): Marks {
  const band = toVoiceBand(voice, RATE);
  const period = band.sampleRate / hzOf(midi);
  const marks = finish(
    findMarks(
      keepLowVoice(band.samples, band.sampleRate),
      from * band.sampleRate,
      to * band.sampleRate,
      ((from + to) / 2) * band.sampleRate,
      () => period,
      0.003 * band.sampleRate,
    ),
  );
  return { at: marks.at.map((at) => at * band.step), alike: marks.alike };
}

describe('findMarks', () => {
  it('finds one place in every period, evenly', () => {
    const voice = sing({ sampleRate: RATE, seconds: 1, midi: () => 50 });
    const { at, alike } = marksOf(voice, 50, 0.1, 0.9);
    const period = RATE / hzOf(50);
    expect(at.length).toBe(Math.round((0.8 * RATE) / period));
    for (let k = 1; k < at.length; k += 1) {
      expect(Math.abs(at[k]! - at[k - 1]! - period)).toBeLessThan(0.15);
    }
    expect(Math.min(...alike)).toBeGreaterThan(0.95);
  });
});

describe('layPeriods', () => {
  it.each<[string, number, number, Mouth]>([
    ['down four semitones', 47, -4, AH],
    ['up four semitones', 47, 4, AH],
    ['down three semitones', 45, -3, EE],
    ['up three semitones', 45, 3, EE],
  ])('moves a voice %s and keeps the mouth', (_, midi, by, mouth) => {
    const mask = (note: number) => (sec: number) => (sec > 0.05 && sec < 1.15 ? note : null);
    const voice = sing({ sampleRate: RATE, seconds: 1.2, midi: mask(midi), mouth });
    const marks = marksOf(voice, midi, 0.1, 1.1);
    const out = [voice.slice()];
    const ratios = new Float64Array(marks.at.length - 1).fill(2 ** (by / 12));
    finish(layPeriods([voice], out, marks, ratios, RATE));

    const pitch = detectPitch(out[0]!, RATE);
    const got = pitch.hz[Math.round(0.6 / pitch.hopSec)]!;
    expect(Math.abs(toMidi(got) - midi - by)).toBeLessThan(0.08);

    // The same singer singing that note is what it should sound like.
    const real = sing({ sampleRate: RATE, seconds: 1.2, midi: mask(midi + by), mouth });
    const partials = Array.from({ length: Math.floor(4000 / got) }, (_, h) => h + 1);
    const dB = (samples: Float32Array, hz: number) =>
      20 * Math.log10(strengthAt(samples, RATE, hz, 0.35, 0.5) + 1e-9);
    const wanted = partials.map((h) => dB(real, h * hzOf(midi + by)));
    const loudest = Math.max(...wanted);
    let sum = 0;
    let count = 0;
    let between = -Infinity;
    partials.forEach((h, n) => {
      between = Math.max(between, dB(out[0]!, (h + 0.5) * got));
      if (wanted[n]! < loudest - 40) return;
      sum += (dB(out[0]!, h * got) - wanted[n]!) ** 2;
      count += 1;
    });
    expect(Math.sqrt(sum / count)).toBeLessThan(3.5);
    const power = (samples: Float32Array) =>
      samples.subarray(0.3 * RATE, 0.9 * RATE).reduce((all, x) => all + x * x, 0);
    expect(Math.abs(10 * Math.log10(power(out[0]!) / power(voice)))).toBeLessThan(0.2);
    // Nothing between the partials: no roughness.
    expect(between).toBeLessThan(loudest - 55);
  });

  it('gives back the same sound when nothing has to move', () => {
    const voice = sing({ sampleRate: RATE, seconds: 0.6, midi: () => 52, jitter: 0.01 });
    const marks = marksOf(voice, 52, 0.1, 0.5);
    const out = [voice.slice()];
    finish(layPeriods([voice], out, marks, new Float64Array(marks.at.length - 1).fill(1), RATE));
    let off = 0;
    voice.forEach((x, i) => (off = Math.max(off, Math.abs(out[0]![i]! - x))));
    expect(off).toBeLessThan(1e-5);
  });
});
