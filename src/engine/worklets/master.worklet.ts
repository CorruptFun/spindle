/**
 * The mastering processor: a thin shell around `engine/master/MasterChain.ts`,
 * the same kernel that writes files. It turns messages into settings and
 * reports how loud the song is.
 */
import { ShortTermMeter } from '../master/loudness';
import { MasterChain } from '../master/MasterChain';
import {
  MASTER_PROCESSOR,
  MASTER_REPORT_SEC,
  type MasterCommand,
  type MasterProcessorOptions,
  type MasterReady,
  type MasterReport,
} from '../master/protocol';

const READY: MasterReady = { type: 'ready' };
/** After this much silence nothing is left in the chain or the meter, and both can rest. */
const REST_SEC = 5;

class MasterProcessor extends AudioWorkletProcessor {
  private readonly chain: MasterChain;
  private readonly meter = new ShortTermMeter(sampleRate);
  /** Filled in place and posted; posting clones it, so it is safe to reuse. */
  private readonly report: MasterReport = { type: 'report', shortTerm: -Infinity, limiting: 0 };
  private readonly reportFrames = Math.round(MASTER_REPORT_SEC * sampleRate);
  private readonly restFrames = Math.round(REST_SEC * sampleRate);
  private framesSinceReport = 0;
  private silentFrames = 0;
  private alive = true;

  constructor({ processorOptions }: { processorOptions: MasterProcessorOptions }) {
    super();
    this.chain = new MasterChain(sampleRate, processorOptions.settings);
    this.port.onmessage = (event: MessageEvent<MasterCommand>) => this.handle(event.data);
    this.port.postMessage(READY);
  }

  private handle(command: MasterCommand): void {
    if (command.type === 'settings') {
      this.chain.set(command.settings);
    } else {
      this.alive = false;
      this.port.onmessage = null;
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (!this.alive) return false;
    const output = outputs[0];
    const left = output?.[0];
    const right = output?.[1];
    if (left === undefined || right === undefined) return true;
    // An input that has gone quiet can arrive as no samples at all. The output is silent to begin with.
    const input = inputs[0];
    const inLeft = input?.[0];
    const frames = left.length;
    if (inLeft) {
      left.set(inLeft);
      right.set(input[1] ?? inLeft);
    }
    if (this.isSilent(left, right)) this.silentFrames += frames;
    else this.silentFrames = 0;
    if (this.silentFrames > this.restFrames) return true;

    this.chain.run(left, right, frames);
    this.meter.push(left, right, frames);
    this.framesSinceReport += frames;
    if (this.framesSinceReport >= this.reportFrames) this.tell();
    return true;
  }

  private isSilent(left: Float32Array, right: Float32Array): boolean {
    for (let i = 0; i < left.length; i += 1) if (left[i] !== 0 || right[i] !== 0) return false;
    return true;
  }

  private tell(): void {
    const { report } = this;
    this.framesSinceReport = 0;
    const shortTerm = this.meter.shortTerm();
    const limiting = this.chain.takeLimiting();
    // Once more when there is nothing, and then not again until there is.
    const nothing = shortTerm === -Infinity && limiting === 0;
    if (nothing && report.shortTerm === -Infinity && report.limiting === 0) return;
    report.shortTerm = shortTerm;
    report.limiting = limiting;
    this.port.postMessage(report);
  }
}

registerProcessor(MASTER_PROCESSOR, MasterProcessor);
