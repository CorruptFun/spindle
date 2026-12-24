import { describe, expect, it } from 'vitest';
import {
  COMPRESSOR_RANGE,
  EQ_DB,
  EQ_LOW_CUT_HZ,
  EQ_MID_HZ,
  NO_EFFECTS,
  type TrackEffects,
} from '@/engine/fx/types';
import { addAudioTrack, newSong, NO_TUNING, type AudioTrack, type Tracks } from '.';
import {
  changeEffects,
  COMPRESSOR_PRESETS,
  EFFECT_PRESETS,
  presetOf,
  setTuning,
  type EffectsChange,
} from './effects';

const song = (): Tracks => addAudioTrack(newSong('t').tracks, 'voice');
const voice = (tracks: Tracks) => tracks[1] as AudioTrack;
const changed = (change: EffectsChange) => voice(changeEffects(song(), 'voice', change)).effects;

describe('changing effects', () => {
  it('changes what is named and leaves the rest', () => {
    const effects = changed({ eq: { on: true, lowDb: 3 }, reverb: 0.4 });
    expect(effects.eq).toEqual({ ...NO_EFFECTS.eq, on: true, lowDb: 3 });
    expect(effects.compressor).toBe(NO_EFFECTS.compressor);
    expect(effects).toMatchObject({ reverb: 0.4, delay: 0 });
  });

  it('keeps every value where it can go', () => {
    const high = changed({
      eq: { lowCutHz: 9e9, lowDb: 99, midDb: 99, midHz: 9e9, highDb: 99 },
      compressor: { thresholdDb: 99, ratio: 99, attackMs: 9e9, releaseMs: 9e9, makeupDb: 99 },
      reverb: 9,
      delay: 9,
    });
    expect(high.eq).toEqual({
      ...NO_EFFECTS.eq,
      lowCutHz: EQ_LOW_CUT_HZ.max,
      lowDb: EQ_DB,
      midDb: EQ_DB,
      midHz: EQ_MID_HZ.max,
      highDb: EQ_DB,
    });
    for (const key of ['thresholdDb', 'ratio', 'attackMs', 'releaseMs', 'makeupDb'] as const) {
      expect(high.compressor[key]).toBe(COMPRESSOR_RANGE[key].max);
    }
    expect([high.reverb, high.delay]).toEqual([1, 1]);
    const low = changed({
      eq: { lowDb: -99, midHz: 1 },
      compressor: { thresholdDb: -99, ratio: 0, attackMs: 0 },
      reverb: -1,
    });
    expect(low.eq).toMatchObject({ lowDb: -EQ_DB, midHz: EQ_MID_HZ.min });
    expect(low.compressor).toMatchObject({ thresholdDb: -60, ratio: 1, attackMs: 0.1 });
    expect(low.reverb).toBe(0);
  });

  it('takes a low cut below what can be heard as off', () => {
    expect(changed({ eq: { lowCutHz: 100 } }).eq.lowCutHz).toBe(100);
    expect(changed({ eq: { lowCutHz: EQ_LOW_CUT_HZ.min - 1 } }).eq.lowCutHz).toBe(0);
  });

  it('gives the very same tracks back when nothing changed', () => {
    const tracks = song();
    for (const change of [
      {},
      { eq: {} },
      { eq: { on: false, midHz: 1000 }, compressor: { ratio: 4 }, reverb: 0 },
      { reverb: NaN, eq: { lowDb: Infinity } },
      NO_EFFECTS,
    ]) {
      expect(changeEffects(tracks, 'voice', change)).toBe(tracks);
    }
    expect(changeEffects(tracks, 'nobody', { reverb: 1 })).toBe(tracks);
  });

  it('works on the drums as well', () => {
    const tracks = song();
    expect(changeEffects(tracks, tracks[0]!.id, { delay: 0.5 })[0]!.effects.delay).toBe(0.5);
  });
});

describe('tuning', () => {
  it('is set on audio tracks only, within reason', () => {
    const tracks = song();
    const tuned = setTuning(tracks, 'voice', { on: true, strength: 4, speedMs: -5 });
    expect(voice(tuned).tuning).toEqual({ ...NO_TUNING, on: true, strength: 1, speedMs: 0 });
    expect(setTuning(tracks, tracks[0]!.id, { on: true })).toBe(tracks);
    expect(setTuning(tracks, 'voice', { ...NO_TUNING })).toBe(tracks);
    expect(setTuning(tracks, 'voice', { strength: NaN })).toBe(tracks);
  });
});

describe('presets', () => {
  it('have names of their own and values that can be set', () => {
    for (const list of [EFFECT_PRESETS, COMPRESSOR_PRESETS]) {
      expect(new Set(list.map((preset) => preset.id)).size).toBe(list.length);
      expect(new Set(list.map((preset) => preset.name)).size).toBe(list.length);
    }
    for (const { effects } of EFFECT_PRESETS) expect(changed(effects)).toEqual(effects);
    for (const { values } of COMPRESSOR_PRESETS) {
      expect(values.on).toBe(true);
      expect(changed({ compressor: values }).compressor).toEqual(values);
    }
  });

  it('start with one that switches everything off', () => {
    expect(EFFECT_PRESETS[0]).toMatchObject({ id: 'clean', name: 'Clean', effects: NO_EFFECTS });
  });

  it('are recognised once chosen, and no longer once changed', () => {
    for (const { id, effects } of EFFECT_PRESETS) {
      expect(presetOf(JSON.parse(JSON.stringify(effects)) as TrackEffects)).toBe(id);
      expect(presetOf({ ...effects, reverb: 0.987 })).toBeNull();
    }
  });

  it('go by what is heard: settings of something switched off do not count', () => {
    const effects = { ...NO_EFFECTS, eq: { ...NO_EFFECTS.eq, lowDb: 6 } };
    expect(presetOf(effects)).toBe('clean');
    expect(presetOf({ ...effects, eq: { ...effects.eq, on: true } })).toBeNull();
  });

  it('do not make a track much louder', () => {
    // What a steady sound comes out at, taking the most any band of the EQ adds.
    const out = ({ eq, compressor }: TrackEffects, level: number) => {
      const boosted = level + (eq.on ? Math.max(0, eq.lowDb, eq.midDb, eq.highDb) : 0);
      if (!compressor.on) return boosted;
      const over = Math.max(0, boosted - compressor.thresholdDb);
      return boosted - over * (1 - 1 / compressor.ratio) + compressor.makeupDb;
    };
    const presets = [
      ...EFFECT_PRESETS.map((preset) => preset.effects),
      ...COMPRESSOR_PRESETS.map(({ values }) => ({ ...NO_EFFECTS, compressor: values })),
    ];
    for (const effects of presets) {
      // Loud singing, and the loudest there is.
      expect(out(effects, -12)).toBeLessThan(-12 + 2);
      expect(out(effects, 0)).toBeLessThan(1);
    }
  });
});
