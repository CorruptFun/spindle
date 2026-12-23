import { describe, expect, it } from 'vitest';
import type { AudioClip, DrumClip } from '@/studio/tracks/types';
import {
  barsPerLabel,
  clampZoom,
  editForDrag,
  formatPosition,
  MAX_ZOOM,
  MIN_ZOOM,
  nudgeBeats,
  rowAt,
  scrollForZoom,
  snapBeats,
  snapTo,
  spokenLength,
  spokenPosition,
  timelineBeats,
  windowFor,
  type EditSettings,
} from './geometry';

const drum: DrumClip = { id: 'd', start: 4, length: 8, offset: 0, slot: 1 };
// At 120 BPM a beat is half a second, so this one lasts 8 beats.
const audio: AudioClip = {
  id: 'a',
  start: 3.3,
  takeId: 't',
  offsetSec: 1,
  lengthSec: 4,
  fadeInSec: 0.5,
  fadeOutSec: 1,
};
const at = (change: Partial<EditSettings> = {}): EditSettings => ({
  bpm: 120,
  snap: 'beat',
  free: false,
  ...change,
});

describe('snapping', () => {
  it('lands on the chosen grid', () => {
    expect(snapTo(5.4, snapBeats('beat', false))).toBe(5);
    expect(snapTo(5.4, snapBeats('bar', false))).toBe(4);
    expect(snapTo(5.4, snapBeats('step', false))).toBe(5.5);
    expect(snapTo(5.4, snapBeats('off', false))).toBe(5.4);
  });

  it('is skipped while Alt is held, but drums stay on their sixteenths', () => {
    expect(snapBeats('bar', false, true)).toBe(0);
    expect(snapBeats('bar', true, true)).toBe(0.25);
    expect(snapBeats('off', true)).toBe(0.25);
  });

  it('gives the arrow keys a step even when snapping is off', () => {
    expect(nudgeBeats('bar', false, 120)).toBe(4);
    expect(nudgeBeats('off', true, 120)).toBe(0.25);
    expect(nudgeBeats('off', false, 120)).toBeCloseTo(0.02);
  });
});

describe('dragging a clip', () => {
  it('moves its start onto the grid, never before bar 1', () => {
    expect(editForDrag(audio, 'body', 1, 'v', at())).toEqual({
      type: 'move',
      start: 4,
      trackId: 'v',
    });
    expect(editForDrag(drum, 'body', -9, 'x', at())).toMatchObject({ start: 0 });
    expect(editForDrag(drum, 'body', 0.6, 'x', at({ free: true }))).toMatchObject({ start: 4.5 });
  });

  it('trims either edge to the grid', () => {
    expect(editForDrag(drum, 'start', 1.2, 'x', at())).toEqual({ type: 'trim-start', start: 5 });
    expect(editForDrag(drum, 'end', 3, 'x', at({ snap: 'bar' }))).toEqual({
      type: 'trim-end',
      end: 16,
    });
  });

  it('never snaps an edge onto or past the other one', () => {
    expect(editForDrag(drum, 'end', -30, 'x', at({ snap: 'bar' }))).toMatchObject({ end: 8 });
    expect(editForDrag(drum, 'start', 30, 'x', at())).toMatchObject({ start: 11 });
    // A short recording inside one bar has no bar line to stop at.
    const short = { ...audio, start: 5, lengthSec: 0.5 };
    expect(editForDrag(short, 'start', 3, 'v', at({ snap: 'bar' }))).toMatchObject({ start: 4 });
    const end = editForDrag(short, 'end', -3, 'v', at({ snap: 'bar' }));
    expect(end).toMatchObject({ end: 8 });
  });

  it('fades in seconds, and the two fades never cross', () => {
    expect(editForDrag(audio, 'fade-in', 2, 'v', at())).toEqual({ type: 'fade', fadeInSec: 1.5 });
    expect(editForDrag(audio, 'fade-in', 90, 'v', at())).toEqual({ type: 'fade', fadeInSec: 3 });
    expect(editForDrag(audio, 'fade-out', -1, 'v', at())).toEqual({
      type: 'fade',
      fadeOutSec: 1.5,
    });
    expect(editForDrag(audio, 'fade-out', 90, 'v', at())).toEqual({ type: 'fade', fadeOutSec: 0 });
  });
});

describe('zooming', () => {
  it('keeps the beat under the pointer where it is', () => {
    const left = scrollForZoom(400, 100, 20, 40);
    expect((left + 100) / 40).toBeCloseTo((400 + 100) / 20);
  });

  it('stops at bar 1 and at both ends of the range', () => {
    expect(scrollForZoom(0, 300, 40, 20)).toBe(0);
    expect(clampZoom(0.1)).toBe(MIN_ZOOM);
    expect(clampZoom(9999)).toBe(MAX_ZOOM);
  });
});

describe('what is drawn', () => {
  it('covers the view with some to spare, and holds still while scrolling a little', () => {
    const view = windowFor(1000, 700);
    expect(view.from).toBeLessThanOrEqual(1000);
    expect(view.to).toBeGreaterThanOrEqual(1700);
    expect(windowFor(1100, 700).from).toBe(view.from);
    expect(windowFor(0, 700).from).toBe(0);
  });

  it('leaves room after the song but stops at the longest song', () => {
    expect(timelineBeats(0, 120, 10)).toBe(128);
    expect(timelineBeats(130, 120, 10)).toBe((33 + 16) * 4);
    expect(timelineBeats(1795, 120, 10)).toBe(1800);
    expect(timelineBeats(0, 120, 500.2)).toBe(501);
  });

  it('numbers fewer bars as they get closer together', () => {
    expect(barsPerLabel(24)).toBe(1);
    expect(barsPerLabel(6)).toBe(2);
    expect(barsPerLabel(2)).toBe(8);
  });

  it('finds the row under a height', () => {
    expect(rowAt(-5, 3)).toBe(0);
    expect(rowAt(150, 3)).toBe(1);
    expect(rowAt(9000, 3)).toBe(2);
  });
});

describe('places in words', () => {
  it('counts bars and beats from 1, and the count-in as bar 0', () => {
    expect(formatPosition(0)).toBe('1.1');
    expect(formatPosition(17.9)).toBe('5.2');
    expect(formatPosition(15.9999999)).toBe('5.1');
    expect(formatPosition(-4)).toBe('0.1');
    expect(spokenPosition(16)).toBe('bar 5 beat 1');
  });

  it('says lengths in bars when they are whole', () => {
    expect(spokenLength(8)).toBe('2 bars');
    expect(spokenLength(4)).toBe('1 bar');
    expect(spokenLength(1)).toBe('1 beat');
    expect(spokenLength(2.5)).toBe('2.5 beats');
  });
});
