import type { PitchTrack } from './pitch';
import type { TuneSettings } from './tune';
import { doVoiceJob, type VoiceJob, type VoiceResult } from './voice-job';

export interface VoiceRequest {
  readonly request: number;
  readonly job: VoiceJob;
}

export type VoiceReply =
  | { readonly request: number; readonly result: VoiceResult }
  | { readonly request: number; readonly error: string };

let worker: Worker | null = null;
/** The worker could not start or crashed; do the work on this thread from now on. */
let workerUnusable = typeof Worker === 'undefined';
let nextRequest = 1;
/** The job the worker is on. null as an answer: there is no worker any more. */
let waiting: { request: number; settle: (reply: VoiceReply | null) => void } | null = null;
/** The end of the queue. */
let queue: Promise<unknown> = Promise.resolve();

function startWorker(): Worker | null {
  try {
    const started = new Worker(new URL('./voice.worker.ts', import.meta.url), { type: 'module' });
    const giveUp = (): void => {
      workerUnusable = true;
      worker = null;
      started.terminate();
      // Whoever was waiting falls back to this thread.
      settle(null);
    };
    started.onmessage = (event: MessageEvent<VoiceReply>) => {
      if (event.data.request === waiting?.request) settle(event.data);
    };
    started.onerror = giveUp;
    started.onmessageerror = giveUp;
    return started;
  } catch {
    workerUnusable = true;
    return null;
  }
}

function settle(reply: VoiceReply | null): void {
  const current = waiting;
  waiting = null;
  current?.settle(reply);
}

/** Has the worker do a job. null when there is no worker to do it. */
async function askWorker(job: VoiceJob): Promise<VoiceReply | null> {
  if (!workerUnusable) worker ??= startWorker();
  const active = worker;
  if (!active) return null;
  return new Promise((resolve) => {
    const request = nextRequest;
    nextRequest += 1;
    waiting = { request, settle: resolve };
    try {
      // Copies, which are then moved: the caller keeps its samples, and there is one copy, not two.
      const channels = job.channels.map((channel) => channel.slice());
      const sent = { request, job: { ...job, channels } as VoiceJob } satisfies VoiceRequest;
      active.postMessage(
        sent,
        channels.map((channel) => channel.buffer as ArrayBuffer),
      );
    } catch {
      // Not enough memory for the copy: without one it may still work.
      settle(null);
    }
  });
}

async function perform(job: VoiceJob, frames: readonly number[]): Promise<VoiceResult> {
  if (job.channels.some((channel, c) => channel.length !== frames[c])) {
    throw new Error('The recording was gone before its turn came');
  }
  const reply = await askWorker(job);
  if (!reply) {
    // The screen gets to show what is going on before it stands still.
    await new Promise((resolve) => setTimeout(resolve, 0));
    return doVoiceJob(job);
  }
  if ('error' in reply) throw new Error(reply.error);
  return reply.result;
}

/** One job at a time, in order, so that only the one being worked on needs a copy of its samples. */
function enqueue(job: VoiceJob): Promise<VoiceResult> {
  const frames = job.channels.map((channel) => channel.length);
  const done = queue.then(() => perform(job, frames));
  queue = done.catch(() => undefined);
  return done;
}

/**
 * `detectPitch` in a background worker, or on this thread where there is none.
 * The samples are only read, and must stay as they are until it is done.
 */
export function listenForPitch(samples: Float32Array, sampleRate: number): Promise<PitchTrack> {
  return enqueue({ kind: 'listen', channels: [samples], sampleRate }) as Promise<PitchTrack>;
}

/**
 * `tuneVoice` in a background worker, or on this thread where there is none.
 * Resolves to new arrays the caller owns. The samples are only read, and must
 * stay as they are until it is done.
 */
export function tuneInBackground(
  channels: readonly Float32Array[],
  sampleRate: number,
  pitch: PitchTrack,
  settings: TuneSettings,
): Promise<Float32Array[]> {
  return enqueue({ kind: 'tune', channels, sampleRate, pitch, settings }) as Promise<
    Float32Array[]
  >;
}
