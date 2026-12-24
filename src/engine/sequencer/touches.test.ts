import { describe, expect, it } from 'vitest';
import { SequencerCore, stepDurationSec } from './core';
import { STEPS_PER_BAR } from './types';
import type { DrumPattern, StepMode } from './types';

const T0 = 10;
const BPM = 120;
const STEP = stepDurationSec(BPM);

/** One lane per text: a letter is a lit step, a full stop is not. */
function pattern(...texts: string[]): DrumPattern {
  const lanes = texts.map((text) => [...text].map((c) => (c === '.' ? 0 : c === 'x' ? 0.8 : 0.5)));
  return { bars: lanes[0]!.length > STEPS_PER_BAR ? 2 : 1, lanes };
}

function playing(loop: DrumPattern, modes: StepMode[] = ['hold'], swing = 0): SequencerCore {
  const core = new SequencerCore(loop, BPM, swing);
  core.setPadModes(modes);
  core.start(T0);
  return core;
}

/** What happens on the pads, in steps from the start: "0+0.8" is pad 0 going down, "0-" coming up. */
function collect(core: SequencerCore, untilStep: number): [string, number][] {
  const out: [string, number][] = [];
  const at = (time: number) => Math.round(((time - T0) / STEP) * 1000) / 1000;
  core.collect(
    T0 + untilStep * STEP - 1e-9,
    (pad, velocity, time) => out.push([`${pad}+${velocity}`, at(time)]),
    undefined,
    undefined,
    (pad, time) => out.push([`${pad}-`, at(time)]),
  );
  return out;
}

describe('a long touch in a loop', () => {
  it('is steps in a row: down at the first, up at the first that is not lit', () => {
    const core = playing(pattern('.xhx....x.......'));
    expect(collect(core, 16)).toEqual([
      ['0+0.8', 1],
      ['0-', 4],
      ['0+0.8', 8],
      ['0-', 9],
    ]);
  });

  it('leaves the other pads as they are', () => {
    const core = playing(pattern('xx..............', 'xx..............'), ['hold', 'once']);
    expect(collect(core, 16)).toEqual([
      ['0+0.8', 0],
      ['1+0.8', 0],
      ['1+0.8', 1],
      ['0-', 2],
    ]);
  });

  it('begins and ends where swing puts the steps', () => {
    const core = playing(pattern('.xx.x...........'), ['hold'], 0.4);
    expect(collect(core, 8)).toEqual([
      ['0+0.8', 1.2],
      ['0-', 3.2],
      ['0+0.8', 4],
      ['0-', 5.2],
    ]);
  });

  it('carries on over the end of the loop', () => {
    const core = playing(pattern('x.............xx'), ['loop']);
    expect(collect(core, 32)).toEqual([
      ['0+0.8', 0],
      ['0-', 1],
      ['0+0.8', 14],
      ['0-', 17],
      ['0+0.8', 30],
    ]);
  });

  it('lit all the way round never ends for a loop, and begins again each time for a held sound', () => {
    const all = 'x'.repeat(16);
    expect(collect(playing(pattern(all), ['loop']), 60)).toEqual([['0+0.8', 0]]);
    expect(collect(playing(pattern(all), ['hold']), 40)).toEqual([
      ['0+0.8', 0],
      ['0-', 16],
      ['0+0.8', 16],
      ['0-', 32],
      ['0+0.8', 32],
    ]);
  });

  it('is the same collected at once or in many small pieces', () => {
    const loop = pattern('x..xx.......xxxx', '...xxxxxxxxxxx..');
    const whole = collect(playing(loop, ['hold', 'loop']), 40);
    const core = playing(loop, ['hold', 'loop']);
    const pieces: [string, number][] = [];
    for (let step = 0.3; step < 40; step += 0.37) pieces.push(...collect(core, step));
    pieces.push(...collect(core, 40));
    expect(pieces).toEqual(whole);
  });

  it('ends where its last step does when the tempo changes in the middle of it', () => {
    const core = playing(pattern('xxxxxxxx........'));
    collect(core, 4 + 1e-6);
    const at = core.setTempo(BPM / 2);
    expect(at).toBeCloseTo(T0 + 4 * STEP, 3);
    // Four steps are left, each now twice as long.
    expect(collect(core, 16)).toEqual([['0-', 12]]);
  });

  it('follows an edit: it can be made longer, and cut short', () => {
    const core = playing(pattern('xxxx............'));
    collect(core, 2.5);
    core.setPattern(pattern('xxxxxx..........'), 'now');
    expect(collect(core, 5.5)).toEqual([]);
    core.setPattern(pattern('................'), 'now');
    expect(collect(core, 10)).toEqual([['0-', 6]]);
  });

  it('does not run on into another loop', () => {
    const core = playing(pattern('x'.repeat(16)), ['loop']);
    collect(core, 15.5);
    core.setPattern(pattern('xx..............'), 'next-bar');
    expect(collect(core, 20)).toEqual([
      ['0-', 16],
      ['0+0.8', 16],
      ['0-', 18],
    ]);
    const chained = new SequencerCore(pattern('................'), BPM);
    chained.setPadModes(['loop']);
    chained.setChain([pattern('x'.repeat(16)), pattern('................')]);
    chained.start(T0);
    expect(collect(chained, 40)).toEqual([
      ['0+0.8', 0],
      ['0-', 16],
      ['0+0.8', 32],
    ]);
  });

  it('is over when the loop is stopped, or the pad is one that is only hit', () => {
    const core = playing(pattern('xxxxxxxx........'));
    collect(core, 2.5);
    core.stop();
    core.start(T0);
    expect(collect(core, 1)).toEqual([['0+0.8', 0]]);
    core.setPadModes(['once']);
    expect(collect(core, 3)).toEqual([
      ['0-', 1],
      ['0+0.8', 1],
      ['0+0.8', 2],
    ]);
  });
});

