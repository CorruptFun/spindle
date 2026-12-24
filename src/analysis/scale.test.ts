import { describe, expect, it } from 'vitest';
import { createRng } from '@/synth/rng';
import { detectPitch } from './pitch';
import { guessScale } from './scale';
import { sungNotes, type SungNote } from './sung-notes';
import { melody, sing } from './test-voice';

type Tune = readonly (readonly [semitones: number, beats: number])[];

/**
 * Tunes everybody knows, in semitones from the first note of their scale. Whole verses: half of
 * one often rests on another note, and is then taken for a key close by with much the same notes.
 */
const MAJOR: Readonly<Record<string, Tune>> = {
  'Twinkle, twinkle': [
    ...[0, 0, 7, 7, 9, 9].map((n) => [n, 1] as const),
    [7, 2],
    ...[5, 5, 4, 4, 2, 2].map((n) => [n, 1] as const),
    [0, 2],
  ],
  'Ode to Joy': [
    ...[4, 4, 5, 7, 7, 5, 4, 2, 0, 0, 2, 4].map((n) => [n, 1] as const),
    [4, 1.5],
    [2, 0.5],
    [2, 2],
    ...[4, 4, 5, 7, 7, 5, 4, 2, 0, 0, 2, 4].map((n) => [n, 1] as const),
    [2, 1.5],
    [0, 0.5],
    [0, 2],
  ],
  'Frère Jacques': [
    ...[0, 2, 4, 0, 0, 2, 4, 0].map((n) => [n, 1] as const),
    ...[4, 5].map((n) => [n, 1] as const),
    [7, 2],
    ...[4, 5].map((n) => [n, 1] as const),
    [7, 2],
    ...[0, -5, 0].map((n, i) => [n, i === 2 ? 2 : 1] as const),
  ],
  'Amazing Grace': [
    [-5, 1],
    [0, 2],
    [4, 0.5],
    [0, 0.5],
    [4, 2],
    [2, 1],
    [0, 2],
    [-3, 1],
    [-5, 2],
    [-5, 1],
    [0, 2],
    [4, 0.5],
    [0, 0.5],
    [4, 2],
    [2, 1],
    [7, 5],
  ],
  'Auld Lang Syne': [
    [-5, 1],
    [0, 1.5],
    [-1, 0.5],
    [0, 1],
    [4, 1],
    [2, 1.5],
    [0, 0.5],
    [2, 1],
    [4, 1],
    [0, 1.5],
    [0, 0.5],
    [4, 1],
    [7, 1],
    [9, 3],
    [9, 1],
    [7, 1.5],
    [4, 0.5],
    [4, 1],
    [0, 1],
    [2, 1.5],
    [0, 0.5],
    [2, 1],
    [4, 1],
    [0, 1.5],
    [-3, 0.5],
    [-3, 1],
    [-5, 1],
    [0, 3],
  ],
  'Silent Night': [
    [7, 1.5],
    [9, 0.5],
    [7, 1],
    [4, 3],
    [7, 1.5],
    [9, 0.5],
    [7, 1],
    [4, 3],
    [14, 2],
    [14, 1],
    [11, 3],
    [12, 2],
    [12, 1],
    [7, 3],
    [9, 2],
    [9, 1],
    [12, 1.5],
    [11, 0.5],
    [9, 1],
    [7, 1.5],
    [9, 0.5],
    [7, 1],
    [4, 3],
    [14, 2],
    [14, 1],
    [17, 1.5],
    [14, 0.5],
    [11, 1],
    [12, 3],
    [16, 3],
    [12, 1.5],
    [7, 0.5],
    [4, 1],
    [7, 1.5],
    [5, 0.5],
    [2, 1],
    [0, 5],
  ],
};

const MINOR: Readonly<Record<string, Tune>> = {
  'God Rest Ye Merry': [
    ...[0, 0, 7, 7, 5, 3, 2, 0, -2, 0, 2, 3, 5].map((n) => [n, 1] as const),
    [7, 3],
    ...[0, 0, 7, 7, 5, 3, 2, 0, -2, 0, 2, 3, 5].map((n) => [n, 1] as const),
    [7, 3],
  ],
  'House of the Rising Sun': [
    [0, 1],
    [0, 2],
    [2, 1],
    [3, 2],
    [7, 1],
    [5, 2],
    [0, 4],
    [12, 1],
    [12, 2],
    [12, 1],
    [10, 2],
    [7, 1],
    [7, 5],
    [12, 1],
    [12, 2],
    [10, 1],
    [7, 1],
    [5, 1],
    [3, 1],
    [0, 4],
  ],
  // With the sharp seventh that singers use below the first note.
  'Coventry Carol': [
    [0, 1],
    [0, 1],
    [-1, 1],
    [0, 2],
    [3, 1],
    [2, 2],
    [0, 1],
    [-1, 3],
    [0, 1],
    [2, 1],
    [3, 1],
    [5, 2],
    [2, 1],
    [0, 3],
  ],
  'Volga Boatmen': [
    [3, 1.5],
    [0, 0.5],
    [5, 1],
    [0, 2],
    [3, 1.5],
    [0, 0.5],
    [5, 1],
    [0, 2],
    [3, 1],
    [7, 1],
    [5, 0.5],
    [8, 0.5],
    [7, 0.5],
    [5, 0.5],
    [3, 1],
    [0, 2],
  ],
};

