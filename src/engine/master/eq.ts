/**
 * The equaliser of a whole song: the same five shapes a track's has, as a
 * kernel. A band that changes nothing is left out, so with none the sound
 * passes as it is, to the bit.
 */
import { clamp } from '@/lib/audio-math';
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
} from '../fx/types';
import { Glide, PIECE, StereoFilter, tuned } from './filter';

type Shape = 'lowCut' | 'low' | 'bell' | 'high';

/** One over the Q of a filter without a bump. */
const NO_BUMP = Math.SQRT2;

class Band {
  private readonly shape: Shape;
  private readonly sampleRate: number;
  private readonly k: number;
  private readonly filter = new StereoFilter();
  /** In octaves, so that it moves evenly. */
  private readonly pitch: Glide;
  /** In dB. For the low cut, how much of it is heard: 0 or 1. */
  private readonly amount: Glide;
  private asleep = true;

  constructor(shape: Shape, sampleRate: number, k = NO_BUMP) {
    this.shape = shape;
    this.sampleRate = sampleRate;
    this.k = k;
    this.pitch = new Glide(0, sampleRate);
    this.amount = new Glide(0, sampleRate);
  }

  set(hz: number, amount: number): void {
    // On its way out a low cut stays where it is.
    if (hz > 0) this.pitch.set(Math.log2(hz));
    this.amount.set(amount);
  }

  /** Nothing has been heard yet: be as it was set. */
  begin(): void {
    this.amount.jump();
    this.wake();
  }

  run(left: Float32Array, right: Float32Array, from: number, frames: number): void {
    this.amount.step();
    if (this.amount.rests(0)) {
      this.asleep = true;
      return;
    }
    if (this.asleep) this.wake();
    this.pitch.step();
    if (!this.pitch.still || !this.amount.still) this.tune(this.amount.now);
    this.filter.run(left, right, from, frames);
  }

  /** Come in from where it changes nothing. */
  private wake(): void {
    this.asleep = false;
    this.pitch.jump();
    this.tune(this.amount.was);
    this.filter.restart();
  }

  private tune(amount: number): void {
    const { shape, k, filter } = this;
    const g = tuned(2 ** this.pitch.now, this.sampleRate);
    const a = 10 ** (amount / 40);
    if (shape === 'lowCut') filter.shape(g, k, 1, -k * amount, -amount);
    else if (shape === 'low') filter.shape(g / Math.sqrt(a), k, 1, k * (a - 1), a * a - 1);
    else if (shape === 'high') {
      filter.shape(g * Math.sqrt(a), k, a * a, k * (1 - a) * a, 1 - a * a);
    } else filter.shape(g, k / a, 1, (k / a) * (a * a - 1), 0);
  }
}

export class MasterEq {
  private readonly lowCut: Band;
  private readonly low: Band;
  private readonly body: Band;
  private readonly mid: Band;
  private readonly high: Band;
  private readonly bands: readonly Band[];

  constructor(sampleRate: number, settings: Equaliser) {
    this.lowCut = new Band('lowCut', sampleRate);
    this.low = new Band('low', sampleRate);
    this.body = new Band('bell', sampleRate, 1 / EQ_BODY_Q);
    this.mid = new Band('bell', sampleRate, 1 / EQ_MID_Q);
    this.high = new Band('high', sampleRate);
    this.bands = [this.lowCut, this.low, this.body, this.mid, this.high];
    this.set(settings);
    for (const band of this.bands) band.begin();
  }

  set({ on, lowCutHz, lowDb, bodyDb, bodyHz, midDb, midHz, highDb }: Equaliser): void {
    const db = (value: number) => (on ? clamp(value, -EQ_DB, EQ_DB) : 0);
    const within = (hz: number, { min, max }: { readonly min: number; readonly max: number }) =>
      clamp(hz, min, max);
    const cuts = on && lowCutHz > 0;
    this.lowCut.set(cuts ? within(lowCutHz, EQ_LOW_CUT_HZ) : 0, cuts ? 1 : 0);
    this.low.set(EQ_LOW_HZ, db(lowDb));
    this.body.set(within(bodyHz, EQ_BODY_HZ), db(bodyDb));
    this.mid.set(within(midHz, EQ_MID_HZ), db(midDb));
    this.high.set(EQ_HIGH_HZ, db(highDb));
  }

  /** In place. */
  run(left: Float32Array, right: Float32Array, frames: number): void {
    for (let at = 0; at < frames; at += PIECE) {
      const size = Math.min(PIECE, frames - at);
      for (const band of this.bands) band.run(left, right, at, size);
    }
  }
}
