/**
 * Cutting a pad's sound on a thread of its own. Ten seconds at another pitch
 * take a tablet long enough to make a loop that is playing stumble.
 */
import type { PcmAudio } from '@/engine/core/types';
import type { PadSound } from '@/engine/sampler/types';
import { cutPad } from './pads';
import type { OwnPad } from './types';

export interface PadRequest {
  readonly request: number;
  readonly pad: OwnPad;
  readonly audio: PcmAudio;
  readonly sampleRate: number;
}

export interface PadReply {
  readonly request: number;
  /** Null when it could not be made there. */
  readonly sound: PadSound | null;
}

let worker: Worker | null = null;
/** The worker could not start or crashed; do the work on this thread from now on. */
let unusable = typeof Worker === 'undefined';
let requests = 0;
const waiting = new Map<number, (sound: PadSound | null) => void>();

function startWorker(): Worker | null {
  try {
    const started = new Worker(new URL('./pad.worker.ts', import.meta.url), { type: 'module' });
    const giveUp = (): void => {
      unusable = true;
      worker = null;
      started.terminate();
      // Whoever was waiting falls back to this thread.
      for (const settle of waiting.values()) settle(null);
      waiting.clear();
    };
    started.onmessage = ({ data }: MessageEvent<PadReply>) => {
      waiting.get(data.request)?.(data.sound);
      waiting.delete(data.request);
    };
    started.onerror = giveUp;
    started.onmessageerror = giveUp;
    return started;
  } catch {
    unusable = true;
    return null;
  }
}

/** The part of a recording that a pad plays, copied out of it. */
function stretch(pad: OwnPad, audio: PcmAudio): Pick<PadRequest, 'pad' | 'audio'> {
  const from = Math.max(0, Math.round(pad.startSec * audio.sampleRate));
  const frames = Math.round(pad.lengthSec * audio.sampleRate);
  return {
    pad: { ...pad, startSec: 0 },
    audio: { ...audio, channels: audio.channels.map((all) => all.slice(from, from + frames)) },
  };
}

/** The same as cutPad. The recording is only read. */
export async function cutPadAside(
  pad: OwnPad,
  audio: PcmAudio,
  sampleRate: number,
): Promise<PadSound> {
  if (!unusable) worker ??= startWorker();
  const active = worker;
  if (!active) return cutPad(pad, audio, sampleRate);
  const sound = await new Promise<PadSound | null>((resolve) => {
    requests += 1;
    const request = requests;
    waiting.set(request, resolve);
    try {
      const part = stretch(pad, audio);
      const message: PadRequest = { request, ...part, sampleRate };
      active.postMessage(
        message,
        part.audio.channels.map((samples) => samples.buffer as ArrayBuffer),
      );
    } catch {
      waiting.delete(request);
      resolve(null);
    }
  });
  return sound ?? cutPad(pad, audio, sampleRate);
}
