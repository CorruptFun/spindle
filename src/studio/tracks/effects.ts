/** Changing what a track's effects are set to, and settings worth starting from. */
import { clamp } from '@/lib/audio-math';
import {
  COMPRESSOR_RANGE,
  DE_ESSER_RANGE,
  DRIVE_RANGE,
  EQ_BODY_HZ,
  EQ_DB,
  EQ_LOW_CUT_HZ,
  EQ_MID_HZ,
  GATE_RANGE,
  NO_EFFECTS,
  type Compressor,
  type DeEsser,
  type Drive,
  type Equaliser,
  type Gate,
  type TrackEffects,
} from '@/engine/fx/types';
import { mapTrack } from './edit';
import { MAX_SHIFT, MAX_TUNING_MS, type Clean, type Tracks, type Tuning } from './types';

export interface EffectsChange {
  readonly gate?: Partial<Gate>;
  readonly eq?: Partial<Equaliser>;
  readonly deEsser?: Partial<DeEsser>;
  readonly compressor?: Partial<Compressor>;
  readonly drive?: Partial<Drive>;
  readonly reverb?: number;
  readonly delay?: number;
}

type Range = { readonly min: number; readonly max: number };

/** Settings that are switched on and off together, every one of them but `on` a number. */
interface Group {
  readonly on: boolean;
}
type Ranges<G extends Group> = Readonly<Record<Exclude<keyof G, 'on'>, Range>>;

const DB: Range = { min: -EQ_DB, max: EQ_DB };
export const EQ_RANGE: Ranges<Equaliser> = {
  lowCutHz: { min: 0, max: EQ_LOW_CUT_HZ.max },
  lowDb: DB,
  bodyDb: DB,
  bodyHz: EQ_BODY_HZ,
  midDb: DB,
  midHz: EQ_MID_HZ,
  highDb: DB,
};
const SHARE: Range = { min: 0, max: 1 };

/** A new value for a knob, or the old one when it is missing or no number at all. */
export function turned(was: number, to: number | undefined, { min, max }: Range): number {
  return to !== undefined && Number.isFinite(to) ? clamp(to, min, max) : was;
}

export function sameGroup<G extends Group>(a: G, b: G): boolean {
  return a === b || (Object.keys(a) as (keyof G)[]).every((key) => a[key] === b[key]);
}

/** A group with some of its knobs turned. The very same one when that changes nothing. */
export function changeGroup<G extends Group>(
  was: G,
  change: Partial<G> | undefined,
  ranges: Ranges<G>,
): G {
  if (!change) return was;
  const next: Record<string, number | boolean> = { on: change.on ?? was.on };
  for (const key of Object.keys(ranges) as Exclude<keyof G, 'on'>[]) {
    next[key as string] = turned(
      was[key] as number,
      change[key] as number | undefined,
      ranges[key],
    );
  }
  return sameGroup(was, next as unknown as G) ? was : (next as unknown as G);
}

export function changeEq(was: Equaliser, change: Partial<Equaliser> | undefined): Equaliser {
  const lowCutHz = change?.lowCutHz;
  // Below what it can be, it is off.
  const off = lowCutHz !== undefined && lowCutHz < EQ_LOW_CUT_HZ.min;
  return changeGroup(was, off ? { ...change, lowCutHz: 0 } : change, EQ_RANGE);
}

export function changeEffects(tracks: Tracks, trackId: string, change: EffectsChange): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    const was = track.effects;
    const effects: TrackEffects = {
      gate: changeGroup(was.gate, change.gate, GATE_RANGE),
      eq: changeEq(was.eq, change.eq),
      deEsser: changeGroup(was.deEsser, change.deEsser, DE_ESSER_RANGE),
      compressor: changeGroup(was.compressor, change.compressor, COMPRESSOR_RANGE),
      drive: changeGroup(was.drive, change.drive, DRIVE_RANGE),
      reverb: turned(was.reverb, change.reverb, SHARE),
      delay: turned(was.delay, change.delay, SHARE),
    };
    const same = (Object.keys(effects) as (keyof TrackEffects)[]).every(
      (key) => effects[key] === was[key],
    );
    return same ? track : { ...track, effects };
  });
}

/** Only a recording can be cleaned: other tracks stay as they are. */
export function setClean(tracks: Tracks, trackId: string, change: Partial<Clean>): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    if (track.kind !== 'audio') return track;
    const clean = changeGroup(track.clean, change, { amount: SHARE });
    return clean === track.clean ? track : { ...track, clean };
  });
}

/** Notes of the octave, in order and each once. Null when there are none, which would leave nowhere to go. */
export function tidyPitches(notes: readonly unknown[]): readonly number[] | null {
  const kept = Array.from({ length: 12 }, (_, note) => note).filter((note) => notes.includes(note));
  return kept.length > 0 ? kept : null;
}

