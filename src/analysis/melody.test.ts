import { describe, expect, it } from 'vitest';
import { melodyNotes, type MelodyNote } from './melody';
import { detectPitch, type PitchTrack } from './pitch';
import { addNoise, melody, MM, OO, sing } from './test-voice';

const RATE = 24_000;
const HOP = 0.005;

/** A pitch track without any sound behind it. `note` of null is silence. */
function track(
  seconds: number,
  note: (sec: number) => number | null,
  level: (sec: number) => number = () => 0.1,
): PitchTrack {
  const frames = Math.round(seconds / HOP);
  const hz = new Float32Array(frames);
  const loud = new Float32Array(frames);
  for (let f = 0; f < frames; f += 1) {
    const midi = note(f * HOP);
    if (midi !== null) hz[f] = 440 * 2 ** ((midi - 69) / 12);
    loud[f] = midi === null ? 0.0005 : level(f * HOP);
  }
  return { hopSec: HOP, hz, level: loud };
}

const names = (notes: MelodyNote[]): number[] => notes.map((note) => note.midi);

function expectOrder(notes: MelodyNote[]): void {
  notes.forEach((note, n) => {
    expect(note.lengthSec).toBeGreaterThanOrEqual(0.08 - 1e-9);
    expect(note.velocity).toBeGreaterThanOrEqual(0.3);
    expect(note.velocity).toBeLessThanOrEqual(1);
    const next = notes[n + 1];
    if (next) expect(note.startSec + note.lengthSec).toBeLessThanOrEqual(next.startSec + 1e-9);
  });
}

describe('melodyNotes', () => {
  const tune = [
    [null, 0.3],
    [60, 0.4],
    [62, 0.35],
    [64, 0.6],
    [null, 0.15],
    [67, 0.4],
    [64, 0.35],
    [60, 0.5],
    [null, 0.3],
  ] as const;

  // Humming is anywhere between two keys, and wobbles nearly as far.
  it.each([0, 0.3, 0.48, -0.45])('writes down a hummed line that is %f off the piano', (off) => {
    const line = melody(tune, 0.06);
    const hum = sing({
      sampleRate: RATE,
      seconds: 3.4,
      midi: (sec) => {
        const note = line(sec);
        return note === null ? null : note - 12 + off + 0.5 * Math.sin(2 * Math.PI * 5.3 * sec);
      },
      mouth: MM,
      jitter: 0.005,
      shimmer: 0.05,
      breath: 0.1,
    });
    addNoise(hum, 0.001);
    const notes = melodyNotes(detectPitch(hum, RATE));
    expect(names(notes)).toEqual([48, 50, 52, 55, 52, 48]);
    expectOrder(notes);
    [0.3, 0.7, 1.05, 1.8, 2.2, 2.55].forEach((start, n) => {
      expect(Math.abs(notes[n]!.startSec - start)).toBeLessThan(0.06);
    });
  });

  it('keeps to the singer’s key when it sinks along the way', () => {
    const steps = Array.from({ length: 40 }, (_, n) => [[60, 62, 64, 62][n % 4]!, 0.5] as const);
    const line = melody(steps, 0.05);
    const notes = melodyNotes(track(20, (sec) => line(sec)! - sec * 0.06));
    // More than a semitone flat at the end, but still the same tune.
    const start = notes[0]!.midi;
    expect(names(notes)).toEqual(steps.map(([note]) => note - 60 + start));
  });

  it('strikes a note again when the level dips, not when it swells or shakes', () => {
    const da = (sec: number) => {
      const into = sec % 0.35;
      return into > 0.31 ? 0.02 : 0.1;
    };
    const again = melodyNotes(track(2.1, () => 55, da));
    expect(names(again)).toEqual([55, 55, 55, 55, 55, 55]);
    expectOrder(again);
    again.slice(1).forEach((note, n) => {
      expect(Math.abs(note.startSec - (n + 1) * 0.35)).toBeLessThan(0.02);
    });

    const shaking = (sec: number) => 0.08 + 0.02 * Math.sin(2 * Math.PI * 5.5 * sec);
    expect(melodyNotes(track(2, () => 55, shaking)).length).toBe(1);
    const swelling = (sec: number) => (sec < 1 ? 0.1 - 0.08 * sec : 0.02 + 0.08 * (sec - 1));
    expect(melodyNotes(track(2, () => 55, swelling)).length).toBe(1);
  });

  it('ignores blips, octave jumps and moments without a pitch', () => {
    const odd = (sec: number) => {
      if (sec > 0.3 && sec < 0.34) return 59;
      if (sec > 0.6 && sec < 0.75) return 67;
      if (sec > 1 && sec < 1.03) return null;
      return 55;
    };
    const steady: PitchTrack = { ...track(1.5, odd), level: new Float32Array(300).fill(0.1) };
    const notes = melodyNotes(steady);
    expect(names(notes)).toEqual([55]);
    expect(notes[0]!.lengthSec).toBeCloseTo(1.5, 1);
    // On its own, a blip is nothing at all.
    expect(melodyNotes(track(1, (sec) => (sec > 0.5 && sec < 0.56 ? 55 : null)))).toEqual([]);
  });

  it('writes two notes for a slide between them', () => {
    const slide = (sec: number) => (sec < 0.6 ? 55 : sec < 1 ? 55 + 12.5 * (sec - 0.6) : 60);
    const notes = melodyNotes(track(1.8, slide));
    expect(names(notes)).toEqual([55, 60]);
    expect(notes[1]!.startSec).toBeCloseTo(0.8, 1);
  });

  it('hits louder notes harder', () => {
    const steps = [
      [60, 0.4],
      [62, 0.4],
      [64, 0.4],
    ] as const;
    const line = melody(steps, 0);
    const voice = sing({
      sampleRate: RATE,
      seconds: 1.2,
      midi: line,
      mouth: OO,
      level: (sec) => (sec < 0.4 ? 0.02 : sec < 0.8 ? 0.2 : 0.07),
    });
    const [soft, loud, middling] = melodyNotes(detectPitch(voice, RATE)).map((n) => n.velocity);
    expect(loud).toBeCloseTo(1, 5);
    expect(soft).toBeLessThan(middling!);
    expect(middling).toBeLessThan(0.9);
    expect(soft).toBeGreaterThan(0.4);
  });

  it('finds nothing in silence', () => {
    expect(melodyNotes(track(1, () => null))).toEqual([]);
    expect(melodyNotes(track(0, () => null))).toEqual([]);
  });
});
