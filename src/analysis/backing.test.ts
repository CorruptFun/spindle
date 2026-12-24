import { describe, expect, it } from 'vitest';
import type { BackingPart } from './backing';
import { detectPitch } from './pitch';
import { bandDb, levelDb, mean, pitchLine, worstKink } from './test-measure';
import { addBurst, addNoise, AH, EE, melody, OO, sing, type Mouth } from './test-voice';
import { tuneVoice, UNTUNED, type TuneSettings } from './tune';
import { makeVoice } from './voice-recipe';

const RATE = 24_000;
const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];

/** One note after the other, the last one after a breath, none of them quite in tune. */
const TUNE = [
  [null, 0.2],
  [0.25, 0.5],
  [2.3, 0.5],
  [3.8, 0.4],
  [null, 0.8],
  [7.2, 0.6],
  [null, 0.5],
] as const;
const HELD = [
  [0.35, 0.62],
  [0.85, 1.12],
  [1.35, 1.52],
  [2.55, 2.92],
] as const;

const singer = (middle: number, mouth: Mouth, wobble = 0.3) => {
  const line = melody(
    TUNE.map(([note, sec]) => [note === null ? null : middle + note, sec] as const),
    0.05,
  );
  const voice = sing({
    sampleRate: RATE,
    seconds: 3.5,
    midi: (sec) => {
      const note = line(sec);
      return note === null ? null : note + wobble * Math.sin(2 * Math.PI * 5.5 * sec);
    },
    mouth,
    jitter: 0.004,
    shimmer: 0.04,
    breath: 0.05,
  });
  addNoise(voice, 0.0005);
  return voice;
};

const part = (change: Partial<BackingPart>): BackingPart => ({
  steps: 0,
  gain: 1,
  pan: -1,
  seed: 1,
  ...change,
});

function withVoices(
  channels: Float32Array[],
  parts: readonly BackingPart[],
  { notes = C_MAJOR, ...tune }: Partial<TuneSettings> = {},
): Float32Array[] {
  const pitch = detectPitch(channels[0]!, RATE);
  const recipe = { clean: 0, tune: { ...UNTUNED, notes, ...tune }, backing: { parts, notes } };
  return makeVoice(channels, RATE, recipe, { pitch });
}

/** What was added on the left, where the right has nothing but the voice itself. */
const alone = ([left, right]: Float32Array[]): Float32Array =>
  left!.map((x, i) => (x - right![i]!) / Math.SQRT2);

const SINGERS = [
  ['a low man', 48, AH],
  ['a woman', 60, OO],
  ['a child', 72, EE],
] as const;

describe('a harmony', () => {
  it.each(SINGERS)('to %s is on the notes of the scale', (_, middle, mouth) => {
    const voice = singer(middle, mouth);
    for (const [steps, wanted] of [
      [2, [4, 5, 7, 11]],
      [-2, [-3, -1, 0, 4]],
      [4, [7, 9, 11, 14]],
      [-7, [-12, -10, -8, -5]],
    ] as const) {
      for (const tuning of [{}, { strength: 1, speedMs: 20 }]) {
        const own = alone(withVoices([voice], [part({ steps })], tuning));
        HELD.forEach(([from, to], n) => {
          const note = middle + wanted[n]!;
          const line = pitchLine(own, RATE, from, to, note);
          expect(Math.abs(mean(line) - note)).toBeLessThan(0.1);
        });
      }
    }
  });

  it('goes by where the voice is put, not by where it was sung', () => {
    const voice = singer(60, AH);
    const pins = [{ startSec: 0.7, lengthSec: 0.5, midi: 65 }];
    const own = alone(withVoices([voice], [part({ steps: 2 })], { strength: 1, pins }));
    expect(Math.abs(mean(pitchLine(own, RATE, ...HELD[1], 69)) - 69)).toBeLessThan(0.1);
    expect(Math.abs(mean(pitchLine(own, RATE, ...HELD[0], 64)) - 64)).toBeLessThan(0.1);
    // Moved up a fourth without being tuned: F, G, A and C.
    const moved = alone(withVoices([voice], [part({ steps: -2 })], { shift: 5 }));
    [62, 64, 65, 69].forEach((note, n) => {
      expect(
        Math.abs(mean(pitchLine(moved, RATE, HELD[n]![0], HELD[n]![1], note)) - note),
      ).toBeLessThan(0.1);
    });
  });

  it('counts in semitones where there is no scale', () => {
    const voice = singer(60, AH);
    const own = alone(withVoices([voice], [part({ steps: 5 })], { notes: null }));
    [65, 67, 69, 72].forEach((note, n) => {
      expect(
        Math.abs(mean(pitchLine(own, RATE, HELD[n]![0], HELD[n]![1], note)) - note),
      ).toBeLessThan(0.1);
    });
  });
});