/** Only a recording can be tuned: other tracks stay as they are. */
export function setTuning(tracks: Tracks, trackId: string, change: Partial<Tuning>): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    if (track.kind !== 'audio') return track;
    const was = track.tuning;
    const moved: Range = { min: -MAX_SHIFT, max: MAX_SHIFT };
    const tuning: Tuning = {
      on: change.on ?? was.on,
      strength: turned(was.strength, change.strength, SHARE),
      speedMs: turned(was.speedMs, change.speedMs, { min: 0, max: MAX_TUNING_MS }),
      notes: change.notes === undefined ? was.notes : change.notes && tidyPitches(change.notes),
      vibrato: turned(was.vibrato, change.vibrato, SHARE),
      shift: turned(was.shift, change.shift, moved),
      formant: turned(was.formant, change.formant, moved),
    };
    return sameTuning(was, tuning) ? track : { ...track, tuning };
  });
}

export function sameTuning(a: Tuning, b: Tuning): boolean {
  return (
    sameGroup({ ...a, notes: 0 }, { ...b, notes: 0 }) &&
    (a.notes?.join() ?? '') === (b.notes?.join() ?? '')
  );
}

export interface EffectPreset {
  readonly id: string;
  /** Plain words for what it is for or what it sounds like. */
  readonly name: string;
  readonly effects: TrackEffects;
  /** How a recorded voice is cleaned. Without it, that stays as it is. */
  readonly clean?: Partial<Clean>;
  /** What it was in earlier versions of the app. A track that still has that counts as set to it. */
  readonly before?: readonly TrackEffects[];
}

const OFF = NO_EFFECTS;
const eq = (values: Partial<Equaliser>): Equaliser => ({ ...OFF.eq, on: true, ...values });
const squeeze = (values: Partial<Compressor>): Compressor => ({
  ...OFF.compressor,
  on: true,
  ...values,
});
const deEss = (amount: number): DeEsser => ({ ...OFF.deEsser, on: true, amount });

const VOICE_EQ = eq({ lowCutHz: 90, midDb: -2.5, midHz: 300, highDb: 2.5 });
const VOICE_SQUEEZE = { thresholdDb: -22, ratio: 3, attackMs: 8, releaseMs: 120 };
const WARM_EQ = eq({ lowCutHz: 70, lowDb: 2, midDb: -2, midHz: 3000, highDb: -1 });
const WARM_SQUEEZE = { thresholdDb: -22, ratio: 2.5, attackMs: 15, releaseMs: 180 };

/**
 * One tap each, and a good place to start turning knobs from. What a
 * compressor takes off comes back only in part, so that choosing one changes
 * the sound of a track and hardly its place in the mix.
 */
