import { describe, expect, it } from 'vitest';
import { layoutKeys, octaveRange } from '@/piano/layout';
import { stepBeats } from '@/piano/timeline';
import { parseTune } from '@/piano/tune';
import type { Lesson } from '@/piano/types';
import { beatsInView, glideTowards, rollBlocks } from './roll';

const places = layoutKeys(octaveRange(60, 1));

function lessonOf(tune: string): Lesson {
  return {
    id: 'test',
    name: 'Test',
    stage: 'songs',
    glyph: 'star',
    bpm: 100,
    steps: parseTune(tune),
    positions: [],
    forPlay: false,
  };
}

function blocksAt(tune: string, position: number, beatsVisible = 4) {
  const lesson = lessonOf(tune);
  return rollBlocks(lesson.steps, stepBeats(lesson), places, position, beatsVisible);
}

describe('rollBlocks', () => {
  it('stands the waiting note on the keys, with the next ones above it', () => {
    const blocks = blocksAt('C4 D4 E4:2', 0);
    expect(blocks.map((block) => block.midi)).toEqual([60, 62, 64]);
    expect(blocks[0]!.foot).toBe(0);
    expect(blocks[1]!.foot).toBeCloseTo(0.25, 9);
    expect(blocks[2]!.foot).toBeCloseTo(0.5, 9);
    // A longer note is a taller block.
    expect(blocks[2]!.head - blocks[2]!.foot).toBeGreaterThan(blocks[1]!.head - blocks[1]!.foot);
  });

  it('puts each block over its own key', () => {
    const [block] = blocksAt('E4', 0);
    const key = places.find((place) => place.midi === 64)!;
    expect(block!.left).toBe(key.left);
    expect(block!.width).toBe(key.width);
  });

  it('leaves a gap between a note and the same note again', () => {
    const [first, second] = blocksAt('C4 C4', 0);
    expect(first!.head).toBeLessThan(second!.foot);
  });

  it('drops notes that have gone into the keys, and cuts off one that is part way in', () => {
    const blocks = blocksAt('C4 D4:2 E4', 1.5);
    expect(blocks.map((block) => block.midi)).toEqual([62, 64]);
    expect(blocks[0]!.foot).toBe(0);
    expect(blocks[0]!.head).toBeGreaterThan(0);
  });

  it('leaves out notes still above the top of the lane, and cuts off one coming in', () => {
    const blocks = blocksAt('C4 D4 E4 F4 G4:4', 0, 4.5);
    expect(blocks.map((block) => block.midi)).toEqual([60, 62, 64, 65, 67]);
    expect(blocks[4]!.head).toBe(1);
    expect(blocksAt('C4 D4 E4 F4 G4', 0, 3).map((block) => block.midi)).toEqual([60, 62, 64]);
  });

  it('shows every key of a chord, and nothing for a rest or a key off the keyboard', () => {
    expect(blocksAt('C4+E4+G4', 0).map((block) => block.midi)).toEqual([60, 64, 67]);
    expect(blocksAt('_ C4', 0).map((block) => block.midi)).toEqual([60]);
    expect(blocksAt('C3 C4', 0).map((block) => block.midi)).toEqual([60]);
  });

  it('shows nothing in a lane with no height', () => {
    expect(blocksAt('C4', 0, 0)).toEqual([]);
  });
});

describe('beatsInView', () => {
  it('shows more of the tune in a taller lane, within limits', () => {
    expect(beatsInView(184)).toBe(4);
    expect(beatsInView(40)).toBe(2.5);
    expect(beatsInView(4000)).toBe(8);
  });
});

describe('glideTowards', () => {
  it('moves towards the target without passing it, and lands on it', () => {
    let shown = 0;
    for (let frame = 0; frame < 120; frame += 1) {
      const next = glideTowards(shown, 4, 1 / 60);
      expect(next).toBeGreaterThanOrEqual(shown);
      expect(next).toBeLessThanOrEqual(4);
      shown = next;
    }
    expect(shown).toBe(4);
  });

  it('stays where it is when it has arrived', () => {
    expect(glideTowards(3, 3, 1 / 60)).toBe(3);
  });
});
