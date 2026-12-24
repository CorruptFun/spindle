import { detectPitch, type PitchTrack } from './pitch';
import { tuneVoice, type TuneSettings } from './tune';

/** The two long jobs, as plain data that can be sent to a worker. */
export type VoiceJob =
  | {
      readonly kind: 'listen';
      readonly channels: readonly [Float32Array];
      readonly sampleRate: number;
    }
  | {
      readonly kind: 'tune';
      readonly channels: readonly Float32Array[];
      readonly sampleRate: number;
      readonly pitch: PitchTrack;
      readonly settings: TuneSettings;
    };

export type VoiceResult = PitchTrack | Float32Array[];

export function doVoiceJob(job: VoiceJob): VoiceResult {
  if (job.kind === 'listen') return detectPitch(job.channels[0], job.sampleRate);
  return tuneVoice(job.channels, job.sampleRate, job.pitch, job.settings);
}

/** What can be moved to another thread rather than copied. */
export function buffersOf(result: VoiceResult): ArrayBuffer[] {
  const arrays = Array.isArray(result) ? result : [result.hz, result.level];
  return arrays.map((array) => array.buffer as ArrayBuffer);
}
