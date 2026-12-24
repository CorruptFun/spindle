import { describe, expect, it, vi } from 'vitest';
import { Limiter, limiterDelayFrames } from './limiter';
import { measure } from './loudness';
import { db, differing, join, madeSong, noise, rms, sine, toneIn, wavePeak } from './test-signals';

// Whole songs are worked on here, which takes a slow machine a while.
vi.setConfig({ testTimeout: 30_000 });

const RATE = 48000;

/** Through the limiter in blocks, its delay taken off again. */
function run(
  left: Float32Array,
  right: Float32Array = left,
  { gainDb = 0, ceilingDb = -1, block = 128, rate = RATE } = {},
): { out: [Float32Array, Float32Array]; limiter: Limiter } {
  const limiter = new Limiter(rate, ceilingDb);
  const delay = limiterDelayFrames(rate);
  const gain = 10 ** (gainDb / 20);
  const make = (samples: Float32Array) => {
    const longer = new Float32Array(samples.length + delay);
    for (let i = 0; i < samples.length; i += 1) longer[i] = samples[i]! * gain;
    return longer;
  };
  const out = [make(left), make(right)] as [Float32Array, Float32Array];
  for (let at = 0; at < out[0].length; at += block) {
    const [l, r] = out.map((side) => side.subarray(at, at + block)) as [Float32Array, Float32Array];
    limiter.run(l, r, l.length);
  }
  return { out: [out[0].slice(delay), out[1].slice(delay)], limiter };
}

