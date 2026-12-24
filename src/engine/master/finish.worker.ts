/** Masters and measures a song off the main thread: a few seconds for a song on a laptop, several times that on a tablet. */
import { Finisher, GainFinder } from './finish';
import type { FinishReply, FinishRequest } from './finish-protocol';

// This file is type-checked with the page's types, where `self` is a Window.
const scope = self as unknown as {
  onmessage: ((event: MessageEvent<FinishRequest>) => void) | null;
  postMessage(message: FinishReply, transfer: Transferable[]): void;
};

let finisher: Finisher | null = null;
let finder: GainFinder | null = null;
let changes = false;

/** Moved, not copied. Parts may be views of something longer, whose whole buffer then goes. */
const buffers = (...arrays: Float32Array[]) => arrays.map(({ buffer }) => buffer as ArrayBuffer);

function answer(request: FinishRequest): void {
  switch (request.type) {
    case 'finish':
      changes = request.master?.on === true;
      finisher = new Finisher(request.sampleRate, request.master);
      return;
    case 'match':
      finder = new GainFinder(request.sampleRate, request.master, request.lufs);
      return;
    case 'part': {
      finder?.push(request.left, request.right);
      const out = finisher?.push(request.left, request.right);
      if (!out || !changes) {
        scope.postMessage({ type: 'part' }, []);
        return;
      }
      const [left, right] = out;
      scope.postMessage({ type: 'part', left, right }, buffers(left, right));
      return;
    }
    case 'end':
      if (finder) {
        for (const share of finder.find()) scope.postMessage({ type: 'progress', share }, []);
        scope.postMessage({ type: 'matched', found: finder.found }, []);
      } else if (finisher) {
        const { left, right, loudness } = finisher.end();
        scope.postMessage({ type: 'finished', left, right, loudness }, buffers(left, right));
      }
  }
}

scope.onmessage = (event) => {
  try {
    answer(event.data);
  } catch (error) {
    scope.postMessage({ type: 'failed', error: String(error) }, []);
  }
};
