import { describe, expect, it } from 'vitest';
import { DEFAULT_SPACE, NO_EFFECTS, type StripRides, type TrackEffects } from '../fx/types';
import { MAX_TAIL_SEC, songTailSec } from './tail';
import type { StripSettings } from './types';

const strip = (effects: Partial<TrackEffects>, audible = true): StripSettings => ({
  volume: 0.7,
  pan: 0,
  audible,
  effects: { ...NO_EFFECTS, ...effects },
});
const strips = (...list: StripSettings[]) => new Map(list.map((each, i) => [`t${i}`, each]));
const hall = { ...DEFAULT_SPACE, reverb: 'hall' } as const;

describe('songTailSec', () => {
  it('is two seconds when nothing rings on longer', () => {
    expect(songTailSec(hall, strips(), 0.5)).toBe(2);
    expect(songTailSec(hall, strips(strip({})), 0.5)).toBe(2);
    expect(songTailSec({ ...hall, reverb: 'room' }, strips(strip({ reverb: 1 })), 0.5)).toBe(2);
    // One short echo is over well within that.
    expect(songTailSec({ ...hall, delayRepeats: 0 }, strips(strip({ delay: 1 })), 0.5)).toBe(2);
  });

  it('waits for a hall that something is sent to', () => {
    const tail = songTailSec(hall, strips(strip({}), strip({ reverb: 0.2 })), 0.5);
    expect(tail).toBeGreaterThanOrEqual(3.5);
    expect(tail).toBeLessThan(4);
    // Not for a track that is not heard.
    expect(songTailSec(hall, strips(strip({ reverb: 0.2 }, false)), 0.5)).toBe(2);
  });

  it('waits for the echoes to die away, within reason', () => {
    const some = songTailSec({ ...hall, delayRepeats: 0.5 }, strips(strip({ delay: 0.5 })), 0.5);
    // 0.375 s apart, each half as loud: the eleventh is 60 dB down.
    expect(some).toBeGreaterThan(0.375 * 10);
    expect(some).toBeLessThan(0.375 * 12);
    expect(songTailSec({ ...hall, delayRepeats: 0.85 }, strips(strip({ delay: 0.5 })), 1)).toBe(
      MAX_TAIL_SEC,
    );
    expect(MAX_TAIL_SEC).toBe(8);
  });

  it('waits for a long sound that is still ringing, within reason', () => {
    const tail = (ringSec?: number) =>
      songTailSec(hall, strips(strip({})), 0.5, undefined, ringSec);
    expect([undefined, 1, 5, 12].map(tail)).toEqual([2, 2, 5, MAX_TAIL_SEC]);
  });

  it('goes by a line where there is one', () => {
    const rides = (reverb: StripRides['reverb']) => new Map([['t0', { reverb }]]);
    const up = rides([{ atSec: 1, value: 0.4 }]);
    const down = rides([{ atSec: 1, value: 0 }]);
    expect(songTailSec(hall, strips(strip({})), 0.5, up)).toBeGreaterThan(3);
    expect(songTailSec(hall, strips(strip({ reverb: 1 })), 0.5, down)).toBe(2);
    expect(songTailSec(hall, strips(strip({ reverb: 1 })), 0.5, rides([]))).toBeGreaterThan(3);
  });
});
