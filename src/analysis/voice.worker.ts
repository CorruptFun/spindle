/**
 * Listens to voices and tunes them off the main thread: a second or two for a
 * song on a laptop, several times that on a tablet.
 */
import { buffersOf, doVoiceJob } from './voice-job';
import type { VoiceReply, VoiceRequest } from './voice-work';

// This file is type-checked with the page's types, where `self` is a Window.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<VoiceRequest>) => void) | null;
  postMessage(message: VoiceReply, transfer: Transferable[]): void;
};

scope.onmessage = (event) => {
  const { request, job } = event.data;
  try {
    const result = doVoiceJob(job);
    // Moved, not copied: the page takes the samples over.
    scope.postMessage({ request, result }, buffersOf(result));
  } catch (error) {
    scope.postMessage({ request, error: String(error) }, []);
  }
};
