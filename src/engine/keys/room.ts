/** The room the instrument stands in: a short, dark tail under the notes. */
const ROOM_SEC = 1.3;
const ROOM_LEVEL = 0.2;
const ROOM_DECAY_SEC = 0.28;

/** A small room to stand an instrument in. Several can share one: it only adds, so together or apart they sound the same. */
export class Room {
  readonly input: ConvolverNode;
  readonly output: GainNode;

  constructor(context: BaseAudioContext) {
    this.input = context.createConvolver();
    this.input.buffer = roomImpulse(context);
    this.output = context.createGain();
    this.output.gain.value = ROOM_LEVEL;
    this.input.connect(this.output);
  }

  dispose(): void {
    this.input.disconnect();
    this.output.disconnect();
  }
}

/**
 * The sound of a small room, made rather than recorded: noise that dies away,
 * darker as it goes, different in each ear. Always the same noise, so the
 * instrument sounds the same every time it is opened.
 */
function roomImpulse(context: BaseAudioContext): AudioBuffer {
  const frames = Math.max(1, Math.round(ROOM_SEC * context.sampleRate));
  const buffer = context.createBuffer(2, frames, context.sampleRate);
  let seed = 0x2f6e2b1;
  const noise = () => {
    // A small linear congruential generator: plenty for a reverb tail.
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return seed / 0x80000000;
  };
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < frames; i += 1) {
      const t = i / context.sampleRate;
      // The top end is lost first, as in a furnished room.
      const darken = 0.08 + 0.5 * Math.exp(-t / 0.12);
      smooth += darken * (noise() - smooth);
      data[i] = smooth * Math.exp(-t / ROOM_DECAY_SEC);
    }
  }
  return buffer;
}