const notesOf = (tune: Tune, root: number, off: (at: number) => number = () => 0): SungNote[] => {
  let at = 0;
  return tune.map(([semitones, beats]) => {
    const startSec = at * 0.5;
    at += beats;
    return { startSec, lengthSec: beats * 0.45, midi: root + semitones + off(startSec) };
  });
};

const all = [
  ...Object.entries(MAJOR).map(([name, tune]) => [name, 'major', tune] as const),
  ...Object.entries(MINOR).map(([name, tune]) => [name, 'minor', tune] as const),
];
const ROOTS = Array.from({ length: 12 }, (_, root) => root);

describe('guessScale', () => {
  it.each(all)('knows the key of %s, whichever it is sung in', (_, mode, tune) => {
    for (const root of ROOTS) {
      expect(guessScale(notesOf(tune, 57 + root))).toEqual({ root: (57 + root) % 12, mode });
    }
  });

  it.each(all)('knows it for %s sung out of tune by as much all along', (_, mode, tune) => {
    for (const off of [-0.45, -0.3, 0.2, 0.45]) {
      for (const root of [0, 5, 10]) {
        const sung = notesOf(tune, 60 + root, () => off);
        expect(guessScale(sung), `${off} off`).toEqual({ root, mode });
      }
    }
  });

  it.each(all)('knows it for %s sung as people sing', (_, mode, tune) => {
    // Every note missed by a little, and all of it going flat by a third of a semitone.
    const rng = createRng(3);
    for (const root of [2, 7, 9]) {
      const sung = notesOf(tune, 60 + root, (at) => 0.25 * rng.bipolar() - 0.02 * at);
      expect(guessScale(sung)).toEqual({ root, mode });
    }
  });

  it('says nothing when there is too little to go by', () => {
    const note = (midi: number, startSec: number, lengthSec = 0.4) => ({
      midi,
      startSec,
      lengthSec,
    });
    expect(guessScale([])).toBeNull();
    expect(guessScale([note(60, 0, 8)])).toBeNull();
    expect(guessScale([note(60, 0, 3), note(67, 3, 3), note(60, 6, 3), note(72, 9)])).toBeNull();
    // Three notes in passing.
    expect(guessScale([note(60, 0, 0.1), note(64, 0.1, 0.1), note(67, 0.2, 0.1)])).toBeNull();
    expect(guessScale([note(NaN, 0), note(60, 0, NaN), note(60, 0, -1)])).toBeNull();
  });

  it('says nothing when the notes belong to no key', () => {
    const steps = Array.from({ length: 24 }, (_, n) => n);
    const chromatic = steps.map((n) => ({ midi: 55 + n, startSec: n * 0.4, lengthSec: 0.4 }));
    expect(guessScale(chromatic)).toBeNull();
    const wholeTones = steps.map((n) => ({
      midi: 55 + 2 * (n % 12),
      startSec: n * 0.4,
      lengthSec: 0.4,
    }));
    expect(guessScale(wholeTones)).toBeNull();
  });

  it('goes by how long notes are, not by how many there are', () => {
    // C major held, with short slips of the voice between its notes.
    const held = [60, 64, 67, 65, 62, 60];
    const slips = [61, 63, 66, 66, 61];
    const sung = held.flatMap((midi, n) => [
      { midi, startSec: n, lengthSec: 0.9 },
      ...(slips[n] ? [{ midi: slips[n], startSec: n + 0.9, lengthSec: 0.08 }] : []),
    ]);
    expect(guessScale(sung)).toEqual({ root: 0, mode: 'major' });
  });

  it('works on a voice, from the sound to the key', () => {
    const RATE = 24_000;
    const beat = 0.45;
    // A little flat, which a singer alone nearly always is.
    const line = melody(
      MINOR['God Rest Ye Merry']!.slice(0, 14).map(([n, beats]) => [n + 57 - 0.3, beats * beat]),
      0.05,
    );
    const voice = sing({
      sampleRate: RATE,
      seconds: 16 * beat,
      midi: (sec) => {
        const note = line(sec);
        return note === null ? null : note + 0.3 * Math.sin(2 * Math.PI * 5.5 * sec);
      },
      jitter: 0.004,
      shimmer: 0.04,
      breath: 0.05,
    });
    expect(guessScale(sungNotes(detectPitch(voice, RATE)))).toEqual({ root: 9, mode: 'minor' });
  });
});
