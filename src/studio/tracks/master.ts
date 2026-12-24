/** Changing what is done to a whole song at the end, and settings worth starting from. */
import type { Compressor, Equaliser } from '@/engine/fx/types';
import { COMPRESSOR_RANGE } from '@/engine/fx/types';
import {
  BAND_RANGE,
  BANDS_RANGE,
  MASTER_RANGE,
  NO_MASTER,
  type Master,
  type MasterBand,
  type MasterBands,
} from '@/engine/master/types';
import { changeEq, changeGroup, sameGroup, turned } from './effects';

const BANDS = ['low', 'mid', 'high'] as const;
type BandName = (typeof BANDS)[number];

export type BandsChange = Partial<Omit<MasterBands, BandName>> & {
  readonly [name in BandName]?: Partial<MasterBand>;
};

export interface MasterChange extends Partial<Omit<Master, 'eq' | 'bands' | 'compressor'>> {
  readonly eq?: Partial<Equaliser>;
  readonly bands?: BandsChange;
  readonly compressor?: Partial<Compressor>;
}

function changeBand(was: MasterBand, change: Partial<MasterBand> | undefined): MasterBand {
  if (!change) return was;
  const next: MasterBand = {
    thresholdDb: turned(was.thresholdDb, change.thresholdDb, BAND_RANGE.thresholdDb),
    ratio: turned(was.ratio, change.ratio, BAND_RANGE.ratio),
    gainDb: turned(was.gainDb, change.gainDb, BAND_RANGE.gainDb),
  };
  return same(was, next) ? was : next;
}

function changeBands(was: MasterBands, change: BandsChange | undefined): MasterBands {
  if (!change) return was;
  const knob = (key: keyof typeof BANDS_RANGE) => turned(was[key], change[key], BANDS_RANGE[key]);
  const next: MasterBands = {
    on: change.on ?? was.on,
    lowHz: knob('lowHz'),
    highHz: knob('highHz'),
    attackMs: knob('attackMs'),
    releaseMs: knob('releaseMs'),
    low: changeBand(was.low, change.low),
    mid: changeBand(was.mid, change.mid),
    high: changeBand(was.high, change.high),
  };
  return same(was, next) ? was : next;
}

function same<T extends object>(a: T, b: T): boolean {
  return (Object.keys(a) as (keyof T)[]).every((key) => a[key] === b[key]);
}

/** A master with some of its knobs turned. The very same one when that changes nothing. */
export function changeMaster(was: Master, change: MasterChange): Master {
  const knob = (key: keyof typeof MASTER_RANGE) => turned(was[key], change[key], MASTER_RANGE[key]);
  const next: Master = {
    on: change.on ?? was.on,
    eq: changeEq(was.eq, change.eq),
    bands: changeBands(was.bands, change.bands),
    compressor: changeGroup(was.compressor, change.compressor, COMPRESSOR_RANGE),
    drive: knob('drive'),
    width: knob('width'),
    gainDb: knob('gainDb'),
    ceilingDb: knob('ceilingDb'),
  };
  return same(was, next) ? was : next;
}

/** Everything about a master that is a matter of taste. How loud it is, is another question. */
export type MasterStyleSettings = Omit<Master, 'on' | 'gainDb' | 'ceilingDb'>;

export interface MasterStyle {
  readonly id: string;
  /** Plain words for what it sounds like. */
  readonly name: string;
  readonly settings: MasterStyleSettings;
}

const eq = (values: Partial<Equaliser>): Equaliser => ({ ...NO_MASTER.eq, on: true, ...values });
const squeeze = (values: Partial<Compressor>): Compressor => ({
  ...NO_MASTER.compressor,
  on: true,
  ...values,
});
const bands = (values: Partial<MasterBands>): MasterBands => ({
  ...NO_MASTER.bands,
  on: true,
  ...values,
});

/**
 * One tap each. They change what a song sounds like and hardly how loud it is,
 * so that the ear can compare them.
 */
