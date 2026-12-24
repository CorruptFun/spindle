/** Messages between the page and the worker that finishes a song. One worker does one song. */
import type { FoundGain } from './finish';
import type { Loudness, Master } from './types';

export type FinishRequest =
  /** Master and measure, or only measure when there is no master. */
  | { readonly type: 'finish'; readonly sampleRate: number; readonly master: Master | null }
  /** Find the gain that makes it this loud. */
  | {
      readonly type: 'match';
      readonly sampleRate: number;
      readonly master: Master;
      readonly lufs: number;
    }
  /** The next part of the song. Answered with 'part' before the next one is sent. */
  | { readonly type: 'part'; readonly left: Float32Array; readonly right: Float32Array }
  | { readonly type: 'end' };

export type FinishReply =
  /** What came out of a part. Nothing when the song is not to be changed. */
  | {
      readonly type: 'part';
      readonly left?: Float32Array;
      readonly right?: Float32Array;
    }
  /** 0..1, of what there is to do after the last part. */
  | { readonly type: 'progress'; readonly share: number }
  | {
      readonly type: 'finished';
      readonly left: Float32Array;
      readonly right: Float32Array;
      readonly loudness: Loudness;
    }
  | { readonly type: 'matched'; readonly found: FoundGain | null }
  | { readonly type: 'failed'; readonly error: string };
