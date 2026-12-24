/**
 * Listens to voices, cleans and tunes them and adds others to them, off the
 * main thread: some seconds for a song on a laptop, several times that on a
 * tablet.
 */
import { voiceServer, type VoiceReply, type VoiceRequest } from './voice-job';

// This file is type-checked with the page's types, where `self` is a Window.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<VoiceRequest>) => void) | null;
  postMessage(message: VoiceReply, transfer: Transferable[]): void;
};

const serve = voiceServer((reply, transfer) => scope.postMessage(reply, transfer));
scope.onmessage = (event) => serve(event.data);
scope.postMessage({ ready: true }, []);
