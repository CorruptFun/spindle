import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanVoice } from './clean';
import { detectPitch } from './pitch';
import { hzOf, levelDb, mean, pitchLine } from './test-measure';
import { addNoise, AH, sing, strengthAt } from './test-voice';
import { tuneVoice, UNTUNED } from './tune';
import { makeSteps, makeVoice, type Learned, type VoiceRecipe } from './voice-recipe';

const RATE = 24_000;
const AS_IT_IS: VoiceRecipe = { clean: 0, tune: UNTUNED, backing: null };
const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];
const ABOVE = { steps: 2, gain: 0.5, pan: -0.4, seed: 3 };

const voice = sing({
  sampleRate: RATE,
  seconds: 2.4,
  midi: (sec) => (sec > 0.7 && sec < 1.7 ? 60.3 + 0.2 * Math.sin(2 * Math.PI * 5 * sec) : null),
  mouth: AH,
  jitter: 0.004,
  breath: 0.05,
});
addNoise(voice, 0.004);

/** Runs a job to its end and writes down what it learned. */
function follow(recipe: VoiceRecipe, known: Learned = {}) {
  const steps = makeSteps([voice], RATE, recipe, known);
  const learned: Learned[] = [];
  for (;;) {
    const step = steps.next();
    if (step.done) return { made: step.value, learned };
    if (step.value) learned.push(step.value);
  }
}

describe('makeVoice', () => {
  it('leaves a recording as it is when nothing is asked for', () => {
    const { made, learned } = follow(AS_IT_IS);
    expect(made).toEqual([voice]);
    expect(made[0]).not.toBe(voice);
    expect(learned).toEqual([]);
  });

  it('does each thing alone as it is done by itself', () => {
    const pitch = detectPitch(voice, RATE);
    const tune = { ...UNTUNED, strength: 1, speedMs: 30, shift: 2 };
    expect(makeVoice([voice], RATE, { ...AS_IT_IS, tune })).toEqual(
      tuneVoice([voice], RATE, pitch, tune),
    );
    expect(makeVoice([voice], RATE, { ...AS_IT_IS, clean: 0.6 })).toEqual(
      cleanVoice([voice], RATE, 0.6),
    );
  });

  it('cleans first, then tunes, then adds the others', () => {
    const recipe: VoiceRecipe = {
      clean: 0.6,
      tune: { ...UNTUNED, strength: 1, speedMs: 20, notes: C_MAJOR },
      backing: { parts: [ABOVE], notes: C_MAJOR },
    };
    const { made, learned } = follow(recipe);
    expect(made.length).toBe(2);
    const [left, right] = made as [Float32Array, Float32Array];
    // Quieter in the pause, by as much as cleaning alone, for the others are silent there.
    const pause = levelDb(voice, RATE, 0.1, 0.4) - levelDb(left, RATE, 0.1, 0.4);
    expect(pause).toBeGreaterThan(12);
    expect(mean(pitchLine(right, RATE, 1, 1.4, 60))).toBeCloseTo(60, 1);
    // E, a third above the C, comes from the left more than from the right.
    const third = (side: Float32Array) => strengthAt(side, RATE, hzOf(64), 1, 1.4);
    expect(third(left)).toBeGreaterThan(1.5 * third(right));

    // Learned once, and the same with it as without.
    expect(learned.map((each) => Object.keys(each))).toEqual([['bare'], ['pitch']]);
    const known = Object.assign({}, ...learned) as Learned;
    const again = follow(recipe, known);
    expect(again.learned).toEqual([]);
    expect(again.made).toEqual(made);
  });

  it('hears nothing sung in a hum once it is cleaned away', () => {
    const hum = voice.map(
      (x, i) => x + 0.02 * Math.sin((2 * Math.PI * 100 * i) / RATE) * (1 + 0.2 * Math.sin(i / 900)),
    );
    const steps = makeSteps([hum], RATE, { ...AS_IT_IS, clean: 1, tune: { ...UNTUNED, shift: 3 } });
    let pitch: Learned['pitch'];
    for (let step = steps.next(); !step.done; step = steps.next()) pitch ??= step.value?.pitch;
    const frames = (from: number, to: number) =>
      pitch!.hz.subarray(Math.round(from / pitch!.hopSec), Math.round(to / pitch!.hopSec));
    expect(frames(0.1, 0.6).every((hz) => hz === 0)).toBe(true);
    expect(frames(0.8, 1.6).every((hz) => hz > 0)).toBe(true);
  });

  it('can be interrupted often', () => {
    const recipe = { clean: 0.6, tune: { ...UNTUNED, shift: 1, formant: 1 }, backing: null };
    const steps = makeSteps([voice], RATE, recipe);
    let longest = 0;
    let count = 0;
    for (;;) {
      const from = performance.now();
      if (steps.next().done) break;
      longest = Math.max(longest, performance.now() - from);
      count += 1;
    }
    expect(count).toBeGreaterThan(20);
    expect(longest).toBeLessThan(200);
  });

  it('takes a recording with nothing in it, or with gaps in it', () => {
    const recipe: VoiceRecipe = {
      clean: 0.6,
      tune: { ...UNTUNED, strength: 1 },
      backing: { parts: [ABOVE], notes: null },
    };
    expect(makeVoice([new Float32Array(0)], RATE, recipe).every((x) => x.length === 0)).toBe(true);
    const broken = voice.slice();
    broken[20_000] = NaN;
    for (const out of makeVoice([broken], RATE, recipe)) {
      expect(out.length).toBe(voice.length);
      expect(out.every(Number.isFinite)).toBe(true);
    }
  });
});

