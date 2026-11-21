import type { KeysVoiceId } from '@/engine/keys/types';
import type { SkillMode } from './modes';

/** The keyboard's sounds, in the order their tiles sit, with the one word each goes by. */
export const KEYS_VOICES: readonly { readonly id: KeysVoiceId; readonly name: string }[] = [
  { id: 'piano', name: 'Piano' },
  { id: 'electric', name: 'Electric' },
  { id: 'organ', name: 'Organ' },
  { id: 'bells', name: 'Bells' },
];

/**
 * What each skill mode shows in the Piano room. As in the other rooms, a mode
 * only decides how much is on screen; the keyboard underneath is the same.
 */
export interface PianoModeFeatures {
  /** Words next to the pictures. Play mode manages without. */
  readonly names: boolean;
  /**
   * How a tune is chosen. 'tiles': the children's songs as picture tiles, always
   * on screen. 'list': every lesson, in a sheet behind one button.
   */
  readonly lessons: 'tiles' | 'list';
  /** The letter of each note printed on its key, with a switch for them. */
  readonly noteNames: boolean;
  /** Which finger to use, shown on the lit key where the lesson knows it. */
  readonly fingers: boolean;
  /** A glimpse of the key that comes after the lit one. */
  readonly upcoming: boolean;
  /** The sustain switch: notes ring on after the key is let go. */
  readonly sustain: boolean;
  /** Minus and plus, to move the keyboard up and down the piano. */
  readonly octaveShift: boolean;
  /** The switch that listens for a MIDI keyboard plugged into the device. */
  readonly midi: boolean;
  /** Stars for a finished lesson. */
  readonly stars: boolean;
  /** The most octaves the keyboard shows, where the screen is wide enough for them. */
  readonly octaves: 1 | 2 | 3;
}

export const PIANO_MODES: Readonly<Record<SkillMode, PianoModeFeatures>> = {
  play: {
    names: false,
    lessons: 'tiles',
    noteNames: false,
    fingers: false,
    upcoming: false,
    sustain: false,
    octaveShift: false,
    midi: false,
    stars: false,
    octaves: 1,
  },
  mix: {
    names: true,
    lessons: 'list',
    noteNames: true,
    fingers: true,
    upcoming: true,
    sustain: true,
    octaveShift: true,
    midi: true,
    stars: true,
    octaves: 2,
  },
  pro: {
    names: true,
    lessons: 'list',
    noteNames: true,
    fingers: true,
    upcoming: true,
    sustain: true,
    octaveShift: true,
    midi: true,
    stars: true,
    octaves: 3,
  },
};
