/** Cuts the sounds for the pads off the main thread: see pad-work. */
import type { PadReply, PadRequest } from './pad-work';
import { cutPad } from './pads';

// This file is type-checked with the page's types, where `self` is a Window.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PadRequest>) => void) | null;
  postMessage(message: PadReply, transfer: Transferable[]): void;
};

scope.onmessage = ({ data: { request, pad, audio, sampleRate, bpm } }) => {
  try {
    const sound = cutPad(pad, audio, sampleRate, bpm);
    // Moved, not copied: the page takes the samples over.
    const samples = sound.audio.channels.map((channel) => channel.buffer as ArrayBuffer);
    scope.postMessage({ request, sound }, samples);
  } catch {
    scope.postMessage({ request, sound: null }, []);
  }
};
