import { describe, expect, it } from 'vitest';
import { DrumTouches } from './DrumTouches';
import type { Run } from './transport';
import type { DrumHit } from './types';

/** Song time 0 is at 10 on the audio clock. */
const run = (more: Partial<Run> = {}): Run => ({
  startsAt: 10,
  from: 0,
  audibleFrom: 0,
  endsAt: Infinity,
  ...more,
});
const touch = (pad: number, atSec: number, durationSec?: number): DrumHit => ({
  pad,
  velocity: 1,
  atSec,
  ...(durationSec !== undefined && { durationSec }),
});

/** Pads that write down what happens to them, on the audio clock. */
function start(hits: DrumHit[]) {
  const log: string[] = [];
  const at = (time: number) => Math.round(time * 1000) / 1000;
  const touches = new DrumTouches({
    trigger: (pad, _velocity, when, _duration, into = 0) =>
      log.push(`${pad} at ${at(when!)}${into > 0 ? ` from ${at(into)}` : ''}`),
    release: (pad, when) => log.push(`${pad} up ${at(when!)}`),
  });
  touches.setHits(hits, [], 0);
  const fill = (each: Run, from: number, to: number) => {
    const end = Math.min(to, each.from + each.endsAt - each.startsAt);
    touches.fill(each, from, end, each.startsAt + from - each.from);
    return log.splice(0);
  };
  const edit = (next: DrumHit[], runs: Run[], now: number) => {
    touches.setHits(next, runs, now);
    return log.splice(0);
  };
  return { fill, edit };
}

describe('long touches in a song', () => {
  it('go down with the hits, in order of time, and come up when they are over', () => {
    const { fill } = start([touch(8, 0, 2), touch(0, 1), touch(9, 1.5, 1)]);
    const one = run();
    expect(fill(one, 0, 1.2)).toEqual(['8 at 10', '0 at 11']);
    expect(fill(one, 1.2, 2.1)).toEqual(['9 at 11.5', '8 up 12']);
    expect(fill(one, 2.1, 9)).toEqual(['9 up 12.5']);
    expect(fill(one, 9, 20)).toEqual([]);
  });

  it('are the same all laid down at once, for a file', () => {
    const { fill } = start([touch(8, 0, 2), touch(8, 4, 2)]);
    expect(fill(run(), 0, Infinity)).toEqual(['8 at 10', '8 at 14', '8 up 12', '8 up 16']);
  });

  it('come in part way where the song is played from the middle of one', () => {
    const { fill } = start([touch(8, 0, 4), touch(0, 0), touch(9, 0, 1)]);
    const from = run({ from: 3, audibleFrom: 3 });
    expect(fill(from, 3, 3.1)).toEqual(['8 at 10 from 3']);
    expect(fill(from, 3.1, 5)).toEqual(['8 up 11']);
    // Not during a count-in.
    const counted = run({ from: 1, audibleFrom: 3 });
    expect(fill(counted, 1, 2)).toEqual([]);
    expect(fill(counted, 2, 3.5)).toEqual(['8 at 12 from 3']);
  });

  it('end where the cycle jumps away, and come in where it jumps to', () => {
    const { fill } = start([touch(8, 0, 10)]);
    const first = run();
    expect(fill(first, 0, 3)).toEqual(['8 at 10']);
    first.endsAt = 14;
    expect(fill(first, 3, 4.1)).toEqual(['8 up 14']);
    expect(fill(first, 4, 4.2)).toEqual([]);
    const second = run({ startsAt: 14, from: 2, audibleFrom: 2 });
    expect(fill(second, 2, 2.1)).toEqual(['8 at 14 from 2']);
  });

  it('follow an edit while they sound', () => {
    const one = run();
    const longer = start([touch(8, 0, 2)]);
    longer.fill(one, 0, 1.1);
    expect(longer.edit([touch(8, 0, 3)], [one], 11)).toEqual([]);
    expect(longer.fill(one, 1.1, 2.5)).toEqual([]);
    expect(longer.fill(one, 2.5, 3.5)).toEqual(['8 up 13']);

    const gone = start([touch(8, 0, 2)]);
    gone.fill(one, 0, 1.1);
    expect(gone.edit([], [one], 11)).toEqual(['8 up 11']);

    // Lit from an earlier step on: it is the same touch still.
    const earlier = start([touch(8, 0.5, 2)]);
    earlier.fill(one, 0, 1.1);
    expect(earlier.edit([touch(8, 0, 2)], [one], 11)).toEqual([]);
    expect(earlier.fill(one, 1.1, 3)).toEqual(['8 up 12']);

    // Laid down a moment ahead, and taken out again before it is heard.
    const ahead = start([touch(8, 1.05, 2)]);
    ahead.fill(one, 0, 1.1);
    expect(ahead.edit([], [one], 11)).toEqual(['8 up 11.06']);
  });

  it('come back when they are made longer after having been let go of', () => {
    const one = run();
    const app = start([touch(8, 0, 2)]);
    app.fill(one, 0, 2.1);
    expect(app.edit([touch(8, 0, 4)], [one], 12)).toEqual([]);
    expect(app.fill(one, 2, 2.2)).toEqual(['8 at 12 from 2']);
    expect(app.fill(one, 2.2, 5)).toEqual(['8 up 14']);
  });

  it('put there around the place that is being heard come in', () => {
    const one = run();
    const app = start([]);
    app.fill(one, 0, 1.1);
    app.edit([touch(8, 0, 4)], [one], 11);
    expect(app.fill(one, 1, 1.2)).toEqual(['8 at 11 from 1']);
  });
});
