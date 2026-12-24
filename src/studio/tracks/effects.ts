/** Changing what a track's effects are set to, and settings worth starting from. */
import { clamp } from '@/lib/audio-math';
import {
  COMPRESSOR_RANGE,
  EQ_DB,
  EQ_LOW_CUT_HZ,
  EQ_MID_HZ,
  NO_EFFECTS,
  type Compressor,
  type Equaliser,
  type TrackEffects,
} from '@/engine/fx/types';
import { mapTrack } from './edit';
import { MAX_TUNING_MS, type Tracks, type Tuning } from './types';

export interface EffectsChange {
  readonly eq?: Partial<Equaliser>;
  readonly compressor?: Partial<Compressor>;
  readonly reverb?: number;
  readonly delay?: number;
}

type Range = { readonly min: number; readonly max: number };

const EQ_RANGE: Readonly<Record<Exclude<keyof Equaliser, 'on'>, Range>> = {
  lowCutHz: { min: 0, max: EQ_LOW_CUT_HZ.max },
  lowDb: { min: -EQ_DB, max: EQ_DB },
  midDb: { min: -EQ_DB, max: EQ_DB },
  midHz: EQ_MID_HZ,
  highDb: { min: -EQ_DB, max: EQ_DB },
};
const SEND_RANGE: Range = { min: 0, max: 1 };

/** A new value for a knob, or the old one when it is missing or no number at all. */
function turned(was: number, to: number | undefined, { min, max }: Range): number {
  return to !== undefined && Number.isFinite(to) ? clamp(to, min, max) : was;
}

function changeEq(was: Equaliser, change: Partial<Equaliser>): Equaliser {
  const at = (key: keyof typeof EQ_RANGE) => turned(was[key], change[key], EQ_RANGE[key]);
  const lowCutHz = at('lowCutHz');
  const next: Equaliser = {
    on: change.on ?? was.on,
    lowCutHz: lowCutHz < EQ_LOW_CUT_HZ.min ? 0 : lowCutHz,
    lowDb: at('lowDb'),
    midDb: at('midDb'),
    midHz: at('midHz'),
    highDb: at('highDb'),
  };
  return sameEq(was, next) ? was : next;
}

function changeCompressor(was: Compressor, change: Partial<Compressor>): Compressor {
  const at = (key: keyof typeof COMPRESSOR_RANGE) =>
    turned(was[key], change[key], COMPRESSOR_RANGE[key]);
  const next: Compressor = {
    on: change.on ?? was.on,
    thresholdDb: at('thresholdDb'),
    ratio: at('ratio'),
    attackMs: at('attackMs'),
    releaseMs: at('releaseMs'),
    makeupDb: at('makeupDb'),
  };
  return sameCompressor(was, next) ? was : next;
}

function sameEq(a: Equaliser, b: Equaliser): boolean {
  return (
    a.on === b.on &&
    a.lowCutHz === b.lowCutHz &&
    a.lowDb === b.lowDb &&
    a.midDb === b.midDb &&
    a.midHz === b.midHz &&
    a.highDb === b.highDb
  );
}

function sameCompressor(a: Compressor, b: Compressor): boolean {
  return (
    a.on === b.on &&
    a.thresholdDb === b.thresholdDb &&
    a.ratio === b.ratio &&
    a.attackMs === b.attackMs &&
    a.releaseMs === b.releaseMs &&
    a.makeupDb === b.makeupDb
  );
}

export function changeEffects(tracks: Tracks, trackId: string, change: EffectsChange): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    const was = track.effects;
    const effects: TrackEffects = {
      eq: change.eq ? changeEq(was.eq, change.eq) : was.eq,
      compressor: change.compressor
        ? changeCompressor(was.compressor, change.compressor)
        : was.compressor,
      reverb: turned(was.reverb, change.reverb, SEND_RANGE),
      delay: turned(was.delay, change.delay, SEND_RANGE),
    };
    const same =
      effects.eq === was.eq &&
      effects.compressor === was.compressor &&
      effects.reverb === was.reverb &&
      effects.delay === was.delay;
    return same ? track : { ...track, effects };
  });
}

/** Only a recording can be tuned: other tracks stay as they are. */
export function setTuning(tracks: Tracks, trackId: string, change: Partial<Tuning>): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    if (track.kind !== 'audio') return track;
    const was = track.tuning;
    const tuning: Tuning = {
      on: change.on ?? was.on,
      strength: turned(was.strength, change.strength, { min: 0, max: 1 }),
      speedMs: turned(was.speedMs, change.speedMs, { min: 0, max: MAX_TUNING_MS }),
    };
    const same =
      tuning.on === was.on && tuning.strength === was.strength && tuning.speedMs === was.speedMs;
    return same ? track : { ...track, tuning };
  });
}

export interface EffectPreset {
  readonly id: string;
  /** Plain words for what it is for or what it sounds like. */
  readonly name: string;
  readonly effects: TrackEffects;
}

