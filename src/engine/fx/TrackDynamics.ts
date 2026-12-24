/**
 * A track's gate, de-esser, compressor and drive on the main thread: a thin
 * shell around the worklet that does the work. The browser's own
 * DynamicsCompressorNode is not used because it holds the sound back by 6 ms
 * and turns it up as it sees fit.
 */
import workletUrl from '../worklets/dynamics.worklet.ts?worker&url';
import {
  DYNAMICS_PROCESSOR,
  sameDynamics,
  SQUEEZE_INTERVAL_SEC,
  type Dynamics,
  type DynamicsCommand,
  type DynamicsEvent,
  type DynamicsProcessorOptions,
} from './protocol';

const loading = new WeakMap<BaseAudioContext, Promise<void>>();
const loaded = new WeakSet<BaseAudioContext>();

/**
 * Make them available on `context`. Safe to call any number of times.
 * Rejects when the browser cannot: the song is then played without them.
 */
export function loadDynamicsWorklet(context: BaseAudioContext): Promise<void> {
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

export function hasDynamicsWorklet(context: BaseAudioContext): boolean {
  return loaded.has(context);
}

/** Reports stop when the audio does. One this old says nothing about now. */
const STALE_MS = SQUEEZE_INTERVAL_SEC * 1000 * 5;

export class TrackDynamics {
  /**
   * Sound goes in and comes out here, not a sample later. The second input is
   * for the gate to listen to. Silent until `onReady`.
   */
  readonly node: AudioWorkletNode;
  onReady: (() => void) | null = null;
  /** It broke, and is silent from now on. */
  onFailed: (() => void) | null = null;

  private settings: Dynamics;
  private squeeze = 0;
  private squeezeAt = -Infinity;

  /** `loadDynamicsWorklet(context)` must have resolved. */
  constructor(context: BaseAudioContext, settings: Dynamics, meter: boolean) {
    this.settings = settings;
    const processorOptions: DynamicsProcessorOptions = { settings, meter };
    this.node = new AudioWorkletNode(context, DYNAMICS_PROCESSOR, {
      numberOfInputs: 2,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
      processorOptions,
    });
    this.node.port.onmessage = ({ data }: MessageEvent<DynamicsEvent>) => {
      if (data.type === 'ready') {
        this.onReady?.();
        return;
      }
      this.squeeze = data.db;
      this.squeezeAt = performance.now();
    };
    this.node.onprocessorerror = () => this.onFailed?.();
  }

  set(settings: Dynamics): void {
    if (sameDynamics(this.settings, settings)) return;
    this.settings = settings;
    this.send({ type: 'settings', settings });
  }

  /** How much its compressor is turning the track down just now, in dB from 0 up. Cheap enough to call every frame. */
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

  private send(command: DynamicsCommand): void {
    this.node.port.postMessage(command);
  }
}
