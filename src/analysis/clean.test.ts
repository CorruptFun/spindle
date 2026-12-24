import { describe, expect, it } from 'vitest';
import { cleanVoice } from './clean';
import { bandDb, levelDb } from './test-measure';
import { addBurst, addNoise, AH, EE, melody, OO, sing, type Mouth } from './test-voice';

const RATE = 24_000;
const LEVEL = 0.1;
const quieter = (db: number): number => LEVEL * 10 ** (db / 20);

interface Singer {
  readonly notes: readonly number[];
  readonly mouth: Mouth;
}
const LOW: Singer = { notes: [45, 47, 50, 48], mouth: AH };
const HIGH: Singer = { notes: [67, 69, 72, 71], mouth: EE };
const CHILD: Singer = { notes: [76, 79, 77, 74], mouth: OO };

/** Three phrases with a second of nothing around them, and a consonant ahead of each. */
const PHRASES = [
  [1, 2.2],
  [3.2, 4.2],
  [5.2, 6.6],
] as const;
const SECONDS = 7.6;
const PAUSES = [
  [0.1, 0.8],
  [2.45, 2.95],
  [4.45, 4.95],
  [6.85, 7.5],
] as const;

function phrases({ notes, mouth }: Singer): Float32Array {
  const line = melody(
    PHRASES.flatMap(([from, to], n) => {
      const before = n === 0 ? 0 : PHRASES[n - 1]![1];
      const each = (to - from) / 2;
      return [
        [null, from - before],
        [notes[n]!, each],
        [notes[n + 1]!, each],
      ] as const;
    }),
  );
  const voice = sing({
    sampleRate: RATE,
    seconds: SECONDS,
    midi: (sec) => {
      const note = line(sec);
      return note === null ? null : note + 0.3 * Math.sin(2 * Math.PI * 5.5 * sec);
    },
    mouth,
    // Words that swell and die away.
    level: (sec) => {
      const [from, to] = PHRASES.find(([, end]) => sec < end + 0.2) ?? [0, 0];
      return LEVEL * Math.min(1, Math.max(0, (sec - from) / 0.03), Math.max(0, (to - sec) / 0.15));
    },
    jitter: 0.005,
    shimmer: 0.05,
    breath: 0.05,
  });
  for (const [from] of PHRASES) addBurst(voice, RATE, from - 0.05, 0.04, 0.1);
  return voice;
}

/** Mains hum: 50 Hz and what comes with it. */
function addHum(samples: Float32Array, rms: number): void {
  const parts = [50, 100, 150, 250, 350];
  const each = rms * Math.sqrt(2 / parts.length);
  for (let i = 0; i < samples.length; i += 1) {
    for (const hz of parts) {
      samples[i] = samples[i]! + each * Math.sin((2 * Math.PI * hz * i) / RATE + hz);
    }
  }
}

const change = (
  before: Float32Array,
  after: Float32Array,
  [from, to]: readonly [number, number],
): number => levelDb(after, RATE, from, to) - levelDb(before, RATE, from, to);