describe('a long recording', () => {
  const RATE = 48_000;
  const long = sing({
    sampleRate: RATE,
    seconds: 12,
    midi: (sec) => (sec % 4 < 3.2 ? 57.3 + 2 * Math.floor((sec % 12) / 4) : null),
    mouth: AH,
    breath: 0.03,
  });
  addNoise(long, 0.002);
  const recipe: VoiceRecipe = {
    clean: 0.7,
    tune: { ...UNTUNED, strength: 1, speedMs: 30 },
    backing: { parts: [ABOVE, { ...ABOVE, steps: 0, pan: 0.4, seed: 4 }], notes: C_MAJOR },
  };

  afterEach(() => vi.unstubAllGlobals());

  it('is made with few copies of it, in its own place when it may be', () => {
    const whole = makeVoice([long], RATE, recipe);
    let copies = 0;
    vi.stubGlobal(
      'Float32Array',
      class extends Float32Array {
        constructor(...given: ConstructorParameters<typeof Float32Array>) {
          super(...given);
          if (this.length >= long.length) copies += 1;
        }
      },
    );
    // By their samples: these are of the class above.
    const farthest = (made: readonly Float32Array[]) =>
      made.map((side, c) =>
        side.reduce((most, x, i) => Math.max(most, Math.abs(x - whole[c]![i]!)), 0),
      );
    const own = new Float32Array(long);
    copies = 0;
    const known: { -readonly [K in keyof Learned]: Learned[K] } = {};
    const steps = makeSteps([own], RATE, recipe, {}, true);
    let step = steps.next();
    for (; !step.done; step = steps.next()) Object.assign(known, step.value);
    // What is left without the noise, and the other side.
    expect(copies).toBe(2);
    expect(step.value[0]).toBe(own);
    expect(farthest(step.value)).toEqual([0, 0]);

    // Once it is known, there is nothing left to be made.
    const second = new Float32Array(long);
    copies = 0;
    const again = makeSteps([second], RATE, recipe, known, true);
    for (step = again.next(); !step.done; step = again.next());
    expect(copies).toBe(0);
    expect(farthest(step.value)).toEqual([0, 0]);
  });
});