describe('a double', () => {
  const voice = singer(57, AH);
  const lead = tuneVoice([voice], RATE, detectPitch(voice, RATE), {
    ...UNTUNED,
    notes: C_MAJOR,
    strength: 1,
    speedMs: 50,
  })[0]!;
  const double = (seed: number) =>
    alone(withVoices([voice], [part({ seed })], { strength: 1, speedMs: 50 }));

  it('sings the same notes a little differently, the same way every time', () => {
    const first = double(1);
    const second = double(2);
    HELD.forEach(([from, to], n) => {
      const near = Math.round(57 + TUNE[n < 3 ? n + 1 : 5]![0]!);
      const middle = mean(pitchLine(lead, RATE, from, to, near));
      for (const own of [first, second]) {
        const away = Math.abs(mean(pitchLine(own, RATE, from, to, near)) - middle);
        expect(away).toBeLessThan(0.15);
      }
    });
    expect(double(1)).toEqual(first);
    // Not the same sound twice, however much they are pushed together.
    for (const other of [second, lead]) {
      expect(likeness(first, other)).toBeLessThan(0.85);
    }
  });

  it('comes in a little late', () => {
    const own = double(3);
    const begins = (sound: Float32Array): number =>
      sound.findIndex((x, i) => i > 1.8 * RATE && Math.abs(x) > 0.02) / RATE;
    expect(begins(own) - begins(lead)).toBeGreaterThan(0.012);
    expect(begins(own) - begins(lead)).toBeLessThan(0.05);
  });

  /** 1 where two sounds are the same but for a shift of up to 50 ms. */
  function likeness(a: Float32Array, b: Float32Array): number {
    const from = 0.3 * RATE;
    const to = 1.5 * RATE;
    let best = 0;
    for (let shift = -0.05 * RATE; shift <= 0.05 * RATE; shift += 1) {
      let ab = 0;
      let aa = 0;
      let bb = 0;
      for (let i = from; i < to; i += 2) {
        const [x, y] = [a[i]!, b[i + shift]!];
        ab += x * y;
        aa += x * x;
        bb += y * y;
      }
      best = Math.max(best, ab / Math.sqrt(aa * bb));
    }
    return best;
  }
});

describe('backing voices', () => {
  const voice = singer(60, AH);
  addBurst(voice, RATE, 0.16, 0.04);
  addBurst(voice, RATE, 1.64, 0.1);

  it('leave the voice itself as it was, and make it stereo', () => {
    const settings = { strength: 1, speedMs: 20, formant: 2 };
    const pitch = detectPitch(voice, RATE);
    const [lead] = tuneVoice([voice], RATE, pitch, { ...UNTUNED, notes: C_MAJOR, ...settings });
    const [left, right] = withVoices([voice], [part({ steps: 2 })], settings);
    expect(right).toEqual(lead);
    expect(left).not.toEqual(lead);
    expect(left!.length).toBe(voice.length);
    // Untuned it is the recording itself.
    expect(withVoices([voice], [part({ steps: 2 })])[1]).toEqual(voice);
    // One that cannot be heard adds nothing.
    expect(withVoices([voice], [part({ steps: 2, gain: 0 })])).toEqual([voice, voice]);
  });

  it('keep the two sides of a stereo recording', () => {
    const other = voice.map((x, i) => 0.6 * x + 0.3 * (voice[i - 5] ?? 0));
    const out = withVoices([voice, other], [part({ steps: 2, pan: 0 })]);
    const added = out[0]!.map((x, i) => x - voice[i]!);
    const alsoAdded = out[1]!.map((x, i) => x - other[i]!);
    expect(levelDb(added, RATE)).toBeGreaterThan(-30);
    expect(worst(added, alsoAdded)).toBeLessThan(1e-6);
  });

  it('are as loud as the voice at full level, wherever they stand', () => {
    for (const steps of [0, 2, -7]) {
      for (const pan of [-1, 0, 0.5]) {
        const [left, right] = withVoices([voice], [part({ steps, pan })]);
        const power = [left!, right!]
          .map(
            (side) =>
              10 **
              (levelDb(
                side.map((x, i) => x - voice[i]!),
                RATE,
                0.3,
                1.5,
              ) /
                10),
          )
          .reduce((sum, x) => sum + x, 0);
        const own = 10 * Math.log10(power / 2);
        expect(Math.abs(own - levelDb(voice, RATE, 0.3, 1.5))).toBeLessThan(1);
      }
    }
  });

  it('add nothing to the pauses, and only a little to consonants', () => {
    const four = [0, 1, 2, 3].map((n) => part({ steps: 2 * n, pan: -1, seed: n, gain: 0.7 }));
    const own = alone(withVoices([voice], four));
    expect(levelDb(own, RATE, 1.95, 2.1)).toBeLessThan(-180);
    expect(levelDb(own, RATE, 3.4, 3.5)).toBeLessThan(-180);
    const one = alone(withVoices([voice], [part({ steps: 2 })]));
    const quieter =
      bandDb(voice, RATE, [5000, 11_000], 1.62, 1.8) - bandDb(one, RATE, [5000, 11_000], 1.62, 1.8);
    expect(quieter).toBeGreaterThan(6);
    expect(quieter).toBeLessThan(14);
  });

  it('come without a click', () => {
    for (const steps of [0, 2, -7]) {
      const own = alone(withVoices([voice], [part({ steps })]));
      // It is up to 40 ms late, so the kinks of the voice are looked for that long.
      const spread = new Float32Array(voice.length);
      for (const by of [0, 10, 20, 30, 40]) {
        voice.forEach((x, i) => {
          const at = i + Math.round((by / 1000) * RATE);
          if (at < spread.length && Math.abs(x) > Math.abs(spread[at]!)) spread[at] = x;
        });
      }
      expect(worstKink(spread, own, RATE)).toBeLessThan(2);
    }
  });

  it('do nothing where nobody sings', () => {
    const hiss = new Float32Array(RATE);
    addNoise(hiss, 0.05);
    expect(withVoices([hiss], [part({ steps: 2 })])).toEqual([hiss, hiss]);
    expect(withVoices([new Float32Array(0)], [part({})])[0]!.length).toBe(0);
  });
});

function worst(a: Float32Array, b: Float32Array): number {
  let most = 0;
  for (let i = 0; i < a.length; i += 1) most = Math.max(most, Math.abs(a[i]! - b[i]!));
  return most;
}
