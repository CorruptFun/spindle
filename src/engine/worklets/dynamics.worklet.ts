/**
 * The processor for a track's gate, de-esser, compressor and drive: a thin
 * shell around the kernels in `engine/fx/dynamics.ts`. It turns messages into
 * settings and reports how hard the compressor is working, for the meter.
 *
 * What it works on comes in at the first input. At the second the gate
 * listens: the track before its equaliser.
 */
import {
  createDynamicsState,
  dynamicsBlock,
  setDynamics,
  type DynamicsState,
} from '../fx/dynamics';
import {
  DYNAMICS_PROCESSOR,
  SQUEEZE_INTERVAL_SEC,
  type DynamicsCommand,
  type DynamicsProcessorOptions,
  type DynamicsReady,
  type SqueezeReport,
} from '../fx/protocol';

const READY: DynamicsReady = { type: 'ready' };
/** What comes in when nothing does. Longer than any block. */
const NOTHING = new Float32Array(4096);

class DynamicsProcessor extends AudioWorkletProcessor {
  private readonly state: DynamicsState;
  private readonly meter: boolean;
  /** Filled in place and posted; posting clones it, so it is safe to reuse. */
  private readonly report: SqueezeReport = { type: 'squeeze', db: 0 };
  private readonly reportFrames = Math.round(SQUEEZE_INTERVAL_SEC * sampleRate);
  private framesSinceReport = 0;
  /** Anything has come in since the last report. */
  private heard = false;
  private alive = true;

  constructor({ processorOptions }: { processorOptions: DynamicsProcessorOptions }) {
    super();
    this.state = createDynamicsState(sampleRate, processorOptions.settings);
    this.meter = processorOptions.meter;
    this.port.onmessage = (event: MessageEvent<DynamicsCommand>) => this.handle(event.data);
    this.port.postMessage(READY);
  }

  private handle(command: DynamicsCommand): void {
    if (command.type === 'settings') {
      setDynamics(this.state, command.settings);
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
    const key = inputs[1];
    const keyLeft = key?.[0] ?? NOTHING;
    const keyRight = key?.[1] ?? keyLeft;
    dynamicsBlock(this.state, keyLeft, keyRight, inLeft, inRight, left, right, left.length);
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
    const { report } = this;
    const { compressor } = this.state;
    // In silence there is nothing to turn down, though the gain may still be on its way back.
    const db = this.heard ? compressor.most : 0;
    if (db !== 0 || report.db !== 0) {
      report.db = db;
      this.port.postMessage(report);
    }
    compressor.most = 0;
    this.heard = false;
    this.framesSinceReport = 0;
  }
}

registerProcessor(DYNAMICS_PROCESSOR, DynamicsProcessor);
