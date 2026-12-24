import { describe, expect, it } from 'vitest';
import { normalizeSong } from './song';
import { SONG_MAX } from './types';

describe('normalizeSong', () => {
  it('keeps a good song as it is', () => {
    expect(normalizeSong([0, 7, 7, 3])).toEqual([0, 7, 7, 3]);
  });

  it('drops anything that is not a slot number', () => {
    expect(normalizeSong([1, -1, 8, 2.5, '3', null, true, [], {}, 5])).toEqual([1, 5]);
  });

  it('keeps at most SONG_MAX entries', () => {
    expect(normalizeSong(new Array<number>(100).fill(1))).toHaveLength(SONG_MAX);
  });

  it('gives an empty song for anything that is not a list', () => {
    for (const value of [undefined, null, 'song', 4, { length: 2, 0: 1 }]) {
      expect(normalizeSong(value)).toEqual([]);
    }
  });
});
