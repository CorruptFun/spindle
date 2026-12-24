/**
 * A track's compressor on the main thread: a thin shell around the worklet
 * that does the work. The browser's own DynamicsCompressorNode is not used
 * because it holds the sound back by 6 ms and turns it up as it sees fit.
 */
import workletUrl from '../worklets/compressor.worklet.ts?worker&url';
import {
  COMPRESSOR_PROCESSOR,
  SQUEEZE_INTERVAL_SEC,
  type CompressorCommand,
  type CompressorEvent,
  type CompressorProcessorOptions,
} from './protocol';
import type { Compressor } from './types';

const loading = new WeakMap<BaseAudioContext, Promise<void>>();
const loaded = new WeakSet<BaseAudioContext>();

/**
 * Make compressors available on `context`. Safe to call any number of times.
 * Rejects when the browser cannot: the song is then played without them.
 */
export function loadCompressorWorklet(context: BaseAudioContext): Promise<void> {
  let module = loading.get(context);
  if (!module) {
    // A page that is not served safely has no `audioWorklet` at all.
    module = Promise.resolve()
      .then(() => context.audioWorklet.addModule(workletUrl))
      .then(() => void loaded.add(context));
    loading.set(context, module);
    // A failed load (offline mid-update, say) may be tried again later.
    module.catch(() => loading.delete(context));
  }
  return module;
}

export function hasCompressorWorklet(context: BaseAudioContext): boolean {
  return loaded.has(context);
}

/** Reports stop when the audio does. One this old says nothing about now. */
const STALE_MS = SQUEEZE_INTERVAL_SEC * 1000 * 5;

export class TrackCompressor {
  /** Sound goes in and comes out here, not a sample later. Silent until `onReady`. */
  readonly node: AudioWorkletNode;
  onReady: (() => void) | null = null;
  /** It broke, and is silent from now on. */
  onFailed: (() => void) | null = null;

  private settings: Compressor;
  private squeeze = 0;
  private squeezeAt = -Infinity;

  /** `loadCompressorWorklet(context)` must have resolved. */
  constructor(context: BaseAudioContext, settings: Compressor, meter: boolean) {
    this.settings = settings;
    const processorOptions: CompressorProcessorOptions = { settings, meter };
    this.node = new AudioWorkletNode(context, COMPRESSOR_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
      processorOptions,
    });
    this.node.port.onmessage = ({ data }: MessageEvent<CompressorEvent>) => {
      if (data.type === 'ready') {
        this.onReady?.();
        return;
      }
      this.squeeze = data.db;
      this.squeezeAt = performance.now();
    };
    this.node.onprocessorerror = () => this.onFailed?.();
  }

  set(settings: Compressor): void {
    const before = this.settings;
    if (
      settings.thresholdDb === before.thresholdDb &&
      settings.ratio === before.ratio &&
      settings.attackMs === before.attackMs &&
      settings.releaseMs === before.releaseMs &&
      settings.makeupDb === before.makeupDb
    ) {
      return;
    }
    this.settings = settings;
    this.send({ type: 'settings', settings });
  }

  /** How much it is turning the track down just now, in dB from 0 up. Cheap enough to call every frame. */
  squeezeDb(): number {
    return performance.now() - this.squeezeAt < STALE_MS ? this.squeeze : 0;
  }

  dispose(): void {
    this.onReady = null;
    this.onFailed = null;
    this.send({ type: 'dispose' });
    this.node.onprocessorerror = null;
    this.node.port.onmessage = null;
    this.node.port.close();
    this.node.disconnect();
  }

  private send(command: CompressorCommand): void {
    this.node.port.postMessage(command);
  }
}
