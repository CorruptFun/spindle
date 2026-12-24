import { describe, expect, it } from 'vitest';
import { createDriveState, driveBlock, driveIsIdle, setDrive, type DriveState } from './drive';

const RATE = 48000;

function run(
  state: DriveState,
  left: Float32Array,
  right: Float32Array = left,
  block = 128,
): { left: Float32Array; right: Float32Array } {
  const out = { left: new Float32Array(left.length), right: new Float32Array(left.length) };
  for (let at = 0; at < left.length; at += block) {
    const end = Math.min(at + block, left.length);
    driveBlock(
      state,
      left.subarray(at, end),
      right.subarray(at, end),
      out.left.subarray(at, end),
      out.right.subarray(at, end),
      end - at,
    );
  }
  return out;
}

const db = (gain: number) => 20 * Math.log10(gain);
const sine = (hz: number, dbFs: number, seconds: number, rate = RATE) =>
  Float32Array.from(
    { length: Math.round(seconds * rate) },
    (_, i) => 10 ** (dbFs / 20) * Math.sin((2 * Math.PI * hz * i) / rate),
  );
const noise = (peak: number, frames: number) => {
  let seed = 1;
  return Float32Array.from({ length: frames }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (peak * seed) / 0x80000000;
  });
};
function rms(samples: Float32Array, from = 0): number {
  let sum = 0;
  for (let i = from; i < samples.length; i += 1) sum += samples[i]! ** 2;
  return Math.sqrt(sum / (samples.length - from));
}
/** How strong one frequency is in the second half, through a window that hides nothing 90 dB down. */
function strength(samples: Float32Array, hz: number, rate = RATE): number {
  const from = samples.length >> 1;
  const length = samples.length - from;
  let [re, im, weight] = [0, 0, 0];
  for (let i = 0; i < length; i += 1) {
    const t = (2 * Math.PI * i) / length;
    const window =
      0.35875 - 0.48829 * Math.cos(t) + 0.14128 * Math.cos(2 * t) - 0.01168 * Math.cos(3 * t);
    const angle = (2 * Math.PI * hz * i) / rate;
    re += samples[from + i]! * window * Math.cos(angle);
    im += samples[from + i]! * window * Math.sin(angle);
    weight += window;
  }
  return (2 * Math.hypot(re, im)) / weight;
}

