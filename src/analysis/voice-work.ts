import type { PitchTrack } from './pitch';
import {
  workThrough,
  type VoiceJob,
  type VoiceReply,
  type VoiceRequest,
  type VoiceResult,
} from './voice-job';
import type { Learned, VoiceRecipe } from './voice-recipe';

let worker: Worker | null = null;
/** The worker could not start or crashed; do the work on this thread from now on. */
let workerUnusable = typeof Worker === 'undefined';
let nextRequest = 1;
type Answer = Exclude<VoiceReply, { learned: Learned }>;
/** The job the worker is on. */
let waiting: {
  readonly request: number;
  readonly onLearn: (learned: Learned) => void;
  /** null as an answer: there is no worker any more. */
  readonly settle: (reply: Answer | null) => void;
} | null = null;
/** The end of the queue. */
let queue: Promise<unknown> = Promise.resolve();

/** Where there is no worker, the page stops for no longer than this at a time. */
const PAGE_MS = 10;

export interface WorkOptions {
  /** What is known about the recording from before. */
  readonly known?: Learned;
  /** Told as soon as something new is known, long before the job is done. */
  readonly onLearn?: (learned: Learned) => void;
  /** Stops the work, which then fails. */
  readonly signal?: AbortSignal;
}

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
    started.onmessage = ({ data }: MessageEvent<VoiceReply>) => {
      // Out of a job that is not wanted any more.
      if (data.request !== waiting?.request) return;
      if ('learned' in data) waiting.onLearn(data.learned);
      else settle(data);
    };
    started.onerror = giveUp;
    started.onmessageerror = giveUp;
    return started;
  } catch {
    workerUnusable = true;
    return null;
  }
}

function settle(reply: Answer | null): void {
  const current = waiting;
  waiting = null;
  current?.settle(reply);
}

const cancelled = () => new Error('The work was not wanted any more');

/** Has the worker do a job. null when there is no worker to do it. */
async function askWorker(
  job: VoiceJob,
  onLearn: (learned: Learned) => void,
  signal: AbortSignal | undefined,
): Promise<Answer | null> {
  if (!workerUnusable) worker ??= startWorker();
  const active = worker;
  if (!active) return null;
  return new Promise((resolve, reject) => {
    const request = nextRequest;
    nextRequest += 1;
    const stop = (): void => {
      if (waiting?.request !== request) return;
      waiting = null;
      active.postMessage({ cancel: request } satisfies VoiceRequest);
      reject(cancelled());
    };
    signal?.addEventListener('abort', stop);
    waiting = {
      request,
      onLearn,
      settle(reply) {
        signal?.removeEventListener('abort', stop);
        resolve(reply);
      },
    };
    try {
      // Copies, which are then moved: the caller keeps its samples, and there is one copy, not two.
      const moved: ArrayBuffer[] = [];
      const copy = (samples: Float32Array): Float32Array => {
        const own = samples.slice();
        moved.push(own.buffer as ArrayBuffer);
        return own;
      };
      const channels = job.channels.map(copy);
      const sent =
        job.kind === 'make' && job.known.bare
          ? { ...job, channels, known: { ...job.known, bare: job.known.bare.map(copy) } }
          : { ...job, channels };
      active.postMessage({ request, job: sent as VoiceJob } satisfies VoiceRequest, moved);
    } catch {
      // Not enough memory for the copy: without one it may still work.
      settle(null);
    }
  });
}

async function perform(
  job: VoiceJob,
  frames: readonly number[],
  { onLearn, signal }: WorkOptions,
): Promise<VoiceResult> {
  if (signal?.aborted) throw cancelled();
  if (job.channels.some((channel, c) => channel.length !== frames[c])) {
    throw new Error('The recording was gone before its turn came');
  }
  let known: Learned = {};
  const learn = (learned: Learned): void => {
    known = { ...known, ...learned };
    onLearn?.(learned);
  };
  const reply = await askWorker(job, learn, signal);
  if (reply) {
    if ('error' in reply) throw new Error(reply.error);
    return reply.result;
  }
  // The screen gets to show what is going on first, and stays awake while it does.
  await new Promise((resolve) => setTimeout(resolve, 0));
  // What the worker found out before it was gone is still true.
  const rest = job.kind === 'make' ? { ...job, known: { ...job.known, ...known } } : job;
  const result = await workThrough(rest, {
    forMs: PAGE_MS,
    onLearn: learn,
    stopped: () => signal?.aborted ?? false,
  });
  if (!result) throw cancelled();
  return result;
}

/** One job at a time, in order, so that only the one being worked on needs a copy of its samples. */
function enqueue(job: VoiceJob, options: WorkOptions = {}): Promise<VoiceResult> {
  const frames = job.channels.map((channel) => channel.length);
  const done = queue.then(() => perform(job, frames, options));
  queue = done.catch(() => undefined);
  return done;
}

/**
 * `detectPitch` in a background worker, or a little at a time on this thread
 * where there is none. The samples are only read, and must stay as they are
 * until it is done.
 */
export function listenForPitch(samples: Float32Array, sampleRate: number): Promise<PitchTrack> {
  return enqueue({ kind: 'listen', channels: [samples], sampleRate }) as Promise<PitchTrack>;
}

/**
 * `makeVoice` in a background worker, or a little at a time on this thread
 * where there is none. Resolves to new arrays the caller owns. The samples are
 * only read, and must stay as they are until it is done.
 */
export function makeInBackground(
  channels: readonly Float32Array[],
  sampleRate: number,
  recipe: VoiceRecipe,
  options: WorkOptions = {},
): Promise<Float32Array[]> {
  const job: VoiceJob = { kind: 'make', channels, sampleRate, recipe, known: options.known ?? {} };
  return enqueue(job, options) as Promise<Float32Array[]>;
}