describe('the limiter', () => {
  it('passes the very same samples, only later, while nothing is too loud', () => {
    const input = noise(0.4, 9600);
    expect(differing(run(input).out[0], input)).toBe(0);
    const { limiter } = run(input);
    expect(limiter.most).toBe(0);
  });

  it('holds back by the same time at any rate', () => {
    for (const rate of [44100, 48000, 96000]) {
      expect(limiterDelayFrames(rate) / rate).toBeCloseTo(0.004, 4);
    }
  });

  it('holds cymbals under it too, by a much finer measure than its own', () => {
    // Where nearly all there is lies far up, the samples say least about the wave.
    const hiss = noise(1, RATE / 2, 3);
    const cymbal = hiss.map((v, i) => 0.6 * v + 0.2 * ((hiss[i - 1] ?? 0) + (hiss[i + 1] ?? 0)));
    for (const gainDb of [6, 12]) {
      const [out] = run(cymbal, cymbal, { gainDb }).out;
      expect(db(wavePeak(out))).toBeLessThan(-0.9);
      expect(db(wavePeak(out))).toBeGreaterThan(-1.2);
    }
  });

  it.each([44100, 48000])(
    'lets no peak over the ceiling, between the samples included, at %s Hz',
    (rate) => {
      const [left, right] = madeSong(6, rate);
      const signals = [
        [left, right],
        [noise(0.9, rate), noise(0.4, rate, 5)],
        // A sudden start, and tones whose samples miss the tops of their waves.
        [
          join(new Float32Array(500), sine(rate / 4, 0, 0.5, rate, 45)),
          new Float32Array(500 + rate / 2),
        ],
        [sine(rate / 6, 0, 0.5, rate, 60), sine(997, 0, 0.5, rate)],
        [sine(60, 0, 1, rate), sine(13000, 0, 1, rate)],
      ] as const;
      for (const [one, two] of signals) {
        for (const gainDb of [3, 12, 24]) {
          for (const ceilingDb of [-1, -0.1, -6]) {
            const { out } = run(one, two, { gainDb, ceilingDb, rate });
            expect(measure(out, rate).truePeakDb).toBeLessThan(ceilingDb + 0.05);
          }
        }
      }
    },
  );

  it('uses the room there is: a steady loud tone ends at the ceiling', () => {
    const { out } = run(sine(1000, 0, 1), undefined, { gainDb: 12 });
    expect(db(rms(out[0], 24000) * Math.SQRT2)).toBeGreaterThan(-1.3);
  });

  it('turns both sides down alike', () => {
    const loud = sine(500, 0, 0.5);
    const quiet = sine(730, -30, 0.5);
    const { out } = run(loud, quiet, { gainDb: 6 });
    for (let i = 3000; i < loud.length; i += 97) {
      if (Math.abs(quiet[i]!) < 1e-2 || Math.abs(loud[i]!) < 1e-2) continue;
      expect(out[1][i]! / quiet[i]!).toBeCloseTo(out[0][i]! / loud[i]!, 3);
    }
  });

  it('turns down before the peak and never in one step', () => {
    // A level that is steady except for one loud moment shows the gain itself.
    const input = new Float32Array(RATE).fill(0.1);
    for (let i = 24000; i < 24010; i += 1) input[i] = 1.5;
    const { out } = run(input);
    let biggest = 0;
    for (let i = 1; i < RATE; i += 1) {
      const step = Math.abs(db(out[0][i]! / input[i]! / (out[0][i - 1]! / input[i - 1]!)));
      biggest = Math.max(biggest, step);
    }
    expect(biggest).toBeLessThan(0.2);
    // Not touched long before, and back again soon after a single peak.
    expect(out[0][23700]).toBe(input[23700]);
    expect(db(out[0][24010 + 0.25 * RATE]! / 0.1)).toBeGreaterThan(-0.5);
  });

  it('keeps low notes clean', () => {
    for (const hz of [50, 100, 200]) {
      const { out } = run(sine(hz, 0, 2), undefined, { gainDb: 5 });
      const main = toneIn(out[0], hz, RATE, 48000);
      const third = toneIn(out[0], hz * 3, RATE, 48000);
      expect(db(third / main)).toBeLessThan(-34);
    }
  });

  it('comes to exact rest, and then costs nothing in sound', () => {
    const input = join(sine(100, 6, 0.5), new Float32Array(5 * RATE), noise(0.3, 9600));
    const { out } = run(input);
    expect(differing(out[0].slice(-9600), input.slice(-9600))).toBe(0);
  });

  it('says how much it is taking off', () => {
    const { limiter } = run(sine(1000, 0, 1), undefined, { gainDb: 5 });
    expect(limiter.most).toBeGreaterThan(5.5);
    expect(limiter.most).toBeLessThan(6.5);
  });

  it('sounds the same whatever the size of the blocks', () => {
    const input = noise(0.9, 9600);
    const whole = run(input, undefined, { gainDb: 10 }).out[0];
    const small = run(input, undefined, { gainDb: 10, block: 64 }).out[0];
    expect(differing(small, whole)).toBe(0);
    const odd = run(input, undefined, { gainDb: 10, block: 101 }).out[0];
    for (let i = 0; i < whole.length; i += 1) expect(odd[i]).toBeCloseTo(whole[i]!, 5);
  });

  it('lets its ceiling be moved while it works, without a click', () => {
    const limiter = new Limiter(RATE, -1);
    const input = sine(100, 6, 1);
    const out = input.slice();
    for (let at = 0; at < out.length; at += 128) {
      if (at === 128 * 100) limiter.setCeiling(-6);
      const part = out.subarray(at, at + 128);
      limiter.run(part, part, part.length);
    }
    let biggest = 0;
    for (let i = 5000; i < out.length; i += 1) {
      biggest = Math.max(biggest, Math.abs(out[i]! - out[i - 1]!));
    }
    // A 100 Hz tone at full scale moves by 0.013 a sample.
    expect(biggest).toBeLessThan(0.02);
    expect(Math.max(...out.slice(-4800))).toBeLessThan(10 ** (-6 / 20) + 1e-4);
  });

  it('is not poisoned by samples that are not numbers', () => {
    const input = sine(1000, 0, 0.5);
    input[1000] = NaN;
    input[2000] = Infinity;
    const { out } = run(input, undefined, { gainDb: 6 });
    expect(out[0].every(Number.isFinite)).toBe(true);
    expect(db(rms(out[0], 12000) * Math.SQRT2)).toBeGreaterThan(-1.3);
  });
});
