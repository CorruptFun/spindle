/**
 * The capture processor: collects what comes in and hands it to the main thread
 * a chunk at a time, stamped with when it arrived. Its output is silence, there
 * only because browsers run a node reliably when it leads somewhere.
 */
import {
  CAPTURE_PROCESSOR,
  CHUNK_SEC,
  STEADY_SEC,
  type CaptureChunkMessage,
  type CaptureCommand,
  type CaptureReadyMessage,
  type CaptureStoppedMessage,
} from '../recorder/protocol';

const READY: CaptureReadyMessage = { type: 'ready' };

class CaptureProcessor extends AudioWorkletProcessor {
  /** Filled in place and posted; posting clones it, so it is safe to reuse. */
  private readonly chunk: CaptureChunkMessage = {
    type: 'chunk',
    capture: 0,
    startFrame: 0,
    frames: 0,
    samples: new Float32Array(Math.round(CHUNK_SEC * sampleRate)),
  };
  private capturing = false;
  /** This capture has its first sample. */
  private started = false;
  /** Where the next block should begin, -1 before the first. */
  private nextFrame = -1;
  private steadyFrames = 0;
  private ready = false;
  private alive = true;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<CaptureCommand>) => this.handle(event.data);
  }

  private handle(command: CaptureCommand): void {
    switch (command.type) {
      case 'start':
        this.finish();
        this.chunk.capture = command.capture;
        this.capturing = true;
        this.started = false;
        break;
      case 'stop':
        this.finish();
        break;
      case 'dispose':
        this.capturing = false;
        this.alive = false;
        this.port.onmessage = null;
        break;
    }
  }

  private finish(): void {
    if (!this.capturing) return;
    this.capturing = false;
    this.flush();
    const stopped: CaptureStoppedMessage = { type: 'stopped', capture: this.chunk.capture };
    this.port.postMessage(stopped);
  }

  private flush(): void {
    if (this.chunk.frames === 0) return;
    this.port.postMessage(this.chunk);
    this.chunk.frames = 0;
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (!this.alive) return false;
    const input = inputs[0]?.[0];
    // An input that has gone quiet can arrive as no samples at all. The time still passed.
    const length = input?.length ?? outputs[0]?.[0]?.length ?? 128;
    // Chrome can say the same time for two blocks in a row and put it right with the third. The
    // blocks themselves are whole, so this one begins no earlier than where the last one ended.
    const frame = Math.max(currentFrame, this.nextFrame);
    // A browser can leave blocks out, Chrome for one just after a node is made.
    const missed = this.nextFrame < 0 ? 0 : frame - this.nextFrame;
    this.nextFrame = frame + length;
    if (!this.ready) this.settle(missed, length);
    if (this.capturing) {
      // Silence in place of what was missed, or everything after it would be early. Not before
      // the first sample: a capture begins when it begins.
      if (this.started) for (let i = missed; i > 0; i--) this.add(0, frame - i);
      this.started = true;
      for (let i = 0; i < length; i++) this.add(input?.[i] ?? 0, frame + i);
    }
    return true;
  }

  private add(sample: number, frame: number): void {
    const chunk = this.chunk;
    if (chunk.frames === 0) chunk.startFrame = frame;
    chunk.samples[chunk.frames] = sample;
    chunk.frames += 1;
    if (chunk.frames === chunk.samples.length) this.flush();
  }

  /** Say so once blocks have come without a miss for a little while. */
  private settle(missed: number, length: number): void {
    this.steadyFrames = missed > 0 ? 0 : this.steadyFrames + length;
    if (this.steadyFrames < STEADY_SEC * sampleRate) return;
    this.ready = true;
    this.port.postMessage(READY);
  }
}

registerProcessor(CAPTURE_PROCESSOR, CaptureProcessor);
