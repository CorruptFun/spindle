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
  | { readonly request: number; readonly error: string };

export function voiceSteps(job: VoiceJob): Steps<VoiceResult, Learned> {
  if (job.kind === 'listen') return pitchSteps(job.channels[0], job.sampleRate);
  return makeSteps(job.channels, job.sampleRate, job.recipe, job.known);
}

interface WorkOptions {
  /** How long to go on before others get their turn. */
  readonly forMs: number;
  readonly onLearn: (learned: Learned) => void;
  readonly stopped: () => boolean;
}

/** Does a job a little at a time, so that the thread it is on stays awake. Null when it was stopped. */
export async function workThrough(
  job: VoiceJob,
  { forMs, onLearn, stopped }: WorkOptions,
): Promise<VoiceResult | null> {
  const steps = voiceSteps(job);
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
      // Copied, not moved: it is still needed here.
      onLearn: (learned) => post({ request, learned }, []),
      stopped: () => cancelled.delete(request),
    })
      // Moved, not copied: the page takes the samples over.
      .then((result) => result && post({ request, result }, buffersOf(result)))
      .catch((error: unknown) => post({ request, error: String(error) }, []));
  };
}

/** What can be moved to another thread rather than copied. */
export function buffersOf(result: VoiceResult): ArrayBuffer[] {
  const arrays = Array.isArray(result) ? result : [result.hz, result.level];
  return arrays.map((array) => array.buffer as ArrayBuffer);
}
