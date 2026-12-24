import { describe, expect, it } from 'vitest';
import { toMidi } from './note-path';
import { detectPitch } from './pitch';
import { bandDb, hzOf, levelDb, mean, pitchLine, worstKink } from './test-measure';
import { addBurst, addNoise, AH, EE, melody, OO, sing, strengthAt, type Mouth } from './test-voice';
import { tuneVoice, UNTUNED, type TuneSettings } from './tune';

const RATE = 24_000;
/** Every note but C, D, F, G and A. */
const B_MAJOR = [1, 3, 4, 6, 8, 10, 11];
const HARD: TuneSettings = { ...UNTUNED, strength: 1, speedMs: 0 };
const NATURAL: TuneSettings = { ...UNTUNED, strength: 1, speedMs: 80 };

/** The notes heard between two moments, one per frame. */
function heard(samples: Float32Array, fromSec: number, toSec: number): number[] {
  const { hz, hopSec } = detectPitch(samples, RATE);
  return Array.from(hz.slice(Math.ceil(fromSec / hopSec), Math.floor(toSec / hopSec)), toMidi);
}

const spread = (values: number[]): number => Math.max(...values) - Math.min(...values);

function power(samples: Float32Array, fromSec: number, toSec: number): number {
  let sum = 0;
  for (let i = Math.round(fromSec * RATE); i < toSec * RATE; i += 1) sum += samples[i]! ** 2;
  return sum;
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
      expect(worstKink(voice, out!, RATE)).toBeLessThan(1.6);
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

/** Voices of every height: [name, middle of the melody, mouth]. */
const SINGERS: readonly [string, number, Mouth][] = [
  ['a low man', 43, AH],
  ['a man', 52, OO],
  ['a woman', 64, AH],
  ['a child', 74, EE],
];

/** Three notes with a rest around them: a step up, and a third down. */
const TUNE = [
  [null, 0.15],
  [0.3, 0.5],
  [1.8, 0.6],
  [-1.25, 0.5],
  [null, 0.15],
] as const;
/** The middle of each, in seconds, without the way there. */
const NOTES = [
  [0.25, 0.57],
  [0.77, 1.17],
  [1.37, 1.67],
] as const;

function tune(middle: number, mouth: Mouth, wobble = 0, noise = 0.0005): Float32Array {
  const line = melody(
    TUNE.map(([note, length]) => [note === null ? null : middle + note, length] as const),
    0.06,
  );
  const voice = sing({
    sampleRate: RATE,
    seconds: 1.9,
    midi: (sec) => {
      const note = line(sec);
      return note === null ? null : note + wobble * Math.sin(2 * Math.PI * 5.5 * sec);
    },
    mouth,
    jitter: 0.004,
    shimmer: 0.04,
    breath: 0.05,
  });
  addNoise(voice, noise);
  return voice;
}

/** Whole swings of a vibrato of 5.5 a second fit in here: what is left is the note. */
const middleOf = ([from, to]: readonly [number, number]): [number, number] => {
  const swing = 1 / 5.5;
  const long = Math.max(1, Math.floor((to - from) / swing)) * swing;
  const start = (from + to - long) / 2;
  return [start, start + long - 0.01];
};

const tuned = (voice: Float32Array, settings: Partial<TuneSettings>): Float32Array =>
  tuneVoice([voice], RATE, detectPitch(voice, RATE), { ...UNTUNED, ...settings })[0]!;

/** How far a line swings around its middle, in semitones: half of what lies between top and bottom. */
const swing = (line: number[]): number => spread(line) / 2;

describe('a pinned note', () => {
  it.each(SINGERS)('of %s goes to its pitch whole, whatever the rest does', (_, middle, mouth) => {
    const voice = tune(middle, mouth, 0.3);
    const [from, to] = [0.65, 1.25];
    for (const by of [-5, -1, 2, 4]) {
      const pins = [{ startSec: from, lengthSec: to - from, midi: middle + 2 + by }];
      for (const settings of [
        { pins },
        { pins, speedMs: 0 },
        { pins, strength: 1, speedMs: 20, vibrato: 0 },
        { pins, strength: 0.3, speedMs: 200, notes: B_MAJOR },
      ]) {
        const out = tuned(voice, settings);
        const line = pitchLine(out, RATE, ...middleOf(NOTES[1]), middle + 2 + by);
        expect(Math.abs(mean(line) - middle - 2 - by)).toBeLessThan(0.05);
      }
    }
  });

  it('leaves its neighbours where they are, and glides to them', () => {
    const voice = tune(57, AH);
    const pins = [{ startSec: 0.65, lengthSec: 0.6, midi: 63 }];
    const out = tuned(voice, { pins });
    for (const [n, note] of [
      [0, 57.3],
      [2, 55.75],
    ] as const) {
      const line = pitchLine(out, RATE, ...middleOf(NOTES[n]!), note);
      expect(Math.abs(mean(line) - note)).toBeLessThan(0.05);
    }
    // Across both joins nothing jumps: the way is made in steps, not in one.
    for (const at of [0.65, 1.25]) {
      const { hz, hopSec } = detectPitch(out, RATE);
      const way = Array.from(
        hz.slice(Math.round((at - 0.1) / hopSec), Math.round((at + 0.1) / hopSec)),
        toMidi,
      );
      expect(way.every(Number.isFinite)).toBe(true);
      const steps = way.slice(1).map((note, n) => Math.abs(note - way[n]!));
      expect(Math.max(...steps)).toBeLessThan(1.2);
    }
    expect(worstKink(voice, out, RATE)).toBeLessThan(1.8);
  });

  it('is on its pitch even when it is short', () => {
    const line = melody(
      [
        [null, 0.1],
        [57, 0.4],
        [59, 0.16],
        [57, 0.4],
        [null, 0.1],
      ],
      0.03,
    );
    const voice = sing({ sampleRate: RATE, seconds: 1.16, midi: line, jitter: 0.004 });
    const pins = [{ startSec: 0.5, lengthSec: 0.16, midi: 64 }];
    const out = tuned(voice, { pins, speedMs: 80 });
    const heardThere = pitchLine(out, RATE, 0.565, 0.605, 64, { lengthSec: 0.05 });
    expect(Math.abs(mean(heardThere) - 64)).toBeLessThan(0.1);
  });

  it('touches nothing outside the breath it was sung in', () => {
    const line = melody([
      [null, 0.1],
      [57, 0.5],
      [null, 0.2],
      [60, 0.5],
      [null, 0.1],
    ]);
    const voice = sing({ sampleRate: RATE, seconds: 1.4, midi: line, jitter: 0.004 });
    const out = tuned(voice, { pins: [{ startSec: 0.8, lengthSec: 0.5, midi: 62 }] });
    const until = Math.round(0.7 * RATE);
    expect(out.slice(0, until)).toEqual(voice.slice(0, until));
    expect(mean(pitchLine(out, RATE, 0.9, 1.2, 62))).toBeCloseTo(62, 1);
  });

  it('can be next to another one, or on top of it', () => {
    const voice = tune(57, AH);
    const pins = [
      { startSec: 0.15, lengthSec: 0.5, midi: 60 },
      { startSec: 0.6, lengthSec: 0.65, midi: 55 },
      { startSec: 1.27, lengthSec: 0.47, midi: 62 },
    ];
    const out = tuned(voice, { pins });
    pins.forEach(({ midi }, n) => {
      const line = pitchLine(out, RATE, ...middleOf(NOTES[n]!), midi);
      expect(Math.abs(mean(line) - midi)).toBeLessThan(0.05);
    });
  });
});

describe('vibrato', () => {
  it.each(SINGERS)('of %s stays or goes', (_, middle, mouth) => {
    const voice = tune(middle, mouth, 0.4);
    // Short looks, or the measuring evens the wobble out by itself.
    const look = { lengthSec: Math.max(0.045, 5 / hzOf(middle)) };
    NOTES.forEach((note, n) => {
      const at = middle + TUNE[n + 1]![0]!;
      const range = middleOf(note);
      const own = swing(pitchLine(voice, RATE, range[0], range[1], at, look));
      const swingWith = (settings: Partial<TuneSettings>): number =>
        swing(pitchLine(tuned(voice, settings), RATE, ...range, at, look));
      expect(swingWith({ strength: 1, speedMs: 80 })).toBeGreaterThan(0.8 * own);
      for (const speedMs of [0, 20, 80, 300]) {
        expect(swingWith({ strength: 1, speedMs, vibrato: 0 })).toBeLessThan(0.08);
      }
      expect(swingWith({ vibrato: 0 })).toBeLessThan(0.1);
      const half = swingWith({ strength: 1, speedMs: 80, vibrato: 0.5 }) / own;
      expect(half).toBeGreaterThan(0.3);
      expect(half).toBeLessThan(0.65);
    });
  });

  it('can go without the tune going with it', () => {
    const voice = tune(57, AH, 0.4);
    const out = tuned(voice, { vibrato: 0 });
    NOTES.forEach((note, n) => {
      const at = 57 + TUNE[n + 1]![0]!;
      expect(Math.abs(mean(pitchLine(out, RATE, ...middleOf(note), at)) - at)).toBeLessThan(0.05);
    });
    expect(worstKink(voice, out, RATE)).toBeLessThan(1.6);
  });
});

/** Where the mouth rings: the middle of what is heard between two frequencies. */
function ringOf(samples: Float32Array, note: number, from: number, to: number): number {
  let sum = 0;
  let weight = 0;
  for (let h = Math.ceil(from / hzOf(note)); h * hzOf(note) < to; h += 1) {
    const strength = strengthAt(samples, RATE, h * hzOf(note), 0.3, 0.5) ** 2;
    sum += strength * Math.log2(h * hzOf(note));
    weight += strength;
  }
  return 12 * (sum / weight);
}

describe('shift and formant', () => {
  const still = (note: number, mouth: Mouth, size = 0) =>
    sing({
      sampleRate: RATE,
      seconds: 1.1,
      midi: (sec) => (sec > 0.05 && sec < 1.05 ? note : null),
      mouth: mouth.map(([hz, width]) => [hz * 2 ** (size / 12), width * 2 ** (size / 12)] as const),
      jitter: 0.003,
      breath: 0.02,
    });

  it.each([-7, -3, 4, 7])('a shift of %i moves the pitch and not the mouth', (shift) => {
    for (const [middle, mouth] of [
      [45, AH],
      [52, EE],
    ] as const) {
      const voice = still(middle, mouth);
      const out = tuned(voice, { shift });
      const line = pitchLine(out, RATE, 0.3, 0.8, middle + shift);
      expect(Math.abs(mean(line) - middle - shift)).toBeLessThan(0.05);
      // As the same singer would sound on that note.
      const same = still(middle + shift, mouth);
      const moved =
        ringOf(out, middle + shift, 1800, 3200) - ringOf(same, middle + shift, 1800, 3200);
      expect(Math.abs(moved)).toBeLessThan(1);
      expect(Math.abs(levelDb(out, RATE, 0.2, 0.9) - levelDb(voice, RATE, 0.2, 0.9))).toBeLessThan(
        0.3,
      );
    }
  });

  it.each([-6, -3, 3, 6])('a formant of %i moves the mouth and not the pitch', (formant) => {
    for (const [middle, mouth] of [
      [45, AH],
      [52, EE],
      [64, AH],
    ] as const) {
      const voice = still(middle, mouth);
      const out = tuned(voice, { formant });
      const line = pitchLine(out, RATE, 0.3, 0.8, middle);
      expect(Math.abs(mean(line) - middle)).toBeLessThan(0.05);
      if (middle > 60) continue;
      // Rings at 2.4 or 2.25 and 2.9 kHz, now that much higher or lower.
      const size = 2 ** (formant / 12);
      const was = ringOf(voice, middle, 1800, 3200);
      const is = ringOf(out, middle, 1800 * size, 3200 * size);
      expect(Math.abs(is - was - formant)).toBeLessThan(0.6);
    }
  });

  it.each([-6, -3, 3, 6])('a formant of %i sounds like a singer of that size', (formant) => {
    for (const mouth of [AH, EE]) {
      const differences = [0, 0, 0];
      // Which partial happens to be on a ring differs from note to note, so several of them.
      const notes = [43, 45, 47, 49, 51, 53];
      for (const note of notes) {
        const out = tuned(still(note, mouth), { formant });
        const other = still(note, mouth, formant);
        [
          [120, 700],
          [700, 1500],
          [1500, 4000],
        ].forEach(([low, high], b) => {
          const size = 2 ** (formant / 12);
          const band = [low! * size, high! * size] as const;
          differences[b]! +=
            bandDb(out, RATE, band, 0.2, 0.9) - bandDb(other, RATE, band, 0.2, 0.9);
        });
      }
      const [low, between, high] = differences.map((sum) => Math.abs(sum / notes.length));
      expect(low).toBeLessThan(2);
      // Between two rings, where 25 dB less sounds than on them.
      expect(between).toBeLessThan(5);
      expect(high).toBeLessThan(2);
    }
  });

  it('go together with tuning, without a click', () => {
    const voice = tune(57, AH, 0.3);
    const out = tuned(voice, { strength: 1, speedMs: 20, shift: 5, formant: -2, notes: B_MAJOR });
    // The nearest of B major to 57.3, 58.8 and 55.75, and five up.
    [58, 59, 56].forEach((note, n) => {
      const line = pitchLine(out, RATE, ...middleOf(NOTES[n]!), note + 5);
      expect(Math.abs(mean(line) - note - 5)).toBeLessThan(0.12);
    });
    expect(worstKink(voice, out, RATE)).toBeLessThan(2);
  });

  it('sing no louder at the top of what there is, where the sound would fold over', () => {
    const voice = still(57, EE);
    addNoise(voice, 0.02);
    const out = tuned(voice, { formant: 12 });
    // All that is above half of the range has nowhere to go.
    const loud = bandDb(out, RATE, [200, 6000], 0.2, 0.9);
    expect(bandDb(out, RATE, [11_000, 12_000], 0.2, 0.9)).toBeLessThan(loud - 25);
  });
});
