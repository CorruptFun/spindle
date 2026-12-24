/** Why the microphone could not be opened, or was lost. */
export type MicrophoneProblem = 'refused' | 'missing' | 'busy' | 'unsupported' | 'lost';

export class MicrophoneError extends Error {
  readonly problem: MicrophoneProblem;
  constructor(problem: MicrophoneProblem) {
    super(`Microphone: ${problem}`);
    this.problem = problem;
  }
}

export interface InputDevice {
  readonly id: string;
  readonly name: string;
}

/** A piece of what the microphone heard. Mono, in order, with no gaps. The receiver owns the samples. */
export interface CaptureChunk {
  /** The audio context's clock, in frames, when the first sample arrived. */
  readonly startFrame: number;
  readonly samples: Float32Array<ArrayBuffer>;
}

export interface MicrophoneControl {
  /** Ask for the microphone (the browser may ask the person). Rejects with MicrophoneError. Opening another device closes the first. */
  open(deviceId?: string): Promise<void>;
  /** Let go of the microphone, so the browser's "recording" sign goes out. */
  close(): void;
  readonly isOpen: boolean;
  /** The input in use, '' when closed. */
  readonly deviceId: string;

  /** Begin handing over what is heard, in chunks of about a quarter of a second. */
  startCapture(onChunk: (chunk: CaptureChunk) => void): void;
  /** Resolves once the last partial chunk has been handed over. */
  stopCapture(): Promise<void>;

  /** Peak level just now, 0..1. For a meter: call every frame. */
  level(): number;
  /** Hear yourself: 0 is off, 1 is full. */
  setMonitor(level: number): void;
  /** Inputs the browser lists. Their names are only known once the microphone has been allowed. */
  devices(): Promise<InputDevice[]>;
  /** What the browser reports sound takes to go out of the speaker and come back in, in seconds. */
  reportedRoundTripSec(): number;
  /**
   * Play clicks through the speaker, listen for them, and measure that round
   * trip. Null when they could not be heard clearly. Must be open and not capturing.
   */
  measureRoundTripSec(): Promise<number | null>;

  /** The input was unplugged, or taken away by the system. It is closed by then. */
  onLost: (() => void) | null;
  /** Headphones or speakers have come or gone, where the browser tells: hearing yourself may howl from here on. */
  onOutputsChange: (() => void) | null;
  dispose(): void;
}
