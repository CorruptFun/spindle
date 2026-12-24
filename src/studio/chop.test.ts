import { describe, expect, it } from 'vitest';
import { findHits } from '@/analysis/hits';
import { createRng } from '@/synth/rng';
import { chop, evenCuts, freeGroup, hitCuts, partName, tidyCuts } from './chop';
import { cutPad, MAX_PAD_NAME, MAX_PAD_SEC } from './pads';
import { DEFAULT_PAD_LEVEL, PLAIN_PAD, type OwnPad } from './types';

const RATE = 44_100;
const HITS = [
  { sec: 0, gain: 0.8 },
  { sec: 0.25, gain: 0.08 },
  { sec: 0.5, gain: 0.4 },
  { sec: 0.75, gain: 0.8 },
];

/** A drum loop that begins a second into a recording. */
function drums(): Float32Array {
  const samples = new Float32Array(2 * RATE);
  const rng = createRng(5);
  for (const { sec, gain } of HITS) {
    for (let i = 0; i < 0.2 * RATE; i += 1) {
      samples[Math.round((1 + sec) * RATE) + i] = gain * rng.bipolar() * Math.exp(-i / 1500);
    }
  }
  return samples;
}

describe('cuts', () => {
  it('make equal parts', () => {
    expect(evenCuts(1, 3, 4)).toEqual([1, 1.5, 2, 2.5, 3]);
    expect(evenCuts(0, 1, 0)).toEqual([0, 1]);
  });

  it('are made where sounds begin, and at the end', () => {
    const samples = drums();
    const [startSec, endSec] = [0.9, 2];
    const part = samples.subarray(startSec * RATE, endSec * RATE);
    const cuts = hitCuts(startSec, endSec, findHits([part], RATE, 0.7));
    expect(cuts).toHaveLength(5);
    HITS.forEach(({ sec }, i) => expect(Math.abs(cuts[i]! - 1 - sec)).toBeLessThan(0.003));
    expect(cuts[4]).toBe(2);
    expect(hitCuts(0, 1, [])).toEqual([]);
  });

  it('are put in order, and none leaves a part too short to be one', () => {
    expect(tidyCuts([0.5, 0, 0.51, 1, 0.99])).toEqual([0, 0.5, 1]);
    expect(tidyCuts([-1, NaN, 0.2, 1])).toEqual([0.2, 1]);
    expect(tidyCuts([1])).toEqual([]);
    expect(tidyCuts([])).toEqual([]);
  });
});

describe('chop', () => {
  it('makes a pad of every part, in one group', () => {
    const pads = chop('take', [1, 1.25, 2], 'Break', 2);
    expect(pads).toEqual([
      { ...PLAIN_PAD, takeId: 'take', name: 'Break 1', startSec: 1, lengthSec: 0.25, group: 2 },
      { ...PLAIN_PAD, takeId: 'take', name: 'Break 2', startSec: 1.25, lengthSec: 0.75, group: 2 },
    ]);
    expect(chop('take', [], 'Break', 1)).toEqual([]);
    expect(chop('take', [0, 60], 'Long', 1)[0]!.lengthSec).toBe(MAX_PAD_SEC);
  });

  it('keeps the parts as loud against each other as they were', () => {
    const audio = { sampleRate: RATE, channels: [drums()] };
    const pads = chop('take', [1, 1.25, 1.5, 1.75, 2], 'Break', 1, audio);
    expect(Math.max(...pads.map((pad) => pad.level))).toBeCloseTo(DEFAULT_PAD_LEVEL);
    const energy = pads.map((pad) => {
      const samples = cutPad(pad, audio, RATE).audio.channels[0]!;
      return Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0));
    });
    const loud = energy[0]!;
    HITS.forEach(({ gain }, i) => {
      expect(Math.abs(20 * Math.log10(energy[i]! / loud / (gain / 0.8)))).toBeLessThan(1);
    });
  });

  it('names the parts with a number, however long the word', () => {
    expect(partName('Break', 0)).toBe('Break 1');
    expect(partName('Something long', 11)).toBe('Something 12');
    expect(partName('Something long', 11).length).toBeLessThanOrEqual(MAX_PAD_NAME);
    expect(partName('  ', 2)).toBe('Part 3');
  });

  it('takes a group that is not in use', () => {
    const inGroup = (group: number): OwnPad => chop('take', [0, 1], 'x', group)[0]!;
    expect(freeGroup(undefined)).toBe(1);
    expect(freeGroup([inGroup(1), null, inGroup(3)])).toBe(2);
    expect(freeGroup([1, 2, 3, 4, 1, 2, 4].map(inGroup))).toBe(3);
  });
});
