/**
 * Cutting a pad's sound on a thread of its own. Twelve seconds at another pitch
 * or length take a tablet long enough to make a loop that is playing stumble.
 */
import type { PcmAudio } from '@/engine/core/types';
import type { PadSound } from '@/engine/sampler/types';
import { cutPad, PAD_MARGIN_SEC } from './pads';
import type { OwnPad } from './types';

export interface PadRequest {
  readonly request: number;
  readonly pad: OwnPad;
  readonly audio: PcmAudio;
  readonly sampleRate: number;
  /** The tempo a sound that fits the beat is to fit. */
  readonly bpm: number | undefined;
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

/** The part of a recording that a pad plays, copied out of it, with what a loop needs around it. */
function partFor(pad: OwnPad, audio: PcmAudio): Pick<PadRequest, 'pad' | 'audio'> {
  const { sampleRate, channels } = audio;
  const from = Math.max(0, Math.round(pad.startSec * sampleRate));
  const frames = Math.round(pad.lengthSec * sampleRate);
  const margin = pad.mode === 'loop' ? Math.ceil(PAD_MARGIN_SEC * sampleRate) + 1 : 0;
  const start = Math.max(0, from - margin);
  return {
    pad: { ...pad, startSec: (from - start) / sampleRate },
    audio: { ...audio, channels: channels.map((all) => all.slice(start, from + frames + margin)) },
  };
}

/**
 * Between one pad and the next, where many are cut one after another: without a
 * worker that happens on this thread, and the screen has to have its turn.
 */
export async function catchBreath(): Promise<void> {
  if (unusable) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** The same as cutPad. The recording is only read. */
export async function cutPadAside(
  pad: OwnPad,
  audio: PcmAudio,
  sampleRate: number,
  bpm?: number,
): Promise<PadSound> {
  if (!unusable) worker ??= startWorker();
  const active = worker;
  if (!active) return cutPad(pad, audio, sampleRate, bpm);
  const sound = await new Promise<PadSound | null>((resolve) => {
    requests += 1;
    const request = requests;
    waiting.set(request, resolve);
    try {
      const part = partFor(pad, audio);
      const message: PadRequest = { request, ...part, sampleRate, bpm };
      active.postMessage(
        message,
        part.audio.channels.map((samples) => samples.buffer as ArrayBuffer),
      );
    } catch {
      waiting.delete(request);
      resolve(null);
    }
  });
  return sound ?? cutPad(pad, audio, sampleRate, bpm);
}
