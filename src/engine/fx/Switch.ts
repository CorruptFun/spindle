/** Time constant of a change from one thing to another. */
export const SWITCH_SECONDS = 0.008;
/** Far enough ahead that both halves of a change are known to the audio thread before it begins. */
export const SWITCH_LEAD_SEC = 0.02;
/** By then what was faded out is 100 dB down. */
const SWITCHED_MS = (SWITCH_LEAD_SEC + SWITCH_SECONDS * 12) * 1000 + 50;

/** Nothing has been heard on this context yet: things can be put in place without care. */
export function isFresh(context: BaseAudioContext): boolean {
  return context.currentTime === 0;
}

/**
 * A place in a chain of nodes where what comes in can be exchanged while it
 * sounds, without a click. Pulling one plug and putting in another leaves a
 * moment of silence if the audio thread gets in between; here the old and the
 * new are faded across, and what they have in common stays exactly as loud.
 */
export class Switch {
  private readonly context: BaseAudioContext;
  private readonly output: AudioNode;
  private source: AudioNode | null = null;
  private level: GainNode | null = null;
  private readonly leaving = new Map<ReturnType<typeof setTimeout>, () => void>();

  constructor(context: BaseAudioContext, output: AudioNode) {
    this.context = context;
    this.output = output;
  }

  /** Let `source` in, in place of what came in before. `onGone` is called when that is no longer heard. */
  to(source: AudioNode, onGone?: () => void): void {
    const { context, source: before, level: old } = this;
    if (source === before) return;
    const level = context.createGain();
    // Shut before it is plugged in: the audio thread does not wait for the next line.
    const fades = !!old && !isFresh(context);
    if (fades) level.gain.value = 0;
    source.connect(level).connect(this.output);
    this.source = source;
    this.level = level;
    if (!before || !old) return;

    const letGo = () => {
      before.disconnect(old);
      old.disconnect();
      onGone?.();
    };
    if (!fades) {
      letGo();
      return;
    }
    // Every level that is on its way out goes at the same speed as the new one comes in, so they
    // always add up to one, however soon after each other the changes come.
    const at = context.currentTime + SWITCH_LEAD_SEC;
    level.gain.setTargetAtTime(1, at, SWITCH_SECONDS);
    old.gain.setTargetAtTime(0, at, SWITCH_SECONDS);
    const timer = setTimeout(() => {
      this.leaving.delete(timer);
      letGo();
    }, SWITCHED_MS);
    this.leaving.set(timer, letGo);
  }

  /** Whether this is what comes in now. */
  has(source: AudioNode): boolean {
    return this.source === source;
  }

  dispose(): void {
    for (const [timer, letGo] of this.leaving) {
      clearTimeout(timer);
      letGo();
    }
    this.leaving.clear();
    if (this.level) {
      this.source?.disconnect(this.level);
      this.level.disconnect();
    }
    this.source = null;
    this.level = null;
  }
}