describe('driveBlock', () => {
  it('passes the very same samples at 0', () => {
    const input = noise(0.9, 9600);
    const state = createDriveState(RATE, 0);
    expect(driveIsIdle(state)).toBe(true);
    expect(run(state, input).left).toEqual(input);
  });

  it('adds overtones, even and odd, and more of them the further it is turned', () => {
    const tone = sine(200, -12, 0.5);
    const overtones = (amount: number) => {
      const out = run(createDriveState(RATE, amount), tone).left;
      const first = strength(out, 200);
      return [2, 3, 5].map((times) => db(strength(out, 200 * times) / first));
    };
    const [second, third] = overtones(0.3) as [number, number, number];
    // Warm: a couple of per cent.
    expect(second).toBeGreaterThan(-40);
    expect(third).toBeGreaterThan(-45);
    expect(Math.max(second, third)).toBeLessThan(-20);
    let before = -Infinity;
    for (const amount of [0.1, 0.3, 0.5, 0.7, 1]) {
      const [, now, fifth] = overtones(amount) as [number, number, number];
      expect(now).toBeGreaterThan(before);
      before = now;
      // Rasp.
      if (amount === 1) expect(fifth).toBeGreaterThan(-25);
    }
  });

  it('adds no notes that nobody played: what does not fit does not fold back', () => {
    for (const rate of [44100, 48000]) {
      for (const hz of [6000, 6137, 5210, 7900, 11300]) {
        for (const amount of [0.3, 1]) {
          const out = run(createDriveState(rate, amount), sine(hz, -1, 0.35, rate)).left;
          const tone = strength(out, hz, rate);
          for (let times = 2; times < 40; times += 1) {
            const above = (times * hz) % rate;
            const folded = Math.min(above, rate - above);
            if (times * hz < rate / 2 || folded < 20) continue;
            // Where a folded one lands on the tone or its own overtones, it is no note of its own.
            const beside = Math.abs(folded / hz - Math.round(folded / hz)) * hz;
            if (beside < 40 && folded < rate / 2 - 40) continue;
            expect(db(strength(out, folded, rate) / tone)).toBeLessThan(-60);
          }
        }
      }
    }
  });

  it('leaves the highs as they are', () => {
    const high = sine(12_000, -12, 0.3);
    const out = run(createDriveState(RATE, 1), high).left;
    expect(Math.abs(db(rms(out, 4800) / rms(high, 4800)))).toBeLessThan(0.1);
  });

  it('is about as loud after it as before, soft or loud, a little or a lot', () => {
    for (const dbFs of [-40, -24, -12, 0]) {
      for (const amount of [0.1, 0.3, 0.6, 1]) {
        for (const input of [
          sine(110, dbFs, 1),
          sine(700, dbFs, 1),
          noise(10 ** (dbFs / 20), RATE),
        ]) {
          const out = run(createDriveState(RATE, amount), input).left;
          expect(Math.abs(db(rms(out, 9600) / rms(input, 9600)))).toBeLessThan(1);
        }
      }
    }
  });

  it('does not lift the room for long after a loud phrase', () => {
    for (const amount of [0.5, 0.75, 1]) {
      const input = noise(10 ** (-55 / 20), 2 * RATE);
      sine(220, -3, 1).forEach((x, i) => {
        input[i]! += x;
      });
      const out = run(createDriveState(RATE, amount), input).left;
      const after = Math.round(1.3 * RATE);
      const lift = db(
        rms(out.subarray(after, after + 4800)) / rms(input.subarray(after, after + 4800)),
      );
      expect(lift).toBeLessThan(1);
    }
  });

  it('holds nothing back: a sound begins where it began', () => {
    const input = new Float32Array(2048);
    input.set(sine(1000, -6, 0.02), 301);
    const out = run(createDriveState(RATE, 0.5), input).left;
    expect(out.findIndex((v) => v !== 0)).toBe(input.findIndex((v) => v !== 0));
    // And the straight part of it is not turned in time either.
    let best = 0;
    let most = -Infinity;
    for (let shift = -5; shift <= 5; shift += 1) {
      let sum = 0;
      for (let i = 300; i < 1300; i += 1) sum += input[i]! * out[i + shift]!;
      if (sum > most) [best, most] = [shift, sum];
    }
    expect(best).toBe(0);
  });

  it('comes and goes without a step', () => {
    const state = createDriveState(RATE, 0);
    const tone = sine(150, -6, 0.5);
    const out: Float32Array[] = [run(state, tone).left];
    // Every piece of 0.5 s ends where the tone begins again.
    for (const amount of [1, 0.2, 0]) {
      setDrive(state, amount);
      out.push(run(state, tone).left);
    }
    // The steepest it ever is while nothing changes, against the steepest at the changes.
    const steepest = (samples: Float32Array, from: number, to: number) => {
      let most = 0;
      for (let i = from + 2; i < to; i += 1) {
        const bend = samples[i]! - 2 * samples[i - 1]! + samples[i - 2]!;
        most = Math.max(most, Math.abs(bend));
      }
      return most;
    };
    const usual = steepest(out[1]!, 12_000, 24_000);
    for (const piece of out.slice(1)) expect(steepest(piece, 0, 4800)).toBeLessThan(usual * 1.2);
    expect(driveIsIdle(state)).toBe(true);
    expect(run(state, tone).left).toEqual(tone);
  });

  it('treats both sides alike, and leaves a silent side silent', () => {
    const [a, b] = [sine(300, -6, 0.2), noise(0.2, 9600)];
    const one = run(createDriveState(RATE, 0.7), a, b);
    const other = run(createDriveState(RATE, 0.7), b, a);
    expect(other.left).toEqual(one.right);
    expect(other.right).toEqual(one.left);
    const half = run(createDriveState(RATE, 0.7), a, new Float32Array(9600));
    expect(half.right.every((v) => v === 0)).toBe(true);
  });

  it('sounds the same whatever the size of the blocks', () => {
    const input = noise(0.7, 9600);
    const whole = run(createDriveState(RATE, 0.7), input).left;
    expect(run(createDriveState(RATE, 0.7), input, input, 64).left).toEqual(whole);
    const odd = run(createDriveState(RATE, 0.7), input, input, 101).left;
    for (let i = 0; i < input.length; i += 1) {
      expect(Math.abs(odd[i]! - whole[i]!)).toBeLessThan(0.02);
    }
  });

  it('comes to exact rest in silence', () => {
    const state = createDriveState(RATE, 1);
    run(state, noise(0.9, 4800));
    run(state, new Float32Array(RATE));
    expect(run(state, new Float32Array(4800)).left.every((v) => v === 0)).toBe(true);
    expect([...state.left, ...state.right].every((v) => v === 0)).toBe(true);
  });

  it('is not poisoned by samples that are not numbers, or a knob that is none', () => {
    const state = createDriveState(RATE, 0.5);
    const input = sine(300, -6, 0.1);
    [input[100], input[200], input[300]] = [NaN, Infinity, -Infinity];
    const out = run(state, input).left;
    expect(out.every(Number.isFinite)).toBe(true);
    expect(rms(run(state, sine(300, -6, 0.1)).left)).toBeGreaterThan(0.3);
    setDrive(state, NaN);
    expect(run(state, noise(0.5, 48000)).left.every(Number.isFinite)).toBe(true);
    expect(driveIsIdle(state)).toBe(true);
    setDrive(state, 99);
    expect(state.amountTo).toBe(1);
  });
});
