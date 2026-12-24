/** The sounds the keyboard can make. Every one is built from oscillators as the key goes down. */
export type KeysVoiceId = 'piano' | 'electric' | 'organ' | 'bells';

export const KEYS_VOICE_IDS: readonly KeysVoiceId[] = ['piano', 'electric', 'organ', 'bells'];

/** Every sound there is: the keyboard's own, and those made for a song's instrument tracks. */
export type InstrumentId = KeysVoiceId | 'bass' | 'synth-bass' | 'lead' | 'pad';

export const INSTRUMENT_IDS: readonly InstrumentId[] = [
  ...KEYS_VOICE_IDS,
  'bass',
  'synth-bass',
  'lead',
  'pad',
];

/** One note as it was struck, to end it by. Nothing in it is for others to read. */
export interface StruckNote {
  readonly midi: number;
}

/** How hard a key is struck when nothing measures it: a finger on glass, a computer key. */
export const DEFAULT_VELOCITY = 0.8;

/** Everything the rest of the app may do to the keyboard instrument. */
export interface KeysControl {
  /** The instrument's stereo output, to plug into the mixer. */
  readonly output: AudioNode;

  /** The sound in use. A change is heard from the next note; notes already ringing finish. */
  readonly voice: InstrumentId;
  setVoice(voice: InstrumentId): void;

  /**
   * A key goes down. `midi` is the note number (60 = middle C). `velocity` is
   * how hard, 0 to 1. `when` is a time on the audio context's clock; leave it
   * out to sound at once, which is what a finger on a key needs.
   */
  noteOn(midi: number, velocity?: number, when?: number): StruckNote | null;

  /** The key comes back up: the note is damped, unless the pedal is holding it. */
  noteOff(midi: number, when?: number): void;

  /** The sustain pedal. While it is down, notes ring on after their keys come up. */
  setSustain(on: boolean): void;

  /**
   * End one struck note at `when`, though it was to go on for longer. One that
   * would only start then never sounds, and a sound that rings by itself is
   * left to.
   */
  endNote(note: StruckNote, when: number): void;

  /** Stop everything that is sounding or scheduled, without a click. */
  silence(): void;

  dispose(): void;
}
