/**
 * Messages between a TrackDynamics on the main thread and its processor on
 * the audio thread. Shared by both sides, so it must stay free of DOM types.
 */
import type { TrackEffects } from './types';

const PARTS = ['gate', 'deEsser', 'compressor', 'drive'] as const;

/** Those of a track's effects that follow how loud it is. One processor does them all. */
export type Dynamics = Pick<TrackEffects, (typeof PARTS)[number]>;

export function dynamicsOf({ gate, deEsser, compressor, drive }: TrackEffects): Dynamics {
  return { gate, deEsser, compressor, drive };
}

/** Whether any of it is on. */
export function needsDynamics(settings: Dynamics): boolean {
  return PARTS.some((part) => settings[part].on);
}

export function sameDynamics(a: Dynamics, b: Dynamics): boolean {
  return PARTS.every((part) => {
    const [mine, its] = [a[part], b[part]] as unknown as Record<string, unknown>[];
    return mine === its || Object.keys(mine!).every((key) => mine![key] === its![key]);
  });
}

/** The name the processor is registered under. */
export const DYNAMICS_PROCESSOR = 'track-dynamics';

/** How often a compressor that is working says how hard. Enough for a meter to look alive. */
export const SQUEEZE_INTERVAL_SEC = 0.04;

/** What the processor is made with. */
export interface DynamicsProcessorOptions {
  readonly settings: Dynamics;
  /** False when nobody is watching, as when a file is written. */
  readonly meter: boolean;
}

export type DynamicsCommand =
  | { readonly type: 'settings'; readonly settings: Dynamics }
  /** Stop processing for good so the node can be collected. */
  | { readonly type: 'dispose' };

/** The processor exists: from now on sound that goes in comes out. */
export interface DynamicsReady {
  readonly type: 'ready';
}

/**
 * The most that the compressor took off since the last report, in dB from 0 up. Sent
 * while that is anything, and once more when it is nothing again. Not readonly:
 * the audio thread fills one preallocated report and posts it.
 */
export interface SqueezeReport {
  type: 'squeeze';
  db: number;
}

export type DynamicsEvent = DynamicsReady | SqueezeReport;
