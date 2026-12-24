import { describe, expect, it } from 'vitest';
import { RIDE_UNITY } from '@/engine/fx/types';
import {
  addAudioTrack,
  changeTrack,
  MAX_LINE_POINTS,
  newSong,
  type AutomationPoint,
  type Tracks,
} from '.';
import { addPoint, clearLine, lineAt, movePoint, removePoint, restValue } from './automation';
import { changeEffects } from './effects';

const song = (): Tracks => addAudioTrack(newSong('t').tracks, 'voice');
const line = (tracks: Tracks) => tracks[1]!.automation.volume ?? [];
const shape = (tracks: Tracks) => line(tracks).map(({ id, beat, value }) => [id, beat, value]);
/** Volume points a, b and c at beats 0, 4 and 8. */
const drawn = (): Tracks => {
  let tracks = addPoint(song(), 'voice', 'volume', { beat: 4, value: 0.5 }, 'b');
  tracks = addPoint(tracks, 'voice', 'volume', { beat: 8, value: 0 }, 'c');
  return addPoint(tracks, 'voice', 'volume', { beat: 0, value: 1 }, 'a');
};

describe('drawing a line', () => {
  it('keeps the points in order of time', () => {
    expect(shape(drawn())).toEqual([
      ['a', 0, 1],
      ['b', 4, 0.5],
      ['c', 8, 0],
    ]);
  });

  it('puts a second point on the same beat after the first: a sudden change', () => {
    const tracks = addPoint(drawn(), 'voice', 'volume', { beat: 4, value: 0.9 }, 'jump');
    expect(line(tracks).map((point) => point.id)).toEqual(['a', 'b', 'jump', 'c']);
    expect(lineAt(line(tracks), 4)).toBe(0.9);
    expect(lineAt(line(tracks), 4 - 1e-9)).toBeCloseTo(0.5);
  });

  it('keeps values where they belong', () => {
    const tracks = addPoint(song(), 'voice', 'pan', { beat: -3, value: -7 }, 'p');
    expect(tracks[1]!.automation.pan).toEqual([{ id: 'p', beat: 0, value: -1 }]);
    const low = addPoint(song(), 'voice', 'reverb', { beat: 1, value: -7 }, 'p');
    expect(low[1]!.automation.reverb).toEqual([{ id: 'p', beat: 1, value: 0 }]);
  });

  it('stops at the most points a line can have, and ignores what is no number', () => {
    let tracks = song();
    for (let i = 0; i < MAX_LINE_POINTS; i += 1) {
      tracks = addPoint(tracks, 'voice', 'delay', { beat: i, value: 0 });
    }
    expect(tracks[1]!.automation.delay).toHaveLength(MAX_LINE_POINTS);
    expect(addPoint(tracks, 'voice', 'delay', { beat: 3, value: 1 })).toBe(tracks);
    expect(addPoint(tracks, 'voice', 'pan', { beat: NaN, value: 1 })).toBe(tracks);
    expect(addPoint(tracks, 'nobody', 'pan', { beat: 1, value: 1 })).toBe(tracks);
  });
});

describe('changing a line', () => {
  it('stops a point at its neighbours', () => {
    const move = (beat: number) =>
      shape(movePoint(drawn(), 'voice', 'volume', 'b', { beat, value: 0.2 }))[1];
    expect(move(5)).toEqual(['b', 5, 0.2]);
    expect(move(99)).toEqual(['b', 8, 0.2]);
    expect(move(-99)).toEqual(['b', 0, 0.2]);
    const last = movePoint(drawn(), 'voice', 'volume', 'c', { beat: 99, value: 3 });
    expect(shape(last)[2]).toEqual(['c', 99, 1]);
  });

  it('gives the very same tracks back when nothing changed', () => {
    const tracks = drawn();
    expect(movePoint(tracks, 'voice', 'volume', 'b', { beat: 4, value: 0.5 })).toBe(tracks);
    expect(movePoint(tracks, 'voice', 'volume', 'z', { beat: 4, value: 1 })).toBe(tracks);
    expect(movePoint(tracks, 'voice', 'pan', 'b', { beat: 4, value: 1 })).toBe(tracks);
    expect(movePoint(tracks, 'voice', 'volume', 'b', { beat: NaN, value: 1 })).toBe(tracks);
    expect(removePoint(tracks, 'voice', 'volume', 'z')).toBe(tracks);
    expect(clearLine(tracks, 'voice', 'pan')).toBe(tracks);
  });

  it('leaves nothing behind once it is empty', () => {
    let tracks = drawn();
    for (const id of ['a', 'b', 'c']) tracks = removePoint(tracks, 'voice', 'volume', id);
    expect(Object.keys(tracks[1]!.automation)).toEqual([]);
    expect(Object.keys(clearLine(drawn(), 'voice', 'volume')[1]!.automation)).toEqual([]);
  });
});

describe('reading a line', () => {
  const points: AutomationPoint[] = [
    { id: 'a', beat: 2, value: 0 },
    { id: 'b', beat: 4, value: 1 },
    { id: 'c', beat: 8, value: 0.5 },
  ];

  it('is straight between points and level outside them', () => {
    expect([0, 2, 3, 4, 6, 8, 50].map((beat) => lineAt(points, beat))).toEqual([
      0, 0, 0.5, 1, 0.75, 0.5, 0.5,
    ]);
    expect(lineAt([], 3)).toBeNull();
    expect(lineAt([points[1]!], 0)).toBe(1);
  });

  it('lies where the knob is when there are no points', () => {
    let tracks = changeTrack(song(), 'voice', { pan: -0.5, volume: 0.2 });
    tracks = changeEffects(tracks, 'voice', { reverb: 0.3, delay: 0.1 });
    const rest = (param: Parameters<typeof restValue>[1]) => restValue(tracks[1]!, param);
    expect(rest('volume')).toBe(RIDE_UNITY);
    expect([rest('pan'), rest('reverb'), rest('delay')]).toEqual([-0.5, 0.3, 0.1]);
  });
});
