/**
 * Reading a MIDI keyboard: what the bytes it sends mean. Pure, so it is tested
 * without a device. midi-input.ts does the listening.
 */

/** What a keyboard said: a key went down or came up, or the sustain pedal moved. */
export type MidiEvent =
  | { readonly kind: 'on'; readonly midi: number; readonly velocity: number }
  | { readonly kind: 'off'; readonly midi: number }
  | { readonly kind: 'sustain'; readonly on: boolean };

const NOTE_OFF = 0x80;
const NOTE_ON = 0x90;
const CONTROL_CHANGE = 0xb0;
/** The sustain pedal's controller number. Half way down or more counts as down. */
const SUSTAIN_PEDAL = 64;
const PEDAL_DOWN_FROM = 64;
const HIGHEST_VALUE = 127;

/**
 * One MIDI message to what it means for a piano, or null for everything a
 * piano does not care about (clock ticks, pitch wheels, other controllers).
 * The channel a keyboard sends on does not matter: all sixteen are heard.
 */
export function parseMidi(data: ArrayLike<number>): MidiEvent | null {
  const status = data[0];
  const first = data[1];
  if (status === undefined || first === undefined || status < NOTE_OFF) return null;
  const kind = status & 0xf0;
  const second = data[2] ?? 0;

  if (kind === NOTE_ON && second > 0) {
    return { kind: 'on', midi: first, velocity: Math.min(second, HIGHEST_VALUE) / HIGHEST_VALUE };
  }
  // A note-on at strength nothing is how many keyboards say a key came up.
  if (kind === NOTE_OFF || kind === NOTE_ON) return { kind: 'off', midi: first };
  if (kind === CONTROL_CHANGE && first === SUSTAIN_PEDAL) {
    return { kind: 'sustain', on: second >= PEDAL_DOWN_FROM };
  }
  return null;
}
