/**
 * Messages between the Microphone on the main thread and the capture processor
 * on the audio thread. Shared by both sides, so it must stay free of DOM types.
 */

/** The name the capture processor is registered under. */
export const CAPTURE_PROCESSOR = 'capture';

/** How much sound is handed over at a time. */
export const CHUNK_SEC = 0.25;

/** How long the processor must run without a miss before it says that it is ready. */
export const STEADY_SEC = 0.03;

/** `capture` numbers each stretch of listening, so a late chunk cannot join the next one. */
export type CaptureCommand =
  | { readonly type: 'start'; readonly capture: number }
  /** Hand over what is left, then say 'stopped'. */
  | { readonly type: 'stop' }
  /** Stop processing for good so the node can be collected. */
  | { readonly type: 'dispose' };

/**
 * What was heard. Not readonly: the audio thread fills one preallocated message
 * and posts it, which copies it.
 */
export interface CaptureChunkMessage {
  type: 'chunk';
  capture: number;
  /** The context's clock, in frames, at the first sample. */
  startFrame: number;
  /** How many of `samples` are filled. All of them, except in the last chunk. */
  frames: number;
  samples: Float32Array<ArrayBuffer>;
}

export interface CaptureStoppedMessage {
  readonly type: 'stopped';
  readonly capture: number;
}

/** The processor runs steadily: a capture started from now on misses nothing. Sent once. */
export interface CaptureReadyMessage {
  readonly type: 'ready';
}

export type CaptureMessage = CaptureChunkMessage | CaptureStoppedMessage | CaptureReadyMessage;
