/**
 * Mastering: all of it, in the order the song goes through. A kernel without
 * Web Audio, so that what is heard live and what is written to a file are made
 * by the same lines. Nothing is allocated while it runs.
 *
 * What is switched off, or turned to where it does nothing, is left out. With
 * nothing turned at all the song comes out as it went in, to the bit, only
 * `masterDelayFrames` later: the limiter hears it that long before it lets it go.
 */
import { clamp, dbToGain } from '@/lib/audio-math';
import {
  compressBlock,
  compressorIsIdle,
  createCompressorState,
  setCompressor,
  type CompressorState,
} from '../fx/compressor';
import { createDriveState, driveBlock, driveIsIdle, setDrive, type DriveState } from '../fx/drive';
import type { Compressor } from '../fx/types';
import { ThreeBands } from './bands';
import { MasterEq } from './eq';
import { Glide, PIECE } from './filter';
import { Limiter, limiterDelayFrames } from './limiter';
import { BANDS_RANGE, MASTER_RANGE, type Master, type MasterBands } from './types';
import { Width } from './width';

/** All the way up on a whole song is as far as this on a single track: many sounds at once growl sooner. */
const MOST_DRIVE = 0.6;
/** A sample this large is a fault somewhere, not sound. */
const NOT_SOUND = 1e6;

/** How much later the song comes out than it went in. The same whatever is switched on. */
export function masterDelayFrames(sampleRate: number): number {
  return limiterDelayFrames(sampleRate);
}

export class MasterChain {
  private readonly eq: MasterEq;
  private readonly bands: ThreeBands;
  private readonly compressor: CompressorState;
  private readonly drive: DriveState;
  private readonly width: Width;
  private readonly gain: Glide;
  private readonly limiter: Limiter;

  constructor(sampleRate: number, settings: Master) {
    const { eq, bands, compressor, drive, width, gainDb, ceilingDb } = tidy(settings);
    this.eq = new MasterEq(sampleRate, eq);
    this.bands = new ThreeBands(sampleRate, bands);
    this.compressor = createCompressorState(sampleRate, orIdle(compressor));
    this.drive = createDriveState(sampleRate, drive * MOST_DRIVE);
    this.width = new Width(sampleRate, width, bands.lowHz);
    this.gain = new Glide(dbToGain(gainDb), sampleRate, 1e-6);
    this.limiter = new Limiter(sampleRate, ceilingDb);
  }

  /** The change is gradual. `on` is not looked at: a master that is off has no chain. */
  set(settings: Master): void {
    const { eq, bands, compressor, drive, width, gainDb, ceilingDb } = tidy(settings);
    this.eq.set(eq);
    this.bands.set(bands);
    setCompressor(this.compressor, orIdle(compressor));
    setDrive(this.drive, drive * MOST_DRIVE);
    this.width.set(width, bands.lowHz);
    this.gain.set(dbToGain(gainDb));
    this.limiter.setCeiling(ceilingDb);
  }

  /** In place. */
  run(left: Float32Array, right: Float32Array, frames: number): void {
    this.shape(left, right, frames);
    this.finish(left, right, frames);
  }

  /** Everything ahead of the gain. By itself, to try many gains on the same sound. */
  shape(left: Float32Array, right: Float32Array, frames: number): void {
    for (let i = 0; i < frames; i += 1) {
      if (!(Math.abs(left[i]!) < NOT_SOUND)) left[i] = 0;
      if (!(Math.abs(right[i]!) < NOT_SOUND)) right[i] = 0;
    }
    this.eq.run(left, right, frames);
    this.bands.run(left, right, frames);
    if (!compressorIsIdle(this.compressor)) {
      compressBlock(this.compressor, left, right, left, right, frames);
    }
    if (!driveIsIdle(this.drive)) driveBlock(this.drive, left, right, left, right, frames);
    this.width.run(left, right, frames);
  }

  /** The gain and the limiter. All of the delay is here. */
  finish(left: Float32Array, right: Float32Array, frames: number): void {
    for (let at = 0; at < frames; at += PIECE) {
      const end = Math.min(frames, at + PIECE);
      this.gain.step();
      if (this.gain.rests(1)) continue;
      let gain = this.gain.was;
      const step = (this.gain.now - gain) / (end - at);
      for (let i = at; i < end; i += 1) {
        gain += step;
        left[i] = left[i]! * gain;
        right[i] = right[i]! * gain;
      }
    }
    this.limiter.run(left, right, frames);
  }

  /** The most the limiter has taken off since this was last asked, in dB from 0 up. */
  takeLimiting(): number {
    const { most } = this.limiter;
    this.limiter.most = 0;
    return most;
  }
}

/** Not a number counts as `otherwise`. */
function within(
  value: number,
  { min, max }: { readonly min: number; readonly max: number },
  otherwise: number,
): number {
  return Number.isNaN(value) ? otherwise : clamp(value, min, max);
}

/** The knobs that have no kernel of their own to keep them where they can go. */
function tidy(settings: Master): Master {
  const { bands, drive, width, gainDb, ceilingDb } = settings;
  const tidyBands: MasterBands = {
    ...bands,
    lowHz: within(bands.lowHz, BANDS_RANGE.lowHz, BANDS_RANGE.lowHz.min),
    highHz: within(bands.highHz, BANDS_RANGE.highHz, BANDS_RANGE.highHz.max),
  };
  return {
    ...settings,
    bands: tidyBands,
    drive: within(drive, MASTER_RANGE.drive, 0),
    width: within(width, MASTER_RANGE.width, 1),
    gainDb: within(gainDb, MASTER_RANGE.gainDb, 0),
    ceilingDb: within(ceilingDb, MASTER_RANGE.ceilingDb, -1),
  };
}

/** Off is none of it mixed in: it goes without a click, and after that costs nothing. */
function orIdle(compressor: Compressor): Compressor {
  return compressor.on ? compressor : { ...compressor, mix: 0 };
}
