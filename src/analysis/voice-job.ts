import { pitchSteps, type PitchTrack } from './pitch';
import type { Steps } from './steps';
import { makeSteps, type Learned, type VoiceRecipe } from './voice-recipe';

/** The long jobs, as plain data that can be sent to a worker. */
export type VoiceJob =
  | {
      readonly kind: 'listen';
      readonly channels: readonly [Float32Array];
      readonly sampleRate: number;
    }
  | {
      readonly kind: 'make';
      readonly channels: readonly Float32Array[];
      readonly sampleRate: number;
      readonly recipe: VoiceRecipe;
      readonly known: Learned;
    };

export type VoiceResult = PitchTrack | Float32Array[];

export type VoiceRequest =
  { readonly request: number; readonly job: VoiceJob } | { readonly cancel: number };

export type VoiceReply =
  | { readonly request: number; readonly learned: Learned }
  | { readonly request: number; readonly result: VoiceResult }
  | { readonly request: number; readonly error: string }
  /** The worker is there. What happens to it from now on is because of a job. */
  | { readonly ready: true };

/** With `mayOverwrite` the samples in the job are used up. */
function voiceSteps(job: VoiceJob, mayOverwrite: boolean): Steps<VoiceResult, Learned> {
  if (job.kind === 'listen') return pitchSteps(job.channels[0], job.sampleRate);
  return makeSteps(job.channels, job.sampleRate, job.recipe, job.known, mayOverwrite);
}

interface WorkOptions {
  /** How long to go on before others get their turn. */
  readonly forMs: number;
  readonly onLearn: (learned: Learned) => void;
  readonly stopped: () => boolean;
  /** The samples in the job belong to nobody else: they are used up, which saves a copy. */
  readonly mayOverwrite?: boolean;
}

/** Does a job a little at a time, so that the thread it is on stays awake. Null when it was stopped. */
export function workThrough(job: VoiceJob, options: WorkOptions): Promise<VoiceResult | null> {
  // Without the job itself, so that what is used up of it can go while the rest is done.
  return goThrough(voiceSteps(job, options.mayOverwrite ?? false), options);
}

async function goThrough(
  steps: Steps<VoiceResult, Learned>,
  { forMs, onLearn, stopped }: WorkOptions,
): Promise<VoiceResult | null> {
  for (;;) {
    const until = performance.now() + forMs;
    do {
      const step = steps.next();
      if (step.done) return step.value;
      if (step.value) onLearn(step.value);
    } while (performance.now() < until);
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (stopped()) return null;
  }
}

/** A cancelled job has to hear about it, but not all the time. */
const WORKER_MS = 60;

/** The worker's side of the conversation: takes requests, and answers through `post`. */
export function voiceServer(
  post: (reply: VoiceReply, transfer: ArrayBuffer[]) => void,
): (request: VoiceRequest) => void {
  const cancelled = new Set<number>();
  return (message) => {
    if ('cancel' in message) {
      cancelled.add(message.cancel);
      return;
    }
    const { request, job } = message;
    workThrough(job, {
      forMs: WORKER_MS,
      // The recording is large, and done with here. The pitch is small, and still needed.
      onLearn: (learned) => post({ request, learned }, buffersOf(learned.bare ?? [])),
      stopped: () => cancelled.delete(request),
      mayOverwrite: true,
    })
      // Moved, not copied: the page takes the samples over.
      .then((result) => result && post({ request, result }, buffersOf(result)))
      .catch((error: unknown) => post({ request, error: String(error) }, []));
  };
}

/** What can be moved to another thread rather than copied. */
export function buffersOf(result: VoiceResult | readonly Float32Array[]): ArrayBuffer[] {
  const arrays = 'hz' in result ? [result.hz, result.level] : result;
  return arrays.map((array) => array.buffer as ArrayBuffer);
}
