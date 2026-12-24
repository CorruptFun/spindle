import { describe, expect, it } from 'vitest';
import { createRng } from '@/synth/rng';
import { guessRoot } from './root';
import { addBurst, addNoise, EE, sing } from './test-voice';

const RATE = 48_000;
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const cents = (channels: Float32Array[], midi: number, sampleRate = RATE) => {
  const root = guessRoot(channels, sampleRate);
  return root === null ? NaN : Math.abs(root - midi) * 100;
};

/** A sound of these harmonics, each with its own strength and its own way of dying away. */
function struck(
  midi: number,
  seconds: number,
  harmonics: readonly number[],
  decaySec = 0.5,
  sampleRate = RATE,
): Float32Array {
  return Float32Array.from({ length: Math.round(seconds * sampleRate) }, (_, i) => {
    const t = i / sampleRate;
    return harmonics.reduce(
      (sum, level, h) =>
        sum +
        0.3 *
          level *
          Math.exp((-t * (h + 1)) / decaySec) *
          Math.sin(2 * Math.PI * hz(midi) * (h + 1) * t + h),
      0,
    );
  });
}

function noise(seconds: number, seed = 3): Float32Array {
  const rng = createRng(seed);
  return Float32Array.from({ length: seconds * RATE }, () => 0.3 * rng.bipolar());
}

describe('guessRoot', () => {
  it.each([24, 28.4, 40, 52.25, 60, 64.5, 76, 88, 96.8, 107])(
    'hears a plain tone at %d',
    (midi) => {
      expect(cents([struck(midi, 1, [1], 1)], midi)).toBeLessThan(3);
    },
  );

  it.each([33, 45.3, 57, 69, 81])('hears a plucked string at %d', (midi) => {
    expect(cents([struck(midi, 0.8, [1, 0.8, 0.6, 0.5, 0.3, 0.2])], midi)).toBeLessThan(5);
  });

  it('is not fooled by a loud overtone or a fundamental that is missing', () => {
    expect(cents([struck(48, 1, [0.3, 1, 0.4, 0.6])], 48)).toBeLessThan(5);
    expect(cents([struck(48, 1, [0, 0.7, 1, 0.8, 0.4])], 48)).toBeLessThan(5);
  });

  it.each([88.4, 95.7, 99.1])('is not an octave out for a high, bright sound at %d', (midi) => {
    expect(cents([struck(midi, 0.6, [0.4, 0.7, 0.8, 0.9, 0.5])], midi)).toBeLessThan(5);
  });

  it.each([45, 57.4, 69])('hears a voice at %d', (midi) => {
    const options = { sampleRate: RATE, seconds: 1.2, jitter: 0.005, shimmer: 0.03, breath: 0.1 };
    expect(cents([sing({ ...options, midi: () => midi })], midi)).toBeLessThan(10);
    expect(cents([sing({ ...options, midi: () => midi, mouth: EE })], midi)).toBeLessThan(10);
  });

  it('takes the note a voice wavers around', () => {
    const wavering = sing({
      sampleRate: RATE,
      seconds: 1.5,
      midi: (sec) => 62 + 0.6 * Math.sin(2 * Math.PI * 5.5 * sec),
    });
    expect(cents([wavering], 62)).toBeLessThan(15);
  });

  it('takes the note a sound settles on, not the way there', () => {
    let phase = 0;
    const drop = Float32Array.from({ length: RATE }, (_, i) => {
      const t = i / RATE;
      phase += (2 * Math.PI * hz(31 + 24 * Math.exp(-t / 0.02))) / RATE;
      return 0.8 * Math.exp(-t / 0.4) * Math.sin(phase);
    });
    expect(cents([drop], 31)).toBeLessThan(10);
  });

  it('hears it through hiss, a knock at the start and silence around it', () => {
    const tone = struck(55, 1, [1, 0.5, 0.3]);
    addNoise(tone, 0.02);
    addBurst(tone, RATE, 0, 0.03, 0.9);
    const padded = new Float32Array(RATE * 3);
    padded.set(tone, RATE);
    expect(cents([padded], 55)).toBeLessThan(5);
  });

  it('hears a very short sound', () => {
    expect(cents([struck(72, 0.06, [1, 0.4])], 72)).toBeLessThan(10);
  });

  it('listens to both sides, at any rate', () => {
    const quiet = new Float32Array(44_100);
    expect(cents([quiet, struck(64, 1, [1, 0.5], 0.5, 44_100)], 64, 44_100)).toBeLessThan(5);
    expect(cents([struck(64, 1, [1, 0.5], 0.5, 96_000)], 64, 96_000)).toBeLessThan(5);
    expect(cents([struck(50, 1, [1, 0.5], 0.5, 8_000)], 50, 8_000)).toBeLessThan(5);
  });

  it('says when there is no pitch', () => {
    expect(guessRoot([noise(1)], RATE)).toBeNull();
    const hat = noise(0.2).map((x, i, all) => (x - (all[i - 1] ?? 0)) * Math.exp(-i / 2000));
    expect(guessRoot([hat], RATE)).toBeNull();
    expect(guessRoot([new Float32Array(RATE)], RATE)).toBeNull();
    expect(guessRoot([new Float32Array(RATE).fill(0.4)], RATE)).toBeNull();
    expect(guessRoot([new Float32Array(3)], RATE)).toBeNull();
    expect(guessRoot([], RATE)).toBeNull();
    expect(guessRoot([new Float32Array(RATE).fill(NaN)], RATE)).toBeNull();
  });
});
