/**
 * What is done to a song once all its tracks are one: mastering and measuring
 * for a file, and finding the gain that makes it as loud as it should be. Pure,
 * and fed a part at a time, so that a worker or the page can do it.
 */
import { clamp } from '@/lib/audio-math';
import { LoudnessMeter } from './loudness';
import { MasterChain, masterDelayFrames } from './MasterChain';
import { MASTER_RANGE, type Loudness, type Master } from './types';

type Part = readonly [Float32Array, Float32Array];

/** Runs a song through its master and measures what comes out. */
export class Finisher {
  private readonly chain: MasterChain | null;
  private readonly meter: LoudnessMeter;
  private readonly delay: number;
  /** Frames at the front that are only the chain's delay. */
  private late: number;

  /** With no master, or one that is off, the song is only measured. */
  constructor(sampleRate: number, master: Master | null) {
    this.chain = master?.on ? new MasterChain(sampleRate, master) : null;
    this.meter = new LoudnessMeter(sampleRate);
    this.delay = this.chain ? masterDelayFrames(sampleRate) : 0;
    this.late = this.delay;
  }

  /** The next part, which is written over. Returns what is ready: a little less at first. */
  push(left: Float32Array, right: Float32Array): Part {
    this.chain?.run(left, right, left.length);
    const from = Math.min(this.late, left.length);
    this.late -= from;
    const part: Part = [left.subarray(from), right.subarray(from)];
    this.meter.push(part[0], part[1], part[0].length);
    return part;
  }

  /** What was still inside. */
  end(): { left: Float32Array; right: Float32Array; loudness: Loudness } {
    const [left, right] = this.push(new Float32Array(this.delay), new Float32Array(this.delay));
    return { left, right, loudness: this.meter.result() };
  }
}

export interface FoundGain {
  readonly gainDb: number;
  /** How loud the song is with it. */
  readonly loudness: Loudness;
}

/** Close enough: nobody hears a tenth. */
const CLOSE_LU = 0.1;
const MOST_GOES = 8;
/** To a tenth, as it is shown, so that what is found is what is set. Never a minus nought. */
const tenth = (db: number) => Math.round(db * 10) / 10 + 0;
/** Where turning it up by 1 dB makes it less louder than this, it is as loud as it goes: more only crushes it. */
const WORTH_LU = 0.15;

/**
 * Finds the gain that makes a song as loud as asked. The limiter takes some of
 * every gain away again, so it is tried, measured and corrected. What comes
 * before the gain is done once.
 */
export class GainFinder {
  /** Null while it is not known, and for a song that is silent. */
  found: FoundGain | null = null;
  goes = 0;
  private readonly sampleRate: number;
  private readonly master: Master;
  private readonly lufs: number;
  private readonly chain: MasterChain;
  private readonly plain: LoudnessMeter;
  private readonly parts: Part[] = [];

  constructor(sampleRate: number, master: Master, lufs: number) {
    this.sampleRate = sampleRate;
    this.master = master;
    this.lufs = lufs;
    this.chain = new MasterChain(sampleRate, master);
    this.plain = new LoudnessMeter(sampleRate);
  }

  /** The next part of the song, which is kept, and written over. */
  push(left: Float32Array, right: Float32Array): void {
    this.chain.shape(left, right, left.length);
    this.plain.push(left, right, left.length);
    this.parts.push([left, right]);
  }

  /** Does the work in small steps. Each gives how far it is, 0..1. */
  *find(): Generator<number> {
    const { min, max } = MASTER_RANGE.gainDb;
    const { lufs } = this;
    const before = this.plain.result().integrated;
    if (before === -Infinity) return;
    let gainDb = clamp(tenth(lufs - before), min, max);
    let last: FoundGain | null = null;
    while (this.goes < MOST_GOES) {
      // The first gain is often right, and the third nearly always.
      const done = 1 - 0.5 ** this.goes;
      const share = 0.5 ** (this.goes + 1);
      const loudness = yield* this.listen(gainDb, done, share);
      this.goes += 1;
      const now: FoundGain = { gainDb, loudness };
      const off = lufs - loudness.integrated;
      const gives: number = last
        ? (loudness.integrated - last.loudness.integrated) / (gainDb - last.gainDb)
        : 1;
      if (off > CLOSE_LU && gives < WORTH_LU) break;
      if (!this.found || Math.abs(off) < Math.abs(lufs - this.found.loudness.integrated)) {
        this.found = now;
      }
      if (Math.abs(off) <= CLOSE_LU) break;
      const next = clamp(tenth(gainDb + off / clamp(gives, WORTH_LU, 1)), min, max);
      if (next === gainDb) break;
      last = now;
      gainDb = next;
    }
    yield 1;
  }

  /** The song with this gain, through the limiter and measured. */
  private *listen(gainDb: number, done: number, share: number): Generator<number, Loudness> {
    const { sampleRate, master, parts } = this;
    const chain = new MasterChain(sampleRate, { ...master, gainDb });
    const meter = new LoudnessMeter(sampleRate);
    for (const [i, [left, right]] of parts.entries()) {
      const l = left.slice();
      const r = right.slice();
      chain.finish(l, r, l.length);
      meter.push(l, r, l.length);
      yield done + (share * (i + 1)) / parts.length;
    }
    return meter.result();
  }
}