export const EFFECT_PRESETS: readonly EffectPreset[] = [
  { id: 'clean', name: 'Plain', effects: OFF, clean: { on: false } },
  {
    // What a recording made at home needs, and no more than can be heard: the hiss and the mud
    // out, sharp sounds softer, held gently, and a little air and plate around it.
    id: 'clean-vocal',
    name: 'Clean vocal',
    clean: { on: true, amount: 0.6 },
    effects: {
      ...OFF,
      eq: eq({ lowCutHz: 85, bodyDb: -3, bodyHz: 300, highDb: 2 }),
      deEsser: deEss(0.4),
      compressor: squeeze({
        thresholdDb: -20,
        ratio: 2,
        attackMs: 12,
        releaseMs: 150,
        makeupDb: 3.5,
        kneeDb: 12,
      }),
      reverb: 0.25,
      delay: 0,
    },
  },
  {
    // The same but closer: held firmly, with some of the voice as it was beside it so that it
    // still breathes, a little warmth, and words that come through on a phone.
    id: 'finished-vocal',
    name: 'Radio-ready',
    clean: { on: true, amount: 0.6 },
    effects: {
      ...OFF,
      eq: eq({ lowCutHz: 95, bodyDb: -3, bodyHz: 300, midDb: 2, midHz: 3500, highDb: 2.5 }),
      deEsser: deEss(0.5),
      compressor: squeeze({
        thresholdDb: -24,
        ratio: 3,
        attackMs: 5,
        releaseMs: 90,
        makeupDb: 7,
        kneeDb: 10,
        mix: 0.7,
      }),
      drive: { on: true, amount: 0.3 },
      reverb: 0.18,
      delay: 0,
    },
  },
  {
    // Rumble and boxiness out, words clearer, quiet and loud lines closer together. The last
    // two bring an "s" forward by 2 to 7 dB, and the de-esser takes it back again.
    id: 'voice',
    name: 'Bright voice',
    effects: {
      ...OFF,
      eq: VOICE_EQ,
      deEsser: deEss(0.4),
      compressor: squeeze({ ...VOICE_SQUEEZE, makeupDb: 5 }),
      reverb: 0.35,
    },
    before: [
      {
        ...OFF,
        eq: VOICE_EQ,
        compressor: squeeze({ ...VOICE_SQUEEZE, makeupDb: 4 }),
        reverb: 0.35,
      },
    ],
  },
  {
    // Fuller below, softer where a voice is sharp, and held more gently.
    id: 'warm-voice',
    name: 'Warm voice',
    effects: {
      ...OFF,
      eq: WARM_EQ,
      compressor: squeeze({ ...WARM_SQUEEZE, makeupDb: 4 }),
      reverb: 0.3,
    },
    before: [
      {
        ...OFF,
        eq: WARM_EQ,
        compressor: squeeze({ ...WARM_SQUEEZE, makeupDb: 3.5 }),
        reverb: 0.3,
      },
    ],
  },
  {
    // A small speaker: no bass, no sparkle, all of it at one level.
    id: 'radio',
    name: 'Old radio',
    effects: {
      ...OFF,
      eq: eq({ lowCutHz: 400, lowDb: -6, midDb: 5, midHz: 1800, highDb: -12 }),
      compressor: squeeze({
        thresholdDb: -24,
        ratio: 8,
        attackMs: 2,
        releaseMs: 80,
        makeupDb: 7,
      }),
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
      ...OFF,
      eq: eq({ lowCutHz: 30, lowDb: 1.5, midDb: -2.5, midHz: 400, highDb: 2 }),
      compressor: squeeze({
        thresholdDb: -16,
        ratio: 4,
        attackMs: 25,
        releaseMs: 90,
        makeupDb: 2,
      }),
      reverb: 0.2,
      delay: 0,
    },
  },
  {
    // Every note as loud as the last, with enough middle to be heard on a phone.
    id: 'bass',
    name: 'Bass',
    effects: {
      ...OFF,
      eq: eq({ lowCutHz: 35, lowDb: 1.5, midDb: 2, midHz: 800, highDb: -3 }),
      compressor: squeeze({
        thresholdDb: -20,
        ratio: 4,
        attackMs: 20,
        releaseMs: 150,
        makeupDb: 4,
      }),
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

const SWITCHED = ['gate', 'eq', 'deEsser', 'compressor', 'drive'] as const;

/**
 * The preset a track is set to as far as anyone can hear, or null when it is
 * nobody's but its own. For a recording, `clean` is how it is cleaned: that
 * has to fit too, where the preset has a say in it.
 */
export function presetOf(effects: TrackEffects, clean?: Clean): string | null {
  const alike = (preset: TrackEffects) =>
    effects.reverb === preset.reverb &&
    effects.delay === preset.delay &&
    SWITCHED.every((key) => {
      const [mine, its]: Group[] = [effects[key], preset[key]] as never;
      return mine!.on || its!.on ? sameGroup(mine!, its!) : true;
    });
  const cleaned = ({ clean: its }: EffectPreset) =>
    !clean || !its || !(clean.on || its.on) || sameGroup(clean, { ...clean, ...its });
  const found = EFFECT_PRESETS.find(
    (preset) => cleaned(preset) && [preset.effects, ...(preset.before ?? [])].some(alike),
  );
  return found?.id ?? null;
}

/** One of EFFECT_PRESETS, by id, for a track: its effects, and for a recording how it is cleaned. */
export function setPreset(tracks: Tracks, trackId: string, presetId: string): Tracks {
  const preset = EFFECT_PRESETS.find(({ id }) => id === presetId);
  if (!preset) return tracks;
  const changed = changeEffects(tracks, trackId, preset.effects);
  return preset.clean ? setClean(changed, trackId, preset.clean) : changed;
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
    values: squeeze({
      thresholdDb: -20,
      ratio: 2,
      attackMs: 20,
      releaseMs: 200,
      makeupDb: 2.5,
    }),
  },
  {
    id: 'even',
    name: 'Even',
    values: squeeze({ thresholdDb: -24, ratio: 4, attackMs: 8, releaseMs: 120, makeupDb: 5 }),
  },
  {
    id: 'punchy',
    name: 'Punchy',
    values: squeeze({ thresholdDb: -18, ratio: 4, attackMs: 30, releaseMs: 80, makeupDb: 3 }),
  },
  {
    id: 'squashed',
    name: 'Squashed',
    values: squeeze({ thresholdDb: -30, ratio: 12, attackMs: 1, releaseMs: 60, makeupDb: 10 }),
  },
];
