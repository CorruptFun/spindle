import { describe, expect, it } from 'vitest';
import { measure } from '@/engine/master/loudness';
import { MasterChain } from '@/engine/master/MasterChain';
import { differing, madeSong } from '@/engine/master/test-signals';
import { MASTER_RANGE, NO_MASTER, type Master } from '@/engine/master/types';
import { newSong, parseSong } from './document';
import { changeMaster, LOUDNESS_TARGETS, MASTER_STYLES, styleOf, withStyle } from './master';

describe('changing the master', () => {
  it('turns what is named and leaves the rest', () => {
    const next = changeMaster(NO_MASTER, {
      on: true,
      gainDb: 6,
      eq: { on: true, lowDb: 2 },
      bands: { lowHz: 200, mid: { ratio: 4 } },
      compressor: { on: true, mix: 0.5 },
    });
    expect(next).toEqual({
      ...NO_MASTER,
      on: true,
      gainDb: 6,
      eq: { ...NO_MASTER.eq, on: true, lowDb: 2 },
      bands: { ...NO_MASTER.bands, lowHz: 200, mid: { ...NO_MASTER.bands.mid, ratio: 4 } },
      compressor: { ...NO_MASTER.compressor, on: true, mix: 0.5 },
    });
    // What was not touched is the very same, so that nothing is set again for it.
    expect(next.bands.low).toBe(NO_MASTER.bands.low);
    expect(changeMaster(next, { drive: 0.2 }).eq).toBe(next.eq);
  });

  it('is the very same one when nothing changes', () => {
    for (const change of [
      {},
      { on: false },
      { gainDb: 0, width: 1, eq: {}, compressor: { ratio: 2 } },
      { bands: { on: false, low: { ratio: 2 }, high: {} } },
    ]) {
      expect(changeMaster(NO_MASTER, change)).toBe(NO_MASTER);
    }
  });

  it('keeps every knob where it can be', () => {
    const next = changeMaster(NO_MASTER, {
      gainDb: 99,
      ceilingDb: 3,
      drive: -1,
      width: NaN,
      eq: { lowCutHz: 5, lowDb: 100 },
      bands: { highHz: 1, attackMs: Infinity, low: { ratio: 0, thresholdDb: -100 } },
      compressor: { ratio: 1000 },
    });
    expect(next.gainDb).toBe(MASTER_RANGE.gainDb.max);
    expect(next.ceilingDb).toBe(MASTER_RANGE.ceilingDb.max);
    expect([next.drive, next.width, next.eq.lowCutHz]).toEqual([0, 1, 0]);
    expect([next.bands.highHz, next.bands.attackMs]).toEqual([1500, NO_MASTER.bands.attackMs]);
    expect(next.bands.low).toEqual({ ...NO_MASTER.bands.low, ratio: 1, thresholdDb: -60 });
    // What the knobs allow is what a file may hold.
    const song = { ...newSong('s'), master: next };
    expect(parseSong(JSON.parse(JSON.stringify(song)))!.master).toEqual(next);
  });
});

describe('the styles', () => {
  const mine: Master = { ...NO_MASTER, gainDb: 5, ceilingDb: -2 };

  it('are switched on with one tap, as loud as it was', () => {
    for (const { id, settings } of MASTER_STYLES) {
      const next = withStyle(mine, id);
      expect(next).toEqual({ ...settings, on: true, gainDb: 5, ceilingDb: -2 });
      expect(styleOf(next)).toBe(id);
      const song = { ...newSong('s'), master: next };
      expect(parseSong(JSON.parse(JSON.stringify(song)))!.master).toEqual(next);
    }
    expect(withStyle(mine, 'nothing')).toBe(mine);
  });

  it('are known by what is heard', () => {
    const natural = withStyle(mine, 'natural');
    expect(styleOf({ ...natural, on: false, gainDb: 0 })).toBe('natural');
    // The bands are off in it, so what they are set to is nobody's business.
    expect(styleOf(changeMaster(natural, { bands: { lowHz: 300 } }))).toBe('natural');
    expect(styleOf(changeMaster(natural, { bands: { on: true } }))).toBeNull();
    expect(styleOf(changeMaster(natural, { eq: { highDb: 1 } }))).toBeNull();
    expect(
      styleOf(changeMaster(withStyle(mine, 'punchy'), { bands: { mid: { ratio: 2.5 } } })),
    ).toBeNull();
    expect(styleOf(NO_MASTER)).toBeNull();
  });

  it('are about as loud as each other and as the song was', () => {
    const RATE = 48000;
    const loudness = (master: Master | null) => {
      const [left, right] = madeSong(12, RATE, 0.45);
      if (master) new MasterChain(RATE, master).run(left, right, left.length);
      return measure([left, right], RATE).integrated;
    };
    const plain = loudness(null);
    for (const { id } of MASTER_STYLES) {
      const styled = loudness(withStyle({ ...NO_MASTER, ceilingDb: -0.1 }, id));
      expect(Math.abs(styled - plain), id).toBeLessThan(1.2);
    }
  });

  it('each do something of their own', () => {
    const [left, right] = madeSong(2);
    const made = MASTER_STYLES.map(({ id }) => {
      const out = [left.slice(), right.slice()] as const;
      new MasterChain(48000, withStyle(NO_MASTER, id)).run(...out, left.length);
      return out[0];
    });
    for (const [i, one] of made.entries()) {
      for (const other of made.slice(i + 1)) expect(differing(one, other)).toBeGreaterThan(1000);
    }
  });
});

it('has the two loudnesses people ask for', () => {
  expect(LOUDNESS_TARGETS.map(({ name, lufs }) => [name, lufs])).toEqual([
    ['Streaming', -14],
    ['Loud', -9],
  ]);
});
