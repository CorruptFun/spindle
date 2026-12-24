import { KeysSynth } from '../keys/KeysSynth';
import { KEYS_PATCHES } from '../keys/patches';
import { Room } from '../keys/room';
import { SampleKeys } from '../keys/SampleKeys';
import type { StruckNote } from '../keys/types';
import type { InstrumentSound, SampleInstrument } from './types';

/** The track an instrument plays into. */
export interface InstrumentStrip {
  readonly input: AudioNode;
  readonly output: AudioNode;
}

type Instrument = KeysSynth | SampleKeys;

/** What an instrument that is exchanged for another still needs to fall silent. */
const LEAVE_SEC = 0.1;

const isSample = (sound: InstrumentSound): sound is SampleInstrument => typeof sound !== 'string';

/** Whether a note goes on sounding for as long as it is held, so that it can be come into part way. */
export function isHeldSound(sound: InstrumentSound): boolean {
  if (isSample(sound)) return sound.held || sound.loop;
  return KEYS_PATCHES[sound].layers.some((layer) => layer.sustain > 0);
}

/** One instrument for each instrument track of a song, playing into its strip. */
export class Instruments {
  private readonly context: BaseAudioContext;
  private readonly output: AudioNode;
  private readonly byStrip = new Map<string, Instrument>();
  /**
   * The room all the built sounds stand in, which costs more than their notes do.
   * It hears them after their faders, so each one's share of it is as loud as it is.
   * A recording has a room of its own in it already.
   */
  private room: Room | null = null;

  constructor(context: BaseAudioContext, output: AudioNode) {
    this.context = context;
    this.output = output;
  }

  /** Give every instrument track its instrument, with the sound it should have. */
  tune(
    sounds: ReadonlyMap<string, InstrumentSound>,
    strips: ReadonlyMap<string, InstrumentStrip>,
    buffers: ReadonlyMap<string, AudioBuffer>,
  ): void {
    for (const [stripId, sound] of sounds) {
      const strip = strips.get(stripId);
      if (!strip) continue;
      let instrument = this.byStrip.get(stripId);
      if (instrument && instrument instanceof SampleKeys !== isSample(sound)) {
        this.exchange(instrument, strip);
        instrument = undefined;
      }
      if (!instrument) {
        instrument = this.make(sound, strip);
        this.byStrip.set(stripId, instrument);
      }
      if (instrument instanceof KeysSynth) {
        if (!isSample(sound)) instrument.setVoice(sound);
      } else if (isSample(sound)) {
        const buffer = buffers.get(sound.bufferId);
        const { rootMidi, loop, held } = sound;
        instrument.setVoice(buffer ? { buffer, rootMidi, loop, held } : null);
      }
    }
  }

  noteOn(
    stripId: string,
    midi: number,
    velocity?: number,
    when?: number,
    intoSec?: number,
  ): StruckNote | null {
    return this.byStrip.get(stripId)?.noteOn(midi, velocity, when, intoSec) ?? null;
  }

  noteOff(stripId: string, midi: number, when?: number): void {
    this.byStrip.get(stripId)?.noteOff(midi, when);
  }

  endNote(stripId: string, note: StruckNote, when: number): void {
    this.byStrip.get(stripId)?.endNote(note, when);
  }

  silence(): void {
    for (const instrument of this.byStrip.values()) instrument.silence();
  }

  /** The track has gone, and its strip with it. */
  remove(stripId: string): void {
    this.byStrip.get(stripId)?.dispose();
    this.byStrip.delete(stripId);
  }

  dispose(): void {
    for (const stripId of [...this.byStrip.keys()]) this.remove(stripId);
    this.room?.dispose();
    this.room = null;
  }

  private make(sound: InstrumentSound, strip: InstrumentStrip): Instrument {
    if (isSample(sound)) {
      const sampled = new SampleKeys(this.context);
      sampled.output.connect(strip.input);
      return sampled;
    }
    const synth = new KeysSynth(this.context, false);
    synth.output.connect(strip.input);
    if (!this.room) {
      this.room = new Room(this.context);
      this.room.output.connect(this.output);
    }
    strip.output.connect(this.room.input);
    return synth;
  }

  private exchange(old: Instrument, strip: InstrumentStrip): void {
    if (old instanceof KeysSynth && this.room) strip.output.disconnect(this.room.input);
    old.silence();
    // Once it cannot be heard. Cut off at once it would click.
    setTimeout(() => old.dispose(), LEAVE_SEC * 1000);
  }
}
