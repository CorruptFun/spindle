import { describe, expect, it } from 'vitest';
import { MAX_PAD_SEC, MIN_PAD_SEC } from '@/studio/pads';
import { fitView, moveGrip, showStretch, sizeOf, zoomView, type Stretch } from './pad-trim';

const stretch = (startSec: number, lengthSec: number): Stretch => ({ startSec, lengthSec });

describe('the stretch a pad plays', () => {
  it('is pulled in and out at either end, the other staying where it is', () => {
    expect(moveGrip(stretch(1, 2), 'start', 0.5, 8)).toEqual(stretch(1.5, 1.5));
    expect(moveGrip(stretch(1, 2), 'end', 0.5, 8)).toEqual(stretch(1, 2.5));
    expect(moveGrip(stretch(1, 2), 'whole', -0.5, 8)).toEqual(stretch(0.5, 2));
  });

  it('stays inside the recording', () => {
    expect(moveGrip(stretch(1, 2), 'start', -5, 8)).toEqual(stretch(0, 3));
    expect(moveGrip(stretch(1, 2), 'end', 50, 8)).toEqual(stretch(1, 7));
    expect(moveGrip(stretch(1, 2), 'whole', 50, 8)).toEqual(stretch(6, 2));
    expect(moveGrip(stretch(1, 2), 'whole', -50, 8)).toEqual(stretch(0, 2));
  });

  it('is never turned inside out, and never longer than a pad can play', () => {
    const shut = moveGrip(stretch(1, 2), 'start', 5, 8);
    expect(shut.lengthSec).toBeCloseTo(MIN_PAD_SEC, 9);
    expect(shut.startSec + shut.lengthSec).toBeCloseTo(3, 9);
    expect(moveGrip(stretch(1, 2), 'end', -5, 8)).toEqual(stretch(1, MIN_PAD_SEC));
    expect(moveGrip(stretch(20, 5), 'end', 30, 90)).toEqual(stretch(20, MAX_PAD_SEC));
    expect(moveGrip(stretch(20, 5), 'start', -15, 90)).toEqual(
      stretch(25 - MAX_PAD_SEC, MAX_PAD_SEC),
    );
  });
});

describe('the part of the recording on screen', () => {
  it('is all of a short one', () => {
    expect(fitView(stretch(0.4, 1), 1.4)).toEqual({ fromSec: 0, toSec: 1.4 });
  });

  it('is the neighbourhood of a short sound in a long one', () => {
    const view = fitView(stretch(60, 0.4), 180);
    expect(view.fromSec).toBeLessThan(60);
    expect(view.toSec).toBeGreaterThan(60.4);
    expect(sizeOf(view)).toBeLessThan(2);
    expect(sizeOf(fitView(stretch(0, 0.4), 180))).toBeCloseTo(sizeOf(view), 6);
  });

  it('zooms around the sound, from all of the recording to little more than the sound', () => {
    let view = fitView(stretch(60, 0.4), 180);
    for (let i = 0; i < 12; i += 1) view = zoomView(view, stretch(60, 0.4), 180, -1);
    expect(view).toEqual({ fromSec: 0, toSec: 180 });
    for (let i = 0; i < 20; i += 1) view = zoomView(view, stretch(60, 0.4), 180, 1);
    expect(sizeOf(view)).toBeCloseTo(0.5, 6);
    expect(view.fromSec).toBeLessThan(60);
    expect(view.toSec).toBeGreaterThan(60.4);
  });

  it('follows the sound when it is moved out of sight, and else stays put', () => {
    const view = { fromSec: 10, toSec: 12 };
    expect(showStretch(view, stretch(10.5, 1), 60)).toBe(view);
    const moved = showStretch(view, stretch(14, 1), 60);
    expect(sizeOf(moved)).toBeCloseTo(2, 9);
    expect(moved.fromSec).toBeLessThanOrEqual(14);
    expect(moved.toSec).toBeGreaterThanOrEqual(15);
    // Pulled out longer than what is shown: shown whole.
    const wide = showStretch(view, stretch(10, 8), 60);
    expect(wide.fromSec).toBeLessThanOrEqual(10);
    expect(wide.toSec).toBeGreaterThanOrEqual(18);
  });
});
