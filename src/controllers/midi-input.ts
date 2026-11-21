/**
 * Listening to MIDI keyboards plugged into the device. The browser asks the
 * person for permission the first time, so this is only ever started by a
 * press of the app's own "plug" button, never by itself.
 *
 * iPhone and iPad browsers have no Web MIDI at all: `midiSupported()` is false
 * there and the button is not shown.
 */
import { parseMidi, type MidiEvent } from './midi';

export interface MidiConnection {
  /** Stop listening. The browser keeps the permission; the app just lets go of the devices. */
  close(): void;
}

export function midiSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
}

/**
 * Start listening to every MIDI input, including ones plugged in later.
 * `onEvent` gets each key and pedal move; `onDevices` gets the names of the
 * keyboards connected, now and whenever that changes. Rejects when the browser
 * has no Web MIDI or the person says no.
 */
export async function openMidiInputs(
  onEvent: (event: MidiEvent) => void,
  onDevices: (names: readonly string[]) => void,
): Promise<MidiConnection> {
  if (!midiSupported()) throw new Error('This browser has no Web MIDI');
  // No system-exclusive access: playing notes does not need it, and it is the riskier permission.
  const access = await navigator.requestMIDIAccess({ sysex: false });

  // A keyboard unplugged when listening stops keeps its listener, and would be heard again
  // if it were plugged back in: once closed, nothing it says is passed on.
  let open = true;

  const heard = (message: MIDIMessageEvent) => {
    if (!open || !message.data) return;
    const event = parseMidi(message.data);
    if (event) onEvent(event);
  };

  const listen = () => {
    const names: string[] = [];
    access.inputs.forEach((input) => {
      input.onmidimessage = input.state === 'connected' ? heard : null;
      if (input.state === 'connected') names.push(input.name ?? 'MIDI keyboard');
    });
    onDevices(names);
  };

  access.onstatechange = listen;
  listen();

  return {
    close() {
      open = false;
      access.onstatechange = null;
      access.inputs.forEach((input) => {
        input.onmidimessage = null;
      });
    },
  };
}
