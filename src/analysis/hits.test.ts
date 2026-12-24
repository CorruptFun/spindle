import { describe, expect, it } from 'vitest';
import { createRng } from '@/synth/rng';
import { findHits, isNextPeriod, listenForHits, withCloseHits } from './hits';

const RATE = 44_100;

const silence = (sec: number): Float32Array => new Float32Array(Math.round(sec * RATE));

/** Noise that dies away, as a snare or a hat does. */
function addHit(to: Float32Array, atSec: number, gain: number, decaySec = 0.05): void {
  const rng = createRng(Math.round(atSec * 1000) + 1);
  const from = Math.round(atSec * RATE);
  for (let i = 0; from + i < to.length && i < decaySec * 8 * RATE; i += 1) {
    to[from + i] = to[from + i]! + gain * rng.bipolar() * Math.exp(-i / (decaySec * RATE));
  }
}

function addTone(to: Float32Array, hz: (sec: number) => number, gain: number, fromSec = 0): void {
  let phase = 0;
  for (let i = Math.round(fromSec * RATE); i < to.length; i += 1) {
    phase += (2 * Math.PI * hz(i / RATE)) / RATE;
    to[i] = to[i]! + gain * Math.sin(phase);
  }
}

function expectHits(found: readonly number[], wanted: readonly number[], within = 0.003): void {
  expect(found.map((sec) => sec.toFixed(2))).toHaveLength(wanted.length);
  wanted.forEach((sec, i) => expect(Math.abs(found[i]! - sec)).toBeLessThan(within));
}

describe('findHits', () => {
  const places = [0.1, 0.35, 0.6, 0.725, 1.1, 1.5];

  it('finds where drums begin, to a few thousandths of a second', () => {
    const x = silence(2);
    for (const sec of places) addHit(x, sec, 0.5);
    expectHits(findHits([x], RATE), places);
  });

  it('counts a sound that is there from the very start', () => {
    const x = silence(1);
    addHit(x, 0, 0.5);
    addHit(x, 0.5, 0.5);
    const found = findHits([x], RATE);
    expectHits(found, [0, 0.5]);
    expect(found[0]).toBe(0);
  });

  it('finds drums over a loud steady bass, and notes that follow each other', () => {
    const drums = silence(2);
    addTone(drums, () => 55, 0.4);
    for (const sec of places) addHit(drums, sec, 0.3);
    expectHits(findHits([drums], RATE), [0, ...places], 0.005);

    const notes = silence(1.5);
    const steps = [220, 330, 262, 392, 294];
    addTone(notes, (sec) => steps[Math.min(4, Math.floor(sec / 0.3))]!, 0.4);
    const found = findHits([notes], RATE, 0.8);
    expectHits(found, [0, 0.3, 0.6, 0.9, 1.2], 0.03);
  });

  it('finds more the more sensitive it is asked to be', () => {
    const x = silence(2);
    for (const [i, sec] of [0.1, 0.4, 0.7, 1, 1.3, 1.6].entries()) {
      addHit(x, sec, i % 2 === 0 ? 0.8 : 0.008);
    }
    const hits = listenForHits([x], RATE);
    expectHits(hits(0.1), [0.1, 0.7, 1.3]);
    expectHits(hits(0.9), [0.1, 0.4, 0.7, 1, 1.3, 1.6], 0.005);
    expect(hits(0.6)).toEqual(findHits([x], RATE, 0.6));
  });

  it('hears nothing begin in a held note, a sung vibrato, or silence', () => {
    const held = silence(2);
    addTone(held, () => 220, 0.4);
    addTone(held, () => 440, 0.2);
    expect(findHits([held], RATE, 0.9)).toEqual([0]);

    const sung = silence(2);
    for (let h = 1; h <= 8; h += 1) {
      addTone(
        sung,
        (sec) => h * 220 * 2 ** ((0.5 * Math.sin(2 * Math.PI * 5.5 * sec)) / 12),
        0.3 / h,
      );
    }
    expect(findHits([sung], RATE, 0.5)).toEqual([0]);

    expect(findHits([silence(1)], RATE, 1)).toEqual([]);
    expect(findHits([new Float32Array(0)], RATE, 1)).toEqual([]);
    expect(findHits([], RATE)).toEqual([]);
  });

  it('hears either side', () => {
    const [left, right] = [silence(1), silence(1)];
    addHit(left, 0.2, 0.5);
    addHit(right, 0.6, 0.5);
    expectHits(findHits([left, right], RATE), [0.2, 0.6]);
  });

  it('does not take the end of the recording for a hit, nor two close ones for more than one', () => {
    const x = silence(1);
    addTone(x, () => 300, 0.5);
    addHit(x, 0.5, 0.5);
    addHit(x, 0.52, 0.5);
    addHit(x, 0.99, 0.5);
    expectHits(findHits([x], RATE), [0, 0.5], 0.022);
  });
});

describe('withCloseHits', () => {
  /** A bass drum: nearly all of it is low. */
  const kick = (x: Float32Array, atSec: number): void => {
    const from = Math.round(atSec * RATE);
    for (let i = 0; from + i < x.length; i += 1) {
      const turns = (50 * i) / RATE + 5 * (1 - Math.exp((-i / RATE) * 32));
      x[from + i]! += 0.8 * Math.sin(2 * Math.PI * turns) * Math.exp((-i / RATE) * 8);
    }
  };

  it('finds the small hit right behind a big one as well', () => {
    for (const gap of [0.025, 0.03, 0.04, 0.05]) {
      const x = silence(1);
      kick(x, 0.2);
      addHit(x, 0.2 + gap, 0.03, 0.01);
      const found = findHits([x], RATE, 0.7);
      expect(found).toHaveLength(1);
      expectHits(withCloseHits([x], RATE, found), [0.2, 0.2 + gap], 0.002);
    }
  });

  it('adds nothing to a drum by itself, a clap, or what was found already', () => {
    const x = silence(3);
    kick(x, 0.2);
    for (const hand of [0, 0.011, 0.023]) addHit(x, 1 + hand, 0.4, 0.008);
    addHit(x, 1.034, 0.3, 0.06);
    kick(x, 2);
    addHit(x, 2.06, 0.1, 0.01);
    const found = findHits([x], RATE, 0.7);
    expectHits(found, [0.2, 1, 2, 2.06]);
    expect(withCloseHits([x], RATE, found)).toEqual(found);
  });
});

describe('isNextPeriod', () => {
  const buzz = (hz: number): Float32Array => {
    let y = 0;
    return silence(1.5).map((_, i) => (y += 0.3 * (0.3 * (((hz * i) / RATE) % 1) - 0.15 - y)));
  };

  it('knows a period of a low note that goes on from something that begins', () => {
    for (const hz of [38, 41.2, 55, 73.4]) {
      const x = buzz(hz);
      const period = Math.ceil(0.7 * hz) / hz;
      expect(isNextPeriod([x], RATE, period)).toBe(true);
      // The note itself began, and so does a hat over it.
      expect(isNextPeriod([x], RATE, 0)).toBe(false);
      addHit(x, period, 0.1, 0.02);
      expect(isNextPeriod([x], RATE, period)).toBe(false);
    }
  });

  it('does not take a roll for one', () => {
    const x = silence(1);
    for (let sec = 0.1; sec < 0.9; sec += 0.032) addHit(x, sec, 0.3, 0.01);
    expect(isNextPeriod([x], RATE, 0.1 + 10 * 0.032)).toBe(false);
  });
});
