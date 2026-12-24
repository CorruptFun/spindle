/**
 * Where a playing song goes through its master, on its way to the mixer. With
 * the master off there is nothing here but a wire. The processor is made when
 * it is first switched on, and let go when it is switched off again.
 */
import { dbToGain } from '@/lib/audio-math';
import { Switch } from '../fx/Switch';
import { LIMITER } from '../mixer/mix-law';
import workletUrl from '../worklets/master.worklet.ts?worker&url';
import { masterDelayFrames } from './MasterChain';
import {
  MASTER_PROCESSOR,
  MASTER_REPORT_SEC,
  type MasterCommand,
  type MasterEvent,
  type MasterProcessorOptions,
} from './protocol';
import { NO_MASTER, type Master, type MasterMeter } from './types';

const SMOOTHING_SECONDS = 0.008;
/** Reports stop when the audio does. One this old says nothing about now. */
const STALE_MS = MASTER_REPORT_SEC * 1000 * 5;
const NOTHING: MasterMeter = { shortTerm: -Infinity, limiting: 0 };

const loading = new WeakMap<BaseAudioContext, Promise<void>>();

function loadMasterWorklet(context: BaseAudioContext): Promise<void> {
  let module = loading.get(context);
  if (!module) {
    // A page that is not served safely has no `audioWorklet` at all.
    module = Promise.resolve().then(() => context.audioWorklet.addModule(workletUrl));
    loading.set(context, module);
    // A failed load (offline mid-update, say) may be tried again later.
    module.catch(() => loading.delete(context));
  }
  return module;
}

/**
 * The mixer has a limiter of its own, which would squash the song a second
 * time. So the song is turned down until its ceiling lies where that begins.
 */
function levelFor({ ceilingDb }: Master): number {
  return dbToGain(Math.min(0, LIMITER.thresholdDb - ceilingDb));
}

interface Chain {
  readonly node: AudioWorkletNode;
  readonly level: GainNode;
  /** The processor has said that it is there. */
  ready: boolean;
}

export class MasterBus {
  /** The song goes in here. */
  readonly input: GainNode;

  private readonly context: BaseAudioContext;
  private readonly heard: Switch;
  private master: Master = NO_MASTER;
  private chain: Chain | null = null;
  private held = false;
  private disposed = false;
  /** It broke. It is not tried again until it is switched off and on. */
  private failed = false;
  private report = NOTHING;
  private reportAt = -Infinity;

  constructor(context: BaseAudioContext, output: AudioNode) {
    this.context = context;
    this.input = context.createGain();
    this.input.channelCount = 2;
    this.input.channelCountMode = 'explicit';
    this.input.channelInterpretation = 'speakers';
    this.heard = new Switch(context, output);
    this.heard.to(this.input);
  }

  /** How much later the song comes out than it goes in, just now. */
  get delaySec(): number {
    const { chain, context } = this;
    if (!chain || !this.heard.has(chain.level)) return 0;
    return masterDelayFrames(context.sampleRate) / context.sampleRate;
  }

  set(master: Master): void {
    if (master === this.master) return;
    this.master = master;
    if (!master.on) this.failed = false;
    this.fit();
  }

  /**
   * While it is held the master is neither switched on nor off, only turned: a
   * recording needs the song to come out as much later at its end as at its
   * beginning. What was asked for meanwhile is done when it is let go.
   */
  hold(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    if (!on) this.fit();
  }

  meter(): MasterMeter {
    return performance.now() - this.reportAt < STALE_MS ? this.report : NOTHING;
  }

  dispose(): void {
    this.disposed = true;
    this.heard.dispose();
    const { chain } = this;
    this.chain = null;
    if (chain) this.letGo(chain);
    this.input.disconnect();
  }

  private fit(): void {
    const { master, chain, context } = this;
    if (this.disposed) return;
    if (chain) {
      if (master.on) {
        send(chain, { type: 'settings', settings: master });
        const { gain } = chain.level;
        gain.setTargetAtTime(levelFor(master), context.currentTime, SMOOTHING_SECONDS);
        this.plugIn(chain);
      } else if (!this.held) this.drop();
      return;
    }
    if (!master.on || this.failed || this.held) return;
    loadMasterWorklet(context).then(
      () => {
        if (!this.chain && this.master.on && !this.failed && !this.disposed) this.make();
      },
      (error: unknown) => console.warn('The song plays without its master:', error),
    );
  }

  private make(): void {
    const { context, master } = this;
    const processorOptions: MasterProcessorOptions = { settings: master };
    const node = new AudioWorkletNode(context, MASTER_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
      processorOptions,
    });
    const level = context.createGain();
    level.gain.value = levelFor(master);
    const chain: Chain = { node, level, ready: false };
    this.chain = chain;
    this.input.connect(node).connect(level);
    node.port.onmessage = ({ data }: MessageEvent<MasterEvent>) => {
      if (data.type === 'ready') {
        chain.ready = true;
        this.plugIn(chain);
        return;
      }
      this.report = data;
      this.reportAt = performance.now();
    };
    node.onprocessorerror = () => {
      console.warn('The master stopped working. The song plays without it.');
      this.failed = true;
      // It is silent now: held or not, the song must be heard.
      if (this.chain === chain) this.drop();
    };
  }

  private plugIn(chain: Chain): void {
    if (chain.ready && !this.held && this.chain === chain) this.heard.to(chain.level);
  }

  private drop(): void {
    const { chain } = this;
    if (!chain) return;
    this.chain = null;
    this.reportAt = -Infinity;
    if (this.heard.has(chain.level)) this.heard.to(this.input, () => this.letGo(chain));
    else this.letGo(chain);
  }

  private letGo({ node, level }: Chain): void {
    this.input.disconnect(node);
    node.port.postMessage({ type: 'dispose' } satisfies MasterCommand);
    node.onprocessorerror = null;
    node.port.onmessage = null;
    node.port.close();
    node.disconnect();
    level.disconnect();
  }
}

function send({ node }: Chain, command: MasterCommand): void {
  node.port.postMessage(command);
}
