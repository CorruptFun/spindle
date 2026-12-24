import { describe, expect, it } from 'vitest';
import { DEFAULT_SPACE, NO_EFFECTS, type StripRides, type TrackEffects } from '../fx/types';
import type { PadSound } from '../sampler/types';
import { MAX_TAIL_SEC, padsRingSec, songTailSec } from './tail';
import type { DrumHit, StripSettings } from './types';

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

describe('pads that are still ringing at the end', () => {
  const RATE = 100;
  const sound = (seconds: number, more: Partial<PadSound> = {}): PadSound => ({
    audio: { sampleRate: RATE, channels: [new Float32Array(seconds * RATE)] },
    ...more,
  });
  const hit = (pad: number, atSec: number, durationSec?: number): DrumHit => ({
    pad,
    velocity: 1,
    atSec,
    ...(durationSec !== undefined && { durationSec }),
  });
  /** A song of eight seconds at 120. */
  const ring = (hits: readonly DrumHit[], ...sounds: (PadSound | null)[]) =>
    padsRingSec({ hits, endSec: 8, secPerBeat: 0.5 }, sounds);

  it('are waited for to the end of the longest', () => {
    expect(ring([hit(0, 1), hit(0, 7.5)], sound(12))).toBeCloseTo(11.5);
    expect(ring([hit(1, 2), hit(0, 7)], sound(3), sound(9))).toBeCloseTo(3);
    expect(ring([hit(0, 1)], sound(3))).toBe(0);
    expect(ring([hit(0, 7), hit(3, 7)], null)).toBe(0);
    expect(ring([])).toBe(0);
  });

  it('are over when another of their group cuts them off, or they are let go', () => {
    const cut = { chokeGroup: 2 };
    expect(ring([hit(0, 7), hit(1, 7.5)], sound(9, cut), sound(1, cut))).toBeCloseTo(0.5);
    expect(ring([hit(0, 7), hit(1, 7.5)], sound(9, cut), sound(1))).toBeCloseTo(8);
    expect(ring([hit(0, 7, 1)], sound(9, { held: true }))).toBe(0);
    expect(ring([hit(0, 7, 1)], sound(9, { loop: true }))).toBe(0);
  });

  it('last as long as they are played at another tempo than they were made for', () => {
    expect(ring([hit(0, 7)], sound(4, { bpm: 60 }))).toBeCloseTo(1);
  });

  it('are heard out however long that is, and so is their reverb', () => {
    const tail = (ringSec: number, reverb = 0) =>
      songTailSec(hall, strips(strip({ reverb }), strip({})), 0.5, undefined, 0, {
        stripId: 't0',
        ringSec,
      });
    expect([0, 1, 5, 12, 15].map((sec) => tail(sec))).toEqual([2, 2, 5, 12, 15]);
    expect(tail(5, 0.3)).toBeCloseTo(5 + songTailSec(hall, strips(strip({ reverb: 0.3 })), 0.5));
    // Someone else's reverb is not theirs.
    const other = songTailSec(hall, strips(strip({}), strip({ reverb: 1 })), 0.5, undefined, 0, {
      stripId: 't0',
      ringSec: 5,
    });
    expect(other).toBe(5);
    const muted = songTailSec(hall, strips(strip({}, false)), 0.5, undefined, 0, {
      stripId: 't0',
      ringSec: 5,
    });
    expect(muted).toBe(2);
  });
});
