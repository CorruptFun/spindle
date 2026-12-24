import { describe, expect, it } from 'vitest';
import {
  COMPRESSOR_RANGE,
  EQ_DB,
  EQ_LOW_CUT_HZ,
  EQ_MID_HZ,
  NO_EFFECTS,
  type TrackEffects,
} from '@/engine/fx/types';
import { createDynamicsState, dynamicsBlock } from '@/engine/fx/dynamics';
import { dynamicsOf } from '@/engine/fx/protocol';
import { MasterEq } from '@/engine/master/eq';
import { measure } from '@/engine/master/loudness';
import { AH, EE, melody, OO, sing, type Mouth } from '@/analysis/test-voice';
import { addAudioTrack, newSong, NO_CLEAN, NO_TUNING, type AudioTrack, type Tracks } from '.';
import {
  changeEffects,
  COMPRESSOR_PRESETS,
  EFFECT_PRESETS,
  presetOf,
  setPreset,
  setTuning,
  type EffectPreset,
  type EffectsChange,
} from './effects';

const song = (): Tracks => addAudioTrack(newSong('t').tracks, 'voice');
const voice = (tracks: Tracks) => tracks[1] as AudioTrack;
const preset = (id: string): EffectPreset => EFFECT_PRESETS.find((each) => each.id === id)!;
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
    expect(EFFECT_PRESETS[0]).toMatchObject({ id: 'clean', name: 'Plain', effects: NO_EFFECTS });
    expect(EFFECT_PRESETS[0]!.clean).toEqual({ on: false });
  });

  it('are recognised once chosen, and no longer once changed', () => {
    for (const { id, effects } of EFFECT_PRESETS) {
      expect(presetOf(JSON.parse(JSON.stringify(effects)) as TrackEffects)).toBe(id);
      expect(presetOf({ ...effects, reverb: 0.987 })).toBeNull();
    }
  });

  it('set how a voice is cleaned where they have a say in it, and leave it alone where not', () => {
    const tracks = song();
    const clean = (presetId: string, from = tracks) => voice(setPreset(from, 'voice', presetId));
    for (const id of ['clean-vocal', 'finished-vocal']) {
      const track = clean(id);
      expect(track.effects).toEqual(preset(id).effects);
      expect(track.clean).toEqual({ ...NO_CLEAN, on: true });
      const chosen = setPreset(tracks, 'voice', id);
      expect(clean('voice', chosen).clean).toBe(voice(chosen).clean);
      // Plain is plain.
      expect(clean('clean', chosen)).toEqual({
        ...voice(tracks),
        clean: { ...track.clean, on: false },
      });
      expect(setPreset(chosen, 'voice', id)).toBe(chosen);
    }
    // Drums cannot be cleaned, and get the rest.
    const drums = setPreset(tracks, tracks[0]!.id, 'clean-vocal')[0]!;
    expect(drums.effects).toEqual(preset('clean-vocal').effects);
    expect(drums).not.toHaveProperty('clean');
    expect(setPreset(tracks, 'voice', 'nothing of the kind')).toBe(tracks);
    expect(setPreset(tracks, 'nobody', 'voice')).toBe(tracks);
  });

  it('are recognised by how the voice is cleaned as well', () => {
    const { effects } = preset('clean-vocal');
    const cleaned = { ...NO_CLEAN, on: true };
    expect(presetOf(effects, cleaned)).toBe('clean-vocal');
    expect(presetOf(effects, NO_CLEAN)).toBeNull();
    expect(presetOf(effects, { ...cleaned, amount: 0.9 })).toBeNull();
    expect(presetOf(NO_EFFECTS, { on: false, amount: 0.9 })).toBe('clean');
    expect(presetOf(NO_EFFECTS, cleaned)).toBeNull();
    // This one leaves it to whoever is singing.
    expect(presetOf(preset('voice').effects, cleaned)).toBe('voice');
    expect(presetOf(preset('voice').effects, NO_CLEAN)).toBe('voice');
  });

  it('are recognised in songs from before some of them were improved', () => {
    // As they were in songs of version 3, whatever becomes of the presets.
    const compressor = { ...NO_EFFECTS.compressor, on: true, thresholdDb: -22 };
    const voice = {
      ...NO_EFFECTS,
      eq: { ...NO_EFFECTS.eq, on: true, lowCutHz: 90, midDb: -2.5, midHz: 300, highDb: 2.5 },
      compressor: { ...compressor, ratio: 3, attackMs: 8, releaseMs: 120, makeupDb: 4 },
      reverb: 0.35,
    };
    const warm = {
      ...NO_EFFECTS,
      eq: {
        ...NO_EFFECTS.eq,
        on: true,
        lowCutHz: 70,
        lowDb: 2,
        midDb: -2,
        midHz: 3000,
        highDb: -1,
      },
      compressor: { ...compressor, ratio: 2.5, attackMs: 15, releaseMs: 180, makeupDb: 3.5 },
      reverb: 0.3,
    };
    expect([presetOf(voice), presetOf(warm)]).toEqual(['voice', 'warm-voice']);
    expect(voice).not.toEqual(preset('voice').effects);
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
      const held = -over * (1 - 1 / compressor.ratio) + compressor.makeupDb;
      const { mix } = compressor;
      return boosted + 20 * Math.log10(1 - mix + mix * 10 ** (held / 20));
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

describe('presets on a voice', () => {
  const RATE = 48000;

  /** Lines of a song with a breath between them, and an "s" before each. */
  function singer(mouth: Mouth, low: number, lufs: number): Float32Array {
    const line = [low, low + 3, low + 5, null, low + 7, low + 5, null, low, low - 2, null] as const;
    const midi = melody(line.map((note) => [note, note === null ? 0.3 : 0.55]));
    const starts = [1.65, 3.05, 4.45];
    const level = (sec: number) => {
      const since = Math.min(...starts.map((at) => (sec < at ? 9 : sec - at - 0.3)), sec);
      const until = Math.min(...starts.map((at) => (sec > at ? 9 : at - sec)));
      const swell = (away: number) => Math.min(1, Math.max(0, away / 0.06));
      return 0.1 * (0.8 + 0.2 * Math.sin(3 * sec)) * swell(since) * swell(until);
    };
    const options = { sampleRate: RATE, seconds: 4.75, midi, mouth, level };
    const sung = sing({ ...options, jitter: 0.006, shimmer: 0.05, breath: 0.04 });
    for (const at of starts) hiss(sung, at + 0.15);
    const gain = 10 ** ((lufs - loudness(sung)) / 20);
    return sung.map((v) => v * gain);
  }

  /** An "s": noise with its middle at about 7 kHz. */
  function hiss(samples: Float32Array, atSec: number): void {
    const length = 0.13 * RATE;
    let seed = 1;
    let [s1, s2] = [0, 0];
    for (let i = 0; i < length; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      const g = Math.tan((Math.PI * 7000) / RATE);
      const v1 = (s1 + g * (seed / 0x80000000 - s2)) / (1 + g * (g + 0.7));
      const v2 = s2 + g * v1;
      [s1, s2] = [2 * v1 - s1, 2 * v2 - s2];
      const at = Math.round(atSec * RATE) + i;
      samples[at] = samples[at]! + 0.12 * v1 * Math.sin((Math.PI * i) / length);
    }
  }

  const loudness = (samples: Float32Array) => measure([samples, samples], RATE).integrated;

  /** What a strip does to it, without the reverb. */
  function through(effects: TrackEffects, voice: Float32Array): Float32Array {
    const [left, right] = [voice.slice(), voice.slice()];
    const equaliser = new MasterEq(RATE, effects.eq);
    const dynamics = createDynamicsState(RATE, dynamicsOf(effects));
    for (let at = 0; at + 128 <= voice.length; at += 128) {
      const key = voice.subarray(at, at + 128);
      const [l, r] = [left.subarray(at, at + 128), right.subarray(at, at + 128)];
      equaliser.run(l, r, 128);
      dynamicsBlock(dynamics, key, key, l, r, l, r, 128);
    }
    return left;
  }

  const FOR_VOICES = ['clean-vocal', 'finished-vocal', 'voice', 'warm-voice', 'radio'];
  const MOUTHS = [
    [AH, 55],
    [EE, 62],
    [OO, 48],
    [AH, 43],
  ] as const;

  it.each(MOUTHS)('leave it about as loud as it was: %#', (mouth, low) => {
    const sung = singer(mouth, low, 0);
    for (const lufs of [-23, -20]) {
      const voice = sung.map((v) => v * 10 ** (lufs / 20));
      for (const id of FOR_VOICES) {
        const change = loudness(through(preset(id).effects, voice)) - lufs;
        // A small speaker has nothing left of the deepest voices.
        const room = id === 'radio' ? 3 : 2;
        expect(Math.abs(change), `${id} at ${lufs}`).toBeLessThan(room);
      }
    }
  });

  it.each(MOUTHS)('do not bring its "s" sounds forward: %#', (mouth, low) => {
    /** How strong an "s" is against the vowels, in dB. */
    const sharpness = (samples: Float32Array) => {
      const power = (from: number, to: number) => {
        const part = samples.subarray(Math.round(from * RATE), Math.round(to * RATE));
        return part.reduce((sum, v) => sum + v * v, 0) / part.length;
      };
      return 10 * Math.log10(power(1.81, 1.92) / power(2.1, 3));
    };
    const sung = singer(mouth, low, -20);
    const forward = (effects: TrackEffects) => sharpness(through(effects, sung)) - sharpness(sung);
    for (const id of ['clean-vocal', 'finished-vocal', 'voice']) {
      const { effects } = preset(id);
      expect(forward(effects), id).toBeLessThan(2);
      const without = { ...effects, deEsser: NO_EFFECTS.deEsser };
      expect(forward(without) - forward(effects), id).toBeGreaterThan(2);
    }
  });
});
