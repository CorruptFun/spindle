import { describe, expect, it } from 'vitest';
import { clickWave, MAX_ROUND_TRIP_SEC, measureRoundTrip } from './timing';

const TIMES = [0.2, 0.91, 1.67, 2.51, 3.26];
const LENGTH_SEC = 4.2;

/** Repeatable noise, evenly spread between -1 and 1. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 31 - 1;
  };
}

interface Room {
  sampleRate?: number;
  /** Seconds from each click to its sound arriving, one for all or one each. */
  delay: number | readonly number[];
  level?: number;
  /** Loudness (RMS) of the hiss. */
  hiss?: number;
  /** Loudness of the rumble and mains hum that real rooms are full of. */
  rumble?: number;
  /** [seconds after the direct sound, loudness against it] */
  echoes?: readonly (readonly [number, number])[];
  seed?: number;
}

function hear(room: Room): Float32Array {
  const { sampleRate = 48000, delay, level = 0.2, hiss = 0, rumble = 0, echoes = [] } = room;
  const next = random(room.seed ?? 1);
  const out = new Float32Array(Math.round(LENGTH_SEC * sampleRate));
  let low = 0;
  for (let i = 0; i < out.length; i++) {
    low += 0.01 * (next() - low);
    const hum = Math.sin((2 * Math.PI * 100 * i) / sampleRate);
    out[i] = hiss * Math.sqrt(3) * next() + rumble * (hum + 10 * low);
  }
  const wave = clickWave(sampleRate);
  TIMES.forEach((time, click) => {
    const late = typeof delay === 'number' ? delay : (delay[click] ?? 0);
    for (const [after, loudness] of [[0, 1] as const, ...echoes]) {
      const at = Math.round((time + late + after) * sampleRate);
      wave.forEach((value, i) => {
        if (at + i < out.length) out[at + i] = (out[at + i] ?? 0) + level * loudness * value;
      });
    }
  });
  return out;
}

function expectDelay(room: Room & { delay: number }): void {
  const rate = room.sampleRate ?? 48000;
  const found = measureRoundTrip(hear(room), rate, TIMES);
  expect(found).not.toBeNull();
  expect(Math.abs((found ?? 0) - room.delay)).toBeLessThan(0.001);
}

describe('measureRoundTrip', () => {
  it('finds clicks at any delay a device may have', () => {
    for (const delay of [0, 0.0123, 0.08, 0.25, MAX_ROUND_TRIP_SEC - 0.001]) expectDelay({ delay });
  });

  it('works at other sample rates', () => {
    for (const sampleRate of [16000, 44100, 96000]) {
      expectDelay({ sampleRate, delay: 0.093, hiss: 0.02 });
    }
  });

  it('finds quiet clicks under hiss, rumble and hum', () => {
    for (let seed = 1; seed <= 10; seed++) {
      expectDelay({ delay: 0.137, level: 0.01, hiss: 0.008, rumble: 0.03, seed });
    }
  });

  it('takes the direct sound, not an echo, even a louder one', () => {
    const echoes = [
      [0.004, 1.3],
      [0.011, 0.7],
      [0.031, 0.5],
    ] as const;
    for (let seed = 1; seed <= 10; seed++) {
      expectDelay({ delay: 0.061, hiss: 0.01, level: 0.1, echoes, seed });
    }
  });

  it('works when the microphone turns the wave upside down', () => {
    expectDelay({ delay: 0.05, level: -0.1, hiss: 0.01 });
  });

  it('puts up with one click being drowned out', () => {
    const samples = hear({ delay: 0.1, level: 0.05, hiss: 0.005 });
    const next = random(9);
    for (let i = 0; i < 0.6 * 48000; i++) samples[Math.round(0.91 * 48000) + i] = 0.8 * next();
    expect(measureRoundTrip(samples, 48000, TIMES)).toBeCloseTo(0.1, 3);
  });

  it('says nothing when there are no clicks', () => {
    expect(measureRoundTrip(new Float32Array(200000), 48000, TIMES)).toBeNull();
    expect(measureRoundTrip(new Float32Array(0), 48000, TIMES)).toBeNull();
    for (let seed = 1; seed <= 15; seed++) {
      const samples = hear({ delay: 0, level: 0, hiss: 0.05, rumble: 0.05, seed });
      expect(measureRoundTrip(samples, 48000, TIMES)).toBeNull();
    }
  });

  it('says nothing when other sounds are heard instead', () => {
    // A beep twice a second, as Chrome's pretend microphone makes, and a loud steady note.
    const beeps = new Float32Array(LENGTH_SEC * 48000);
    for (let i = 0; i < beeps.length; i++) {
      if (i % 24000 < 2400) beeps[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000);
    }
    expect(measureRoundTrip(beeps, 48000, TIMES)).toBeNull();
    const note = beeps.map((_, i) => 0.5 * Math.sin((2 * Math.PI * 3000 * i) / 48000));
    expect(measureRoundTrip(note, 48000, TIMES)).toBeNull();
  });

  it('says nothing when the clicks disagree', () => {
    const delay = [0.05, 0.09, 0.13, 0.17, 0.21];
    expect(measureRoundTrip(hear({ delay, hiss: 0.005 }), 48000, TIMES)).toBeNull();
  });

  it('says nothing when the clicks come later than it looks, or were cut off', () => {
    expect(measureRoundTrip(hear({ delay: 0.63, hiss: 0.005 }), 48000, TIMES)).toBeNull();
    const cut = hear({ delay: 0.1, hiss: 0.005 }).subarray(0, 48000);
    expect(measureRoundTrip(cut, 48000, TIMES)).toBeNull();
  });

  it('will not go by a single click', () => {
    expect(measureRoundTrip(hear({ delay: 0.1 }), 48000, TIMES.slice(0, 1))).toBeNull();
  });
});