describe('cleanVoice', () => {
  const singers: [string, Singer][] = [
    ['a low voice', LOW],
    ['a high voice', HIGH],
    ['a child', CHILD],
  ];
  it.each(singers)('takes a steady noise away from %s and leaves the voice', (_, singer) => {
    const voice = phrases(singer);
    const noisy = voice.slice();
    addNoise(noisy, quieter(-30), 5);
    const [out] = cleanVoice([noisy], RATE, 0.6);
    for (const pause of PAUSES) expect(change(noisy, out!, pause)).toBeLessThan(-12);
    for (const [from, to] of PHRASES) {
      expect(Math.abs(change(voice, out!, [from + 0.05, to - 0.1]))).toBeLessThan(0.3);
      // Where the voice is, in every part of its sound.
      for (const band of [
        [80, 500],
        [500, 1500],
        [1500, 4000],
      ] as const) {
        const was = bandDb(voice, RATE, band, from + 0.05, to - 0.15);
        const is = bandDb(out!, RATE, band, from + 0.05, to - 0.15);
        if (was > bandDb(noisy, RATE, band, ...PAUSES[0]) + 10) {
          expect(Math.abs(is - was)).toBeLessThan(1);
        }
      }
    }
  });

  it('keeps the beginnings and the ends of words', () => {
    const voice = phrases(HIGH);
    const noisy = voice.slice();
    addNoise(noisy, quieter(-30), 5);
    const [out] = cleanVoice([noisy], RATE, 1);
    for (const [from, to] of PHRASES) {
      // The consonant, the first moment of the vowel, and the last that is well above the noise.
      expect(Math.abs(change(voice, out!, [from - 0.05, from - 0.02]))).toBeLessThan(1.5);
      expect(Math.abs(change(voice, out!, [from, from + 0.03]))).toBeLessThan(1);
      expect(Math.abs(change(voice, out!, [to - 0.08, to - 0.04]))).toBeLessThan(1);
    }
  });

  it('takes hum and hiss together, and comes closer to the voice alone', () => {
    const voice = phrases(LOW);
    const noisy = voice.slice();
    addNoise(noisy, quieter(-32), 5);
    addHum(noisy, quieter(-28));
    const [out] = cleanVoice([noisy], RATE, 0.6);
    for (const pause of PAUSES) expect(change(noisy, out!, pause)).toBeLessThan(-12);
    const errorDb = (samples: Float32Array) =>
      levelDb(
        samples.map((x, i) => x - voice[i]!),
        RATE,
      );
    expect(errorDb(out!)).toBeLessThan(errorDb(noisy) - 5);
  });

  it('follows a noise that comes up while the song goes on', () => {
    const voice = phrases(HIGH);
    const noisy = voice.slice();
    addNoise(noisy, quieter(-42), 5);
    // A fan is switched on in the second phrase.
    const fan = Float32Array.from(voice, (_, i) => (i > 3.5 * RATE ? 1 : 0));
    addNoise(noisy, quieter(-30), 6, fan);
    const [out] = cleanVoice([noisy], RATE, 0.6);
    for (const pause of PAUSES) expect(change(noisy, out!, pause)).toBeLessThan(-10);
    const [from, to] = PHRASES[2];
    expect(Math.abs(change(voice, out!, [from + 0.05, to - 0.1]))).toBeLessThan(0.5);
  });

  it('goes further with more of it, and does nothing without', () => {
    const noisy = phrases(HIGH);
    addNoise(noisy, quieter(-30), 5);
    const drops = [0, 0.3, 0.6, 1].map((amount) =>
      change(noisy, cleanVoice([noisy], RATE, amount)[0]!, PAUSES[0]),
    );
    expect(drops[0]).toBe(0);
    expect(drops[1]).toBeLessThan(-5);
    expect(drops[2]).toBeLessThan(drops[1]! - 5);
    expect(drops[3]).toBeLessThan(drops[2]! - 5);
  });

  it('does not gurgle: what is left of the noise is as even as the noise was', () => {
    const noisy = phrases(HIGH);
    addNoise(noisy, quieter(-30), 5);
    const [out] = cleanVoice([noisy], RATE, 0.6);
    // Musical noise is a few loud spots in a quiet background: a high fourth moment.
    const peaks = (samples: Float32Array): number => {
      const powers: number[] = [];
      for (const [from, to] of PAUSES) {
        for (let hz = 300; hz < 8000; hz += 150) {
          for (let at = from; at < to - 0.05; at += 0.03) {
            powers.push(10 ** (bandAt(samples, hz, at) / 10));
          }
        }
      }
      const usual = powers.reduce((sum, x) => sum + x, 0) / powers.length;
      return powers.reduce((sum, x) => sum + (x / usual) ** 2, 0) / powers.length;
    };
    const bandAt = (samples: Float32Array, hz: number, at: number) =>
      bandDb(samples, RATE, [hz, hz + 24], at, at + 1024 / RATE + 0.001);
    expect(peaks(out!) / peaks(noisy)).toBeLessThan(1.15);
  });

  it('keeps a voice that never stops for breath', () => {
    const held = sing({ sampleRate: RATE, seconds: 4, midi: () => 60, breath: 0.05 });
    const noisy = held.slice();
    addNoise(noisy, quieter(-30), 5);
    const [out] = cleanVoice([noisy], RATE, 1);
    expect(Math.abs(change(held, out!, [0.2, 3.8]))).toBeLessThan(0.3);
    // Nothing to take away: nothing is taken.
    const [same] = cleanVoice([held], RATE, 1);
    expect(Math.abs(change(held, same!, [0.2, 3.8]))).toBeLessThan(0.3);
  });

  it.each([
    ['a voice', 60, 0.4],
    ['a deep one', 45, 0.45],
    ['one that nearly goes away', 64, 0.48],
  ])('keeps a note that swells and never stops: %s', (_, note, swell) => {
    const held = sing({ sampleRate: RATE, seconds: 8, midi: () => note, breath: 0.01 }).map(
      (x, i) => x * (0.5 + swell * Math.sin((2 * i) / RATE)),
    );
    const noisy = held.slice();
    addNoise(noisy, quieter(-42), 5);
    const [out] = cleanVoice([noisy], RATE, 1);
    // Its loud moments and its soft ones.
    expect(Math.abs(change(held, out!, [0.5, 1.1]))).toBeLessThan(0.3);
    expect(Math.abs(change(held, out!, [2, 2.7]))).toBeLessThan(0.5);
    expect(Math.abs(change(held, out!, [5.1, 5.9]))).toBeLessThan(0.5);
  });

  it('treats both sides of a stereo take alike', () => {
    const left = phrases(HIGH);
    addNoise(left, quieter(-30), 5);
    const right = left.map((x) => -0.5 * x);
    const [a, b] = cleanVoice([left, right], RATE, 0.6);
    let off = 0;
    a!.forEach((x, i) => (off = Math.max(off, Math.abs(b![i]! + 0.5 * x))));
    expect(off).toBeLessThan(1e-6);
    expect(change(left, a!, PAUSES[0])).toBeLessThan(-12);
  });

  it('survives odd input, and gives back as much as it was given', () => {
    expect(cleanVoice([], RATE, 1)).toEqual([]);
    expect(cleanVoice([new Float32Array(0)], RATE, 1)).toEqual([new Float32Array(0)]);
    expect(cleanVoice([new Float32Array(5).fill(0.1)], RATE, 1)[0]).toHaveLength(5);
    expect(cleanVoice([new Float32Array(RATE)], RATE, 1)[0]).toEqual(new Float32Array(RATE));
    const broken = phrases(LOW);
    addNoise(broken, quieter(-30), 5);
    broken[10_000] = NaN;
    broken.fill(0, 0, RATE / 2);
    const before = broken.slice();
    const [out] = cleanVoice([broken], RATE, 0.6);
    expect(out!.every((x) => Number.isFinite(x))).toBe(true);
    expect(broken).toEqual(before);
    // The noise is still found where the sound has been cut out of the take.
    expect(change(broken, out!, PAUSES[1])).toBeLessThan(-12);
  });
});
