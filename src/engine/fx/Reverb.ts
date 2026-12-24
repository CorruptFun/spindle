import { reverbImpulse } from './impulse';
import { isFresh, Switch, SWITCH_LEAD_SEC, SWITCH_SECONDS } from './Switch';
import type { ReverbKind } from './types';

/**
 * A track on one side is heard mostly there, but a room answers on both. For
 * a sound in the middle the two add up to one.
 */
const SAME_SIDE = 0.7;
const OTHER_SIDE = 0.3;

const impulses = new WeakMap<BaseAudioContext, Map<ReverbKind, AudioBuffer>>();

function impulseOf(context: BaseAudioContext, kind: ReverbKind): AudioBuffer {
  let made = impulses.get(context);
  if (!made) {
    made = new Map();
    impulses.set(context, made);
  }
  let buffer = made.get(kind);
  if (!buffer) {
    const channels = reverbImpulse(kind, context.sampleRate);
    buffer = context.createBuffer(2, channels[0].length, context.sampleRate);
    for (const [i, channel] of channels.entries()) buffer.getChannelData(i).set(channel);
    made.set(kind, buffer);
  }
  return buffer;
}

interface Space {
  readonly entry: GainNode;
  readonly convolver: ConvolverNode;
}

/** The song's one reverb. Tracks send to `input`; what comes out is only the reverb. */
export class Reverb {
  readonly input: GainNode;
  readonly output: GainNode;

  private readonly context: BaseAudioContext;
  private readonly nodes: AudioNode[];
  /** What goes into the convolver. */
  private readonly send: GainNode;
  private readonly heard: Switch;
  private kind: ReverbKind;
  private space: Space;

  constructor(context: BaseAudioContext, kind: ReverbKind) {
    this.context = context;
    const gain = (level: number) => {
      const node = context.createGain();
      node.gain.value = level;
      node.channelCount = 2;
      node.channelCountMode = 'explicit';
      node.channelInterpretation = 'speakers';
      return node;
    };
    this.input = gain(1);
    this.send = gain(1);
    this.output = gain(1);

    const same = gain(SAME_SIDE);
    const split = context.createChannelSplitter(2);
    const crossed = context.createChannelMerger(2);
    const other = gain(OTHER_SIDE);
    this.input.connect(same).connect(this.send);
    this.input.connect(split);
    split.connect(crossed, 0, 1);
    split.connect(crossed, 1, 0);
    crossed.connect(other).connect(this.send);
    this.nodes = [this.input, this.send, this.output, same, split, crossed, other];

    this.heard = new Switch(context, this.output);
    this.kind = kind;
    this.space = this.open(kind);
  }

  /** The new space is there at once; the old one is faded out and not left ringing. */
  setKind(kind: ReverbKind): void {
    if (kind === this.kind) return;
    const { space: old } = this;
    this.kind = kind;
    this.space = this.open(kind, () => this.close(old));
  }

  dispose(): void {
    this.heard.dispose();
    this.close(this.space);
    for (const node of this.nodes) node.disconnect();
  }

  private open(kind: ReverbKind, onOldGone?: () => void): Space {
    const { context } = this;
    const convolver = context.createConvolver();
    // The impulse has been given its level. The browser's own idea of one is not the same everywhere.
    convolver.normalize = false;
    convolver.buffer = impulseOf(context, kind);
    const entry = context.createGain();
    if (!isFresh(context)) {
      // Sound that is let in all at once is a clap, and a reverb makes the most of those. Read
      // the clock only now: a long impulse takes a moment to take in.
      entry.gain.value = 0;
      entry.gain.setTargetAtTime(1, context.currentTime + SWITCH_LEAD_SEC, SWITCH_SECONDS);
    }
    this.send.connect(entry).connect(convolver);
    this.heard.to(convolver, onOldGone);
    return { entry, convolver };
  }

  private close({ entry, convolver }: Space): void {
    this.send.disconnect(entry);
    entry.disconnect();
    convolver.disconnect();
  }
}
