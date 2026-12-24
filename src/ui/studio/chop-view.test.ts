import { describe, expect, it } from 'vitest';
import { PAD_COUNT } from '@/engine/sampler/types';
import { LEAST_PART_SEC } from '@/studio/chop';
import { PLAIN_PAD } from '@/studio/types';
import {
  addCut,
  choicesOfHits,
  loudAfter,
  MAX_PARTS,
  moveCut,
  namesOnPads,
  nearestCut,
  partAt,
  removeCut,
  rowFor,
  withFewerParts,
} from './chop-view';

const own = { ...PLAIN_PAD, takeId: 'a', name: 'Pot', startSec: 0, lengthSec: 1 };
/** Pads with a sound on these. */
const taken = (...pads: number[]) =>
  Array.from({ length: PAD_COUNT }, (_, pad) => (pads.includes(pad) ? own : null));

describe('the parts at the hits', () => {
  const beginnings: Record<number, number[]> = { 0: [0.1], 1: [0.1, 0.4], 2: [0.1, 0.4, 0.7] };

  it('are offered once for each number of them, from the fewest', () => {
    const hits = (sensitivity: number) => beginnings[Math.floor(sensitivity * 2.99)]!;
    const choices = choicesOfHits(hits, 2, 3);
    expect(choices.map((cuts) => cuts.length - 1)).toEqual([1, 2, 3]);
    expect(choices[1]).toEqual([2.1, 2.4, 3]);
  });

  it('are no more than there is a use for, and one where nothing begins', () => {
    const many = (sensitivity: number) =>
      Array.from({ length: Math.round(sensitivity * 60) }, (_, i) => i / 10);
    const most = choicesOfHits(many, 0, 6);
    expect(Math.max(...most.map((cuts) => cuts.length - 1))).toBeLessThanOrEqual(MAX_PARTS);
    expect(choicesOfHits(() => [], 1, 2)).toEqual([[1, 2]]);
  });
});

describe('fewer parts than there are hits', () => {
  it('leave the quietest hits in the part before them, one after another', () => {
    const loud: Record<number, number> = { 0: 0.2, 1: 0.1, 2: 0.9, 3: 0.5 };
    const choices = withFewerParts([[0, 1, 2, 3, 4]], (sec) => loud[sec]!);
    expect(choices).toEqual([
      [0, 2, 4],
      [0, 2, 3, 4],
      [0, 1, 2, 3, 4],
    ]);
  });

  it('keep the parts as even as they can where the hits are as loud as each other', () => {
    const eight = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const choices = withFewerParts([eight], (sec) => 0.8 + (sec % 3) * 0.01);
    expect(choices.map((cuts) => cuts.length - 1)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(choices[2]).toEqual([0, 2, 4, 6, 8]);
    expect(choices[0]).toEqual([0, 4, 8]);
  });

  it('come before the choices there are', () => {
    const choices = withFewerParts(
      [
        [0, 1, 2, 3],
        [0, 1, 1.5, 2, 3],
      ],
      () => 1,
    );
    expect(choices.map((cuts) => cuts.length - 1)).toEqual([2, 3, 4]);
    expect(withFewerParts([[0, 1]], () => 1)).toEqual([[0, 1]]);
  });

  it('go by how loud it is just after a cut', () => {
    const samples = new Float32Array(1000);
    samples[510] = -0.7;
    samples[900] = 1;
    expect(loudAfter([samples], 1000, 0.5)).toBeCloseTo(0.7);
    expect(loudAfter([samples], 1000, 0.2)).toBe(0);
  });
});

describe('a cut', () => {
  const cuts = [0, 1, 2, 3];

  it('is moved between the two beside it, and no further than a part needs', () => {
    expect(moveCut(cuts, 1, 1.5, 0, 3)).toEqual([0, 1.5, 2, 3]);
    expect(moveCut(cuts, 1, 9, 0, 3)[1]).toBeCloseTo(2 - LEAST_PART_SEC);
    expect(moveCut(cuts, 1, -9, 0, 3)[1]).toBeCloseTo(LEAST_PART_SEC);
    expect(moveCut(cuts, 0, -9, 0, 3)[0]).toBe(0);
    expect(moveCut(cuts, 3, 9, 0, 3)[3]).toBe(3);
  });

  it('is put in the middle of a part that is long enough, and taken away again', () => {
    expect(addCut(cuts, 1)).toEqual([0, 1, 1.5, 2, 3]);
    expect(addCut([0, LEAST_PART_SEC * 1.5], 0)).toEqual([0, LEAST_PART_SEC * 1.5]);
    expect(removeCut(cuts, 1)).toEqual([0, 2, 3]);
    // The first or the last one goes with its part. One part always stays.
    expect(removeCut(cuts, 0)).toEqual([1, 2, 3]);
    expect(removeCut([0, 3], 0)).toEqual([0, 3]);
  });

  it('is found by a finger near it, and a part by one inside it', () => {
    expect(nearestCut(cuts, 1.4)).toBe(1);
    expect(nearestCut(cuts, 1.6)).toBe(2);
    expect(partAt(cuts, 1.6)).toBe(1);
    expect(partAt(cuts, -1)).toBeNull();
    expect(partAt(cuts, 3.2)).toBeNull();
  });
});

describe('where the parts go', () => {
  it('is free pads of one bank if there are any, from the bank shown on', () => {
    expect(rowFor(undefined, 0, 8)).toBe(8);
    expect(rowFor(taken(8), 1, 4)).toBe(9);
    // Eight in a row would be there from the second pad on, but across two banks.
    expect(rowFor(taken(8), 1, 8)).toBe(16);
    expect(rowFor(taken(16), 2, 8)).toBe(24);
  });

  it('is a whole bank and the next for more than eight', () => {
    expect(rowFor(taken(8), 1, 16)).toBe(16);
    expect(rowFor(taken(), 3, 16)).toBe(8);
  });

  it('takes the place of as few sounds as it can, and not of the one that is cut up', () => {
    const bank3 = Array.from({ length: 8 }, (_, i) => 16 + i);
    // The loop and one more in bank 2, all of bank 3, nothing in bank 4.
    expect(rowFor(taken(8, 12, ...bank3), 1, 16, 8)).toBe(16);
    // Two banks that are not full: the one with less in it.
    expect(rowFor(taken(8, 9, 14, 20, 28, 29), 1, 8)).toBe(16);
    // The loop is the only one in bank 2, but stays: one other goes, though it takes two banks.
    expect(rowFor(taken(12, 16, 20, 28, 29, 30), 1, 8, 12)).toBe(17);
    // Nowhere else to go.
    expect(rowFor(taken(16), 1, 24, 16)).toBe(8);
  });

  it('is the bank shown when nothing is free, and never past the last pad', () => {
    const all = taken(...Array.from({ length: PAD_COUNT }, (_, pad) => pad));
    expect(rowFor(all, 2, 8)).toBe(16);
    expect(rowFor(all, 0, 8)).toBe(8);
    expect(rowFor(all, 3, 16)).toBe(16);
  });

  it('says whose sounds would be replaced', () => {
    expect(namesOnPads(taken(9, 10), 8, 4)).toEqual(['Pot', 'Pot']);
    expect(namesOnPads(undefined, 8, 4)).toEqual([]);
  });
});
