/**
 * The compressor processor: a thin shell around the kernel in
 * `engine/fx/compressor.ts`. It turns messages into settings and reports how
 * hard the compressor is working, for the meter.
 */
import {
  compressBlock,
  createCompressorState,
  setCompressor,
  type CompressorState,
} from '../fx/compressor';
import {
  COMPRESSOR_PROCESSOR,
  SQUEEZE_INTERVAL_SEC,
  type CompressorCommand,
  type CompressorProcessorOptions,
  type CompressorReady,
  type SqueezeReport,
} from '../fx/protocol';

const READY: CompressorReady = { type: 'ready' };
/** What comes in when nothing does. Longer than any block. */
const NOTHING = new Float32Array(4096);

class CompressorProcessor extends AudioWorkletProcessor {
  private readonly state: CompressorState;
  private readonly meter: boolean;
  /** Filled in place and posted; posting clones it, so it is safe to reuse. */
  private readonly report: SqueezeReport = { type: 'squeeze', db: 0 };
  private readonly reportFrames = Math.round(SQUEEZE_INTERVAL_SEC * sampleRate);
  private framesSinceReport = 0;
  /** Anything has come in since the last report. */
  private heard = false;
  private alive = true;

  constructor({ processorOptions }: { processorOptions: CompressorProcessorOptions }) {
    super();
    this.state = createCompressorState(sampleRate, processorOptions.settings);
    this.meter = processorOptions.meter;
    this.port.onmessage = (event: MessageEvent<CompressorCommand>) => this.handle(event.data);
    this.port.postMessage(READY);
  }

  private handle(command: CompressorCommand): void {
    if (command.type === 'settings') {
      setCompressor(this.state, command.settings);
    } else {
      this.alive = false;
      this.port.onmessage = null;
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (!this.alive) return false;
    const output = outputs[0];
    const left = output?.[0];
    if (left === undefined) return true;
    const right = output?.[1] ?? left;
    // An input that has gone quiet can arrive as no samples at all.
    const input = inputs[0];
    const inLeft = input?.[0] ?? NOTHING;
    const inRight = input?.[1] ?? inLeft;
    compressBlock(this.state, inLeft, inRight, left, right, left.length);
    if (this.meter) this.measure(inLeft, inRight, left.length);
    return true;
  }

  private measure(left: Float32Array, right: Float32Array, frames: number): void {
    if (!this.heard && left !== NOTHING) {
      for (let i = 0; i < frames; i++) {
        if (left[i] === 0 && right[i] === 0) continue;
        this.heard = true;
        break;
      }
    }
    this.framesSinceReport += frames;
    if (this.framesSinceReport < this.reportFrames) return;
    const { state, report } = this;
    // In silence there is nothing to turn down, though the gain may still be on its way back.
    const db = this.heard ? state.most : 0;
    if (db !== 0 || report.db !== 0) {
      report.db = db;
      this.port.postMessage(report);
    }
    state.most = 0;
    this.heard = false;
    this.framesSinceReport = 0;
  }
}

registerProcessor(COMPRESSOR_PROCESSOR, CompressorProcessor);
