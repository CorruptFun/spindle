/**
 * Messages between a TrackCompressor on the main thread and its processor on
 * the audio thread. Shared by both sides, so it must stay free of DOM types.
 */
import type { Compressor } from './types';

/** The name the compressor processor is registered under. */
export const COMPRESSOR_PROCESSOR = 'track-compressor';

/** How often a compressor that is working says how hard. Enough for a meter to look alive. */
export const SQUEEZE_INTERVAL_SEC = 0.04;

/** What the processor is made with. */
export interface CompressorProcessorOptions {
  readonly settings: Compressor;
  /** False when nobody is watching, as when a file is written. */
  readonly meter: boolean;
}

export type CompressorCommand =
  | { readonly type: 'settings'; readonly settings: Compressor }
  /** Stop processing for good so the node can be collected. */
  | { readonly type: 'dispose' };

/** The processor exists: from now on sound that goes in comes out. */
export interface CompressorReady {
  readonly type: 'ready';
}

/**
 * The most that was taken off since the last report, in dB from 0 up. Sent
 * while that is anything, and once more when it is nothing again. Not readonly:
 * the audio thread fills one preallocated report and posts it.
 */
export interface SqueezeReport {
  type: 'squeeze';
  db: number;
}

export type CompressorEvent = CompressorReady | SqueezeReport;