export const MASTER_STYLES: readonly MasterStyle[] = [
  {
    // As it was mixed: what nobody hears is taken out, and the loud parts are held very gently.
    id: 'natural',
    name: 'Natural',
    settings: {
      eq: eq({ lowCutHz: 25 }),
      bands: NO_MASTER.bands,
      compressor: squeeze({ thresholdDb: -16, ratio: 1.5, makeupDb: 1.2, kneeDb: 12 }),
      drive: 0,
      width: 1,
    },
  },
  {
    // Fuller below, softer above, and a little of what tape does.
    id: 'warm',
    name: 'Warm',
    settings: {
      eq: eq({ lowCutHz: 25, lowDb: 1.5, midDb: -1, midHz: 3000, highDb: -1.5 }),
      bands: NO_MASTER.bands,
      compressor: squeeze({
        thresholdDb: -18,
        ratio: 1.8,
        attackMs: 30,
        releaseMs: 250,
        makeupDb: 1.6,
      }),
      drive: 0.35,
      width: 1,
    },
  },
  {
    // Air and room: the highs held so that they shine and do not hiss, and the sides a little wider.
    id: 'bright',
    name: 'Bright',
    settings: {
      eq: eq({ lowCutHz: 30, bodyDb: -1.5, bodyHz: 300, midDb: 1, midHz: 4000, highDb: 2.5 }),
      bands: bands({
        low: { thresholdDb: -20, ratio: 1.5, gainDb: 0 },
        mid: { thresholdDb: -20, ratio: 1.5, gainDb: 0.5 },
        high: { thresholdDb: -28, ratio: 2, gainDb: 1 },
      }),
      compressor: squeeze({ thresholdDb: -14, ratio: 1.5, makeupDb: 1.7 }),
      drive: 0,
      width: 1.2,
    },
  },
  {
    // The lows held firmly by themselves, and an attack slow enough to let every hit through.
    id: 'punchy',
    name: 'Punchy',
    settings: {
      eq: eq({ lowCutHz: 30, lowDb: 1.5, bodyDb: -1.5, bodyHz: 300, midDb: 0.5, highDb: 1 }),
      bands: bands({
        attackMs: 25,
        releaseMs: 100,
        low: { thresholdDb: -20, ratio: 3, gainDb: 1.5 },
        mid: { thresholdDb: -20, ratio: 2, gainDb: 1 },
        high: { thresholdDb: -26, ratio: 2, gainDb: 1 },
      }),
      compressor: squeeze({
        thresholdDb: -14,
        ratio: 2,
        attackMs: 40,
        releaseMs: 90,
        makeupDb: 0.5,
      }),
      drive: 0.15,
      width: 1.1,
    },
  },
];

export interface LoudnessTarget {
  readonly id: string;
  readonly name: string;
  readonly lufs: number;
}

export const LOUDNESS_TARGETS: readonly LoudnessTarget[] = [
  // What the streaming services turn every song down to.
  { id: 'streaming', name: 'Streaming', lufs: -14 },
  { id: 'loud', name: 'Loud', lufs: -9 },
];

/** One of MASTER_STYLES, by id. How loud the song is made stays as it was. */
export function withStyle(master: Master, styleId: string): Master {
  const style = MASTER_STYLES.find(({ id }) => id === styleId);
  return style ? changeMaster(master, { ...style.settings, on: true }) : master;
}

/** What is switched off is not heard, whatever it is set to. */
function sameSound(a: MasterStyleSettings, b: MasterStyleSettings): boolean {
  const group = <G extends { readonly on: boolean }>(mine: G, its: G, alike: typeof sameGroup) =>
    mine.on || its.on ? alike(mine, its) : true;
  return (
    a.drive === b.drive &&
    a.width === b.width &&
    group(a.eq, b.eq, sameGroup) &&
    group(a.compressor, b.compressor, sameGroup) &&
    (a.bands.on || b.bands.on ? sameBands(a.bands, b.bands) : true)
  );
}

function sameBands(a: MasterBands, b: MasterBands): boolean {
  return (
    same({ ...a, low: 0, mid: 0, high: 0 }, { ...b, low: 0, mid: 0, high: 0 }) &&
    BANDS.every((name) => same(a[name], b[name]))
  );
}

/** The style a song is mastered in as far as anyone can hear, or null when it is nobody's but its own. */
export function styleOf(master: Master): string | null {
  return MASTER_STYLES.find(({ settings }) => sameSound(master, settings))?.id ?? null;
}
