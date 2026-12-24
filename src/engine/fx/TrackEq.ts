import { clamp } from '@/lib/audio-math';
import { isFresh, Switch } from './Switch';
import {
  EQ_BODY_HZ,
  EQ_BODY_Q,
  EQ_DB,
  EQ_HIGH_HZ,
  EQ_LOW_CUT_HZ,
  EQ_LOW_HZ,
  EQ_MID_HZ,
  EQ_MID_Q,
  type Equaliser,
} from './types';

/** For a low cut the browser takes Q in dB. This is as steep as it gets without a bump. */
const NO_BUMP_DB = 20 * Math.log10(Math.SQRT1_2);
/** Same smoothing as the mixer's faders. */
const SMOOTHING_SECONDS = 0.008;

/** In the order the sound goes through them. */
const BANDS = ['lowCut', 'low', 'body', 'mid', 'high'] as const;
type Band = (typeof BANDS)[number];

/** Which filters it takes. A filter costs the same whether or not it changes anything. */
function bandsOf({ on, lowCutHz, lowDb, bodyDb, midDb, highDb }: Equaliser): Band[] {
  const used = {
    lowCut: lowCutHz > 0,
    low: lowDb !== 0,
    body: bodyDb !== 0,
    mid: midDb !== 0,
    high: highDb !== 0,
  };
  return on ? BANDS.filter((band) => used[band]) : [];
}

/** Whether it would change anything at all. */
export function eqIsHeard(eq: Equaliser): boolean {
  return bandsOf(eq).length > 0;
}

/**
 * A track's equaliser, between `input` and `output`: a low cut, two shelves
 * and two bells, the browser's own filters. Only those that do something are
 * there, and with none the sound passes as it is, to the bit.
 */
export class TrackEq {
  private readonly context: BaseAudioContext;
  private readonly input: AudioNode;
  private readonly heard: Switch;
  private filters = new Map<Band, BiquadFilterNode>();
  private readonly wanted = new Map<AudioParam, number>();

  constructor(context: BaseAudioContext, input: AudioNode, output: AudioNode) {
    this.context = context;
    this.input = input;
    this.heard = new Switch(context, output);
    this.heard.to(input);
  }

  set(eq: Equaliser): void {
    const bands = bandsOf(eq);
    const { filters } = this;
    // A shelf or a bell at 0 dB changes nothing and may stay while it is being played with. A low
    // cut turned down to nothing would leave behind whatever slow swing it was taking away.
    const fits =
      bands.length > 0 &&
      bands.every((band) => filters.has(band)) &&
      (!filters.has('lowCut') || bands.includes('lowCut'));
    if (fits) this.tune(eq);
    else if (bands.length > 0 || filters.size > 0) this.rebuild(eq, bands);
  }

  dispose(): void {
    this.heard.dispose();
    for (const filter of this.filters.values()) filter.disconnect();
    this.filters.clear();
  }

  /** Other filters, ready with the new settings, and faded across to. */
  private rebuild(eq: Equaliser, bands: readonly Band[]): void {
    const { context, input } = this;
    const old = [...this.filters.values()];
    this.filters = new Map(bands.map((band) => [band, context.createBiquadFilter()]));
    this.wanted.clear();
    let last = input;
    for (const [band, filter] of this.filters) {
      filter.type = TYPES[band];
      if (band === 'lowCut') filter.Q.value = NO_BUMP_DB;
      if (band === 'body') filter.Q.value = EQ_BODY_Q;
      if (band === 'mid') filter.Q.value = EQ_MID_Q;
      for (const [param, value] of valuesOf(band, filter, eq)) {
        param.value = value;
        this.wanted.set(param, value);
      }
      last = last.connect(filter);
    }
    this.heard.to(last, () => {
      const [first] = old;
      if (first) input.disconnect(first);
      for (const filter of old) filter.disconnect();
    });
  }

  private tune(eq: Equaliser): void {
    for (const [band, filter] of this.filters) {
      for (const [param, value] of valuesOf(band, filter, eq)) {
        if (this.wanted.get(param) === value) continue;
        this.wanted.set(param, value);
        if (isFresh(this.context)) param.value = value;
        else param.setTargetAtTime(value, this.context.currentTime, SMOOTHING_SECONDS);
      }
    }
  }
}

const TYPES: Readonly<Record<Band, BiquadFilterType>> = {
  lowCut: 'highpass',
  low: 'lowshelf',
  body: 'peaking',
  mid: 'peaking',
  high: 'highshelf',
};

function valuesOf(
  band: Band,
  { frequency, gain }: BiquadFilterNode,
  eq: Equaliser,
): [AudioParam, number][] {
  const db = (value: number) => clamp(value, -EQ_DB, EQ_DB);
  switch (band) {
    case 'lowCut':
      return [[frequency, clamp(eq.lowCutHz, EQ_LOW_CUT_HZ.min, EQ_LOW_CUT_HZ.max)]];
    case 'low':
      return [
        [frequency, EQ_LOW_HZ],
        [gain, db(eq.lowDb)],
      ];
    case 'body':
      return [
        [frequency, clamp(eq.bodyHz, EQ_BODY_HZ.min, EQ_BODY_HZ.max)],
        [gain, db(eq.bodyDb)],
      ];
    case 'mid':
      return [
        [frequency, clamp(eq.midHz, EQ_MID_HZ.min, EQ_MID_HZ.max)],
        [gain, db(eq.midDb)],
      ];
    case 'high':
      return [
        [frequency, EQ_HIGH_HZ],
        [gain, db(eq.highDb)],
      ];
  }
}
