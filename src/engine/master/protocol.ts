/**
 * Messages between the master bus on the main thread and its processor on the
 * audio thread. Shared by both sides, so it must stay free of DOM types.
 */
import type { Master } from './types';

/** The name the processor is registered under. */
export const MASTER_PROCESSOR = 'song-master';

/** How often it says how loud the song is and how much is taken off. */
export const MASTER_REPORT_SEC = 0.05;

export interface MasterProcessorOptions {
  readonly settings: Master;
}

export type MasterCommand =
  | { readonly type: 'settings'; readonly settings: Master }
  /** Stop processing for good so the node can be collected. */
  | { readonly type: 'dispose' };

/** The processor exists: from now on sound that goes in comes out. */
export interface MasterReady {
  readonly type: 'ready';
}

/** Not readonly: the audio thread fills one preallocated report and posts it. See MasterMeter. */
export interface MasterReport {
  type: 'report';
  shortTerm: number;
  limiting: number;
}

export type MasterEvent = MasterReady | MasterReport;