describe('recording a long touch', () => {
  const EMPTY = '................';
  const lit = (core: SequencerCore, pad = 0) =>
    core.pattern.lanes[pad]!.map((v) => (v > 0 ? 'x' : '.')).join('');
  const down = (core: SequencerCore, step: number) =>
    core.recordHit(0, 0.9, T0 + step * STEP)?.step ?? null;
  const up = (core: SequencerCore, step: number) =>
    core.recordRelease(0, T0 + step * STEP)?.steps ?? null;

  it('lights the steps it was held over, to the nearest one', () => {
    const core = playing(pattern(EMPTY));
    collect(core, 4.5);
    expect(down(core, 3.9)).toBe(4);
    collect(core, 9);
    const touch = core.recordRelease(0, T0 + 8.2 * STEP)!;
    expect(touch.steps).toEqual([4, 5, 6, 7]);
    expect(touch.velocity).toBe(0.9);
    expect(touch.pattern).toBe(core.pattern);
    expect(lit(core)).toBe('....xxxx........');
    expect(up(core, 9)).toBeNull();
  });

  it('is at least one step, goes over the end of the loop, and round it once at most', () => {
    const short = playing(pattern(EMPTY));
    collect(short, 5);
    down(short, 4.1);
    expect(up(short, 4.3)).toEqual([4]);

    const over = playing(pattern(EMPTY));
    collect(over, 15);
    down(over, 14);
    collect(over, 19);
    expect(up(over, 18.1)).toEqual([14, 15, 0, 1]);
    expect(lit(over)).toBe('xx............xx');

    // Every edit is handed back to the core while it plays, also in the second round.
    const edited = playing(pattern(EMPTY));
    collect(edited, 30);
    down(edited, 29);
    edited.setPattern({ ...edited.pattern }, 'now');
    collect(edited, 35);
    expect(up(edited, 34)).toEqual([13, 14, 15, 0, 1]);

    const round = playing(pattern(EMPTY));
    collect(round, 3);
    down(round, 2);
    collect(round, 50);
    expect(up(round, 49)).toHaveLength(16);
    expect(lit(round)).toBe('x'.repeat(16));
  });

  it('is not played over by the loop while the finger is down', () => {
    const core = playing(pattern('..x...xxxx......'));
    expect(collect(core, 3.5)).toEqual([
      ['0+0.8', 2],
      ['0-', 3],
    ]);
    down(core, 4);
    // Neither its own step nor the ones that were there.
    expect(collect(core, 8.5)).toEqual([]);
    up(core, 7.9);
    // What is left of the old touch is played again.
    expect(collect(core, 12)).toEqual([
      ['0+0.8', 9],
      ['0-', 10],
    ]);
  });

  it('takes over from a touch the loop was playing', () => {
    const core = playing(pattern('xxxxxxxx........'));
    collect(core, 2.5);
    down(core, 2.4);
    expect(collect(core, 4)).toEqual([]);
    up(core, 4);
    expect(collect(core, 9)).toEqual([
      ['0+0.8', 4],
      ['0-', 8],
    ]);
  });

  it('does not sound a second time when it was over before its step came', () => {
    const core = playing(pattern(EMPTY));
    collect(core, 3.7);
    expect(down(core, 3.6)).toBe(4);
    expect(up(core, 3.8)).toEqual([4]);
    expect(collect(core, 16)).toEqual([]);
    expect(collect(core, 22)).toEqual([
      ['0+0.9', 20],
      ['0-', 21],
    ]);
  });

  it('ends with the loop it was played into', () => {
    const core = playing(pattern(EMPTY));
    collect(core, 12);
    down(core, 11);
    core.setPattern(pattern(EMPTY), 'next-bar');
    collect(core, 20);
    expect(up(core, 19)).toBeNull();
    expect(lit(core)).toBe(EMPTY);
    // The finger is off the pad for the loop too.
    core.setPattern(pattern('xxxxx...........'), 'now');
    expect(collect(core, 21.5)).toEqual([
      ['0+0.8', 20],
      ['0-', 21],
    ]);
  });

  it('is nothing on a pad that is only hit, or when stopped', () => {
    const core = playing(pattern(EMPTY), ['once']);
    collect(core, 5);
    down(core, 4);
    expect(up(core, 8)).toBeNull();
    expect(lit(core)).toBe('....x...........');
    core.setPadModes(['hold']);
    down(core, 4);
    core.stop();
    expect(up(core, 6)).toBeNull();
  });
});
