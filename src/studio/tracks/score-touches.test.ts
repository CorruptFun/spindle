import { describe, expect, it } from 'vitest';
import { SequencerCore } from '@/engine/sequencer/core';
import type { DrumHit } from '@/engine/tracks/types';
import { emptyLoop, loopFromPattern, mixLoop } from '../layers';
import { changePad } from '../pads';
import { emptyPattern, setStep } from '../pattern';
import { defaultProject } from '../project';
import { PLAIN_PAD, type OwnPad, type PadMode, type StudioProject } from '../types';
import { buildScore } from './score';
import type { DrumClip, DrumTrack } from './types';
import { newSong } from './document';

const sound = (mode: PadMode): OwnPad => ({
  ...PLAIN_PAD,
  takeId: 'take',
  name: 'Own',
  startSec: 0,
  lengthSec: 1,
  mode,
});

const [HOLD, LOOP, ONCE] = [8, 9, 10];
const SLOT = 2;

/** Pads 8 (hold), 9 (loop) and 10 (once) lit on these steps, at 120 with some swing: a step is 0.125 s. */
function beatWith(lit: Record<number, readonly number[]>, swing = 0): StudioProject {
  let pattern = emptyPattern(1);
  for (const [pad, steps] of Object.entries(lit)) {
    for (const step of steps) pattern = setStep(pattern, Number(pad), step, 0.8);
  }
  let beat: StudioProject = { ...defaultProject(), bpm: 120, swing };
  beat = changePad(beat, HOLD, sound('hold'));
  beat = changePad(beat, LOOP, sound('loop'));
  beat = changePad(beat, ONCE, sound('once'));
  const slots = beat.slots.map((slot, i) => (i === SLOT ? loopFromPattern(pattern) : slot));
  return { ...beat, slots: slots.map((slot, i) => (i === 3 ? emptyLoop(1) : slot)) };
}

/** Clips as [start, length, offset, slot], in beats. */
function hitsOf(beat: StudioProject, ...clips: [number, number, number?, number?][]): DrumHit[] {
  const track = newSong('Song').tracks.find((each): each is DrumTrack => each.kind === 'drums')!;
  const placed = clips.map(([start, length, offset = 0, slot = SLOT], i): DrumClip => ({
    id: `${i}`,
    start,
    length,
    offset,
    slot,
  }));
  return [...buildScore([{ ...track, clips: placed }], beat).hits];
}

const row = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const brief = (hits: readonly DrumHit[]) =>
  hits.map(({ pad, atSec, durationSec }) => [pad, atSec / 0.125, (durationSec ?? 0) / 0.125]);

describe('long touches in a song', () => {
  it('are steps in a row on a pad that is held or goes round, and hits on any other', () => {
    const beat = beatWith({ [HOLD]: [0, 1, 2, 6], [LOOP]: [4, 5], [ONCE]: [2, 3] });
    expect(brief(hitsOf(beat, [0, 4]))).toEqual([
      [HOLD, 0, 3],
      [ONCE, 2, 0],
      [ONCE, 3, 0],
      [LOOP, 4, 2],
      [HOLD, 6, 1],
    ]);
    expect(hitsOf(beat, [0, 4]).filter((hit) => 'durationSec' in hit)).toHaveLength(3);
  });

  it('go on from the end of the loop into its beginning, and end with the clip', () => {
    const beat = beatWith({ [HOLD]: [14, 15, 0, 1] });
    expect(brief(hitsOf(beat, [0, 7.75]))).toEqual([
      [HOLD, 0, 2],
      [HOLD, 14, 4],
      [HOLD, 30, 1],
    ]);
  });

  it('begin again with every round when a held pad is lit all the way, and a loop goes on', () => {
    const beat = beatWith({ [HOLD]: row(0, 16), [LOOP]: row(0, 16) });
    expect(brief(hitsOf(beat, [0, 12]))).toEqual([
      [HOLD, 0, 16],
      [LOOP, 0, 48],
      [HOLD, 16, 16],
      [HOLD, 32, 16],
    ]);
  });

  it('carry on over a split, and not into anything else', () => {
    const beat = beatWith({ [LOOP]: row(2, 14) });
    const whole = brief(hitsOf(beat, [0, 4]));
    expect(brief(hitsOf(beat, [0, 1.5], [1.5, 2.5, 1.5]))).toEqual(whole);
    // Moved apart, or the second half begins somewhere else in the loop.
    expect(brief(hitsOf(beat, [0, 1.5], [2, 2, 2]))).toEqual([
      [LOOP, 2, 4],
      [LOOP, 8, 6],
    ]);
    expect(brief(hitsOf(beat, [0, 1.5], [1.5, 1, 2]))).toEqual([
      [LOOP, 2, 4],
      [LOOP, 6, 4],
    ]);
    expect(brief(hitsOf(beat, [0, 1.5], [1.5, 4, 0, 3]))).toEqual([[LOOP, 2, 4]]);
  });

  it('are the same as when the loop plays by itself', () => {
    for (const swing of [0, 0.5]) {
      const beat = beatWith(
        { [HOLD]: [0, 3, 4, 5, 11, 15], [LOOP]: [1, 2, 3, 9], [ONCE]: [0, 7, 8] },
        swing,
      );
      const core = new SequencerCore(mixLoop(beat.slots[SLOT]!), beat.bpm, swing);
      core.setPadModes(beat.pads!.map((pad) => pad?.mode ?? 'once'));
      core.start(0);
      const live: { pad: number; at: number; up?: number }[] = [];
      core.collect(
        5.99,
        (pad, _velocity, at) => live.push({ pad, at }),
        undefined,
        undefined,
        (pad, at) => (live.filter((each) => each.pad === pad).at(-1)!.up = at),
      );
      const song = hitsOf(beat, [0, 12]);
      expect(song).toHaveLength(live.length);
      const order = (a: number[], b: number[]) => a[0]! - b[0]! || a[1]! - b[1]!;
      const ends = live.map(({ pad, at, up }) => [pad, at, up ?? (pad === ONCE ? 0 : 6)]);
      const wanted = song.map(({ pad, atSec, durationSec }) => [
        pad,
        atSec,
        durationSec === undefined ? 0 : atSec + durationSec,
      ]);
      ends.sort(order).forEach((each, i) => {
        each.forEach((value, k) => expect(value).toBeCloseTo(wanted.sort(order)[i]![k]!, 9));
      });
    }
  });
});