const OFF = NO_EFFECTS;
const eq = (values: Partial<Equaliser>): Equaliser => ({ ...OFF.eq, on: true, ...values });

/**
 * One tap each, and a good place to start turning knobs from. What a
 * compressor takes off comes back only in part, so that choosing one changes
 * the sound of a track and hardly its place in the mix.
 */
export const EFFECT_PRESETS: readonly EffectPreset[] = [
  { id: 'clean', name: 'Clean', effects: OFF },
  {
    // Rumble and boxiness out, words clearer, quiet and loud lines closer together.
    id: 'voice',
    name: 'Voice',
    effects: {
      eq: eq({ lowCutHz: 90, midDb: -2.5, midHz: 300, highDb: 2.5 }),
      compressor: {
        on: true,
        thresholdDb: -22,
        ratio: 3,
        attackMs: 8,
        releaseMs: 120,
        makeupDb: 4,
      },
      reverb: 0.35,
      delay: 0,
    },
  },
  {
    // Fuller below, softer where a voice is sharp, and held more gently.
    id: 'warm-voice',
    name: 'Warm voice',
    effects: {
      eq: eq({ lowCutHz: 70, lowDb: 2, midDb: -2, midHz: 3000, highDb: -1 }),
      compressor: {
        on: true,
        thresholdDb: -22,
        ratio: 2.5,
        attackMs: 15,
        releaseMs: 180,
        makeupDb: 3.5,
      },
      reverb: 0.3,
      delay: 0,
    },
  },
  {
    // A small speaker: no bass, no sparkle, all of it at one level.
    id: 'radio',
    name: 'Radio',
    effects: {
      eq: eq({ lowCutHz: 400, lowDb: -6, midDb: 5, midHz: 1800, highDb: -12 }),
      compressor: {
        on: true,
        thresholdDb: -24,
        ratio: 8,
        attackMs: 2,
        releaseMs: 80,
        makeupDb: 7,
      },
      reverb: 0,
      delay: 0,
    },
  },
  {
    // Far away, in whatever room, plate or hall the song has: that is the song's to say.
    id: 'big-space',
    name: 'Big space',
    effects: { ...OFF, reverb: 0.7 },
  },
  {
    // The slow attack lets each hit through before it holds the ring after it.
    id: 'drums',
    name: 'Drums',
    effects: {
      eq: eq({ lowCutHz: 30, lowDb: 1.5, midDb: -2.5, midHz: 400, highDb: 2 }),
      compressor: {
        on: true,
        thresholdDb: -16,
        ratio: 4,
        attackMs: 25,
        releaseMs: 90,
        makeupDb: 2,
      },
      reverb: 0.2,
      delay: 0,
    },
  },
  {
    // Every note as loud as the last, with enough middle to be heard on a phone.
    id: 'bass',
    name: 'Bass',
    effects: {
      eq: eq({ lowCutHz: 35, lowDb: 1.5, midDb: 2, midHz: 800, highDb: -3 }),
      compressor: {
        on: true,
        thresholdDb: -20,
        ratio: 4,
        attackMs: 20,
        releaseMs: 150,
        makeupDb: 4,
      },
      reverb: 0,
      delay: 0,
    },
  },
  {
    id: 'echo',
    name: 'Echo',
    effects: { ...OFF, reverb: 0.2, delay: 0.55 },
  },
];

/** The preset a track is set to as far as anyone can hear, or null when it is nobody's but its own. */
export function presetOf(effects: TrackEffects): string | null {
  const alike = ({ effects: preset }: EffectPreset) =>
    effects.reverb === preset.reverb &&
    effects.delay === preset.delay &&
    (effects.eq.on || preset.eq.on ? sameEq(effects.eq, preset.eq) : true) &&
    (effects.compressor.on || preset.compressor.on
      ? sameCompressor(effects.compressor, preset.compressor)
      : true);
  return EFFECT_PRESETS.find(alike)?.id ?? null;
}

export interface CompressorPreset {
  readonly id: string;
  readonly name: string;
  readonly values: Compressor;
}

export const COMPRESSOR_PRESETS: readonly CompressorPreset[] = [
  {
    id: 'gentle',
    name: 'Gentle',
    values: {
      on: true,
      thresholdDb: -20,
      ratio: 2,
      attackMs: 20,
      releaseMs: 200,
      makeupDb: 2.5,
    },
  },
  {
    id: 'even',
    name: 'Even',
    values: { on: true, thresholdDb: -24, ratio: 4, attackMs: 8, releaseMs: 120, makeupDb: 5 },
  },
  {
    id: 'punchy',
    name: 'Punchy',
    values: { on: true, thresholdDb: -18, ratio: 4, attackMs: 30, releaseMs: 80, makeupDb: 3 },
  },
  {
    id: 'squashed',
    name: 'Squashed',
    values: { on: true, thresholdDb: -30, ratio: 12, attackMs: 1, releaseMs: 60, makeupDb: 10 },
  },
];
