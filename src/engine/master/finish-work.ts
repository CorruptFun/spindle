/**
 * Finishing a song in the background, or on this thread where there is no
 * worker, a little at a time so that the page stays alive.
 */
import { Finisher, GainFinder, type FoundGain } from './finish';
import type { FinishReply, FinishRequest } from './finish-protocol';
import type { Loudness, Master } from './types';

/** Something that takes a while, can say how far it has come, and can be called off. */
export interface FinishingJob<T> {
  readonly done: Promise<T>;
  /** 0..1. Cheap enough to call every frame. */
  progress(): number;
  /** Not wanted any more. `done` still settles, soon, with nothing useful. */
  cancel(): void;
}

export interface FinishedSong {
  /** Left and right: the arrays that were handed in, written over. */
  readonly channels: Float32Array<ArrayBuffer>[];
  readonly loudness: Loudness;
}

/** Frames sent to the worker at a time: the only part of the song there are two copies of. */
const PART_FRAMES = 1 << 18;
/** Without a worker, so much at a time that the page is never still for long. */
const SMALL_PART_FRAMES = 1 << 14;

type Begin = Extract<FinishRequest, { type: 'finish' | 'match' }>;
type Part = readonly [Float32Array, Float32Array];

/** Whoever does the work: a worker, or this thread. */
interface Hand {
  readonly partFrames: number;
  /** Takes the arrays for its own. Null when the song stays as it is. */
  part(left: Float32Array, right: Float32Array): Promise<Part | null>;
  /** What there is at the end, telling how far it is until then. */
  end(onProgress: (share: number) => void): Promise<FinishReply>;
  /** Stop at once. Whatever it was asked for is not coming. */
  close(): void;
}

function workerHand(begin: Begin): Hand | null {
  let worker: Worker;
  try {
    if (typeof Worker === 'undefined') return null;
    worker = new Worker(new URL('./finish.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  let waiting: { resolve: (reply: FinishReply) => void; reject: (why: Error) => void } | null =
    null;
  let onProgress: (share: number) => void = () => {};
  let broken: Error | null = null;
  const close = (why: Error): void => {
    broken ??= why;
    worker.terminate();
    waiting?.reject(broken);
    waiting = null;
  };
  worker.onmessage = ({ data }: MessageEvent<FinishReply>) => {
    if (data.type === 'progress') onProgress(data.share);
    else if (data.type === 'failed') close(new Error(data.error));
    else {
      waiting?.resolve(data);
      waiting = null;
    }
  };
  const breaks = () => close(new Error('The worker could not start, or stopped'));
  worker.onerror = breaks;
  worker.onmessageerror = breaks;
  const ask = (request: FinishRequest, transfer: Transferable[] = []) =>
    new Promise<FinishReply>((resolve, reject) => {
      if (broken) {
        reject(broken);
        return;
      }
      waiting = { resolve, reject };
      worker.postMessage(request, transfer);
    });
  worker.postMessage(begin);
  return {
    partFrames: PART_FRAMES,
    async part(left, right) {
      const reply = await ask({ type: 'part', left, right }, [left.buffer, right.buffer]);
      return reply.type === 'part' && reply.left && reply.right ? [reply.left, reply.right] : null;
    },
    end(tell) {
      onProgress = tell;
      return ask({ type: 'end' });
    },
    close: () => close(new Error('Called off')),
  };
}

/** The screen gets to show what is going on in between. */
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function ownHand(begin: Begin): Hand {
  const { sampleRate, master } = begin;
  const finder =
    begin.type === 'match' ? new GainFinder(sampleRate, begin.master, begin.lufs) : null;
  const finisher = finder ? null : new Finisher(sampleRate, master);
  let closed = false;
  const go = async (): Promise<void> => {
    await pause();
    if (closed) throw new Error('Called off');
  };
  return {
    partFrames: SMALL_PART_FRAMES,
    async part(left, right) {
      await go();
      finder?.push(left, right);
      return finisher?.push(left, right) ?? null;
    },
    async end(tell) {
      if (finisher) return { type: 'finished', ...finisher.end() };
      for (const share of finder!.find()) {
        tell(share);
        await go();
      }
      return { type: 'matched', found: finder!.found };
    },
    close: () => void (closed = true),
  };
}

/** Hands a song over a part at a time, and writes what comes back over it. */
function handOver(
  channels: readonly Float32Array[],
  begin: Begin,
): FinishingJob<FinishReply | null> {
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const frames = left.length;
  /** How much of the work there is before the last part has been handed over. */
  const ahead = begin.type === 'match' ? 0.4 : 1;
  let hand = workerHand(begin) ?? ownHand(begin);
  let share = 0;
  let cancelled = false;

  const work = async (): Promise<FinishReply | null> => {
    let written = 0;
    const write = (l: Float32Array, r: Float32Array): void => {
      left.set(l, written);
      if (right !== left) right.set(r, written);
      written += l.length;
    };
    for (let at = 0; at < frames;) {
      const to = Math.min(frames, at + hand.partFrames);
      let out: Part | null;
      try {
        out = await hand.part(left.slice(at, to), right.slice(at, to));
      } catch (error) {
        if (at > 0 || cancelled) throw error;
        // It never started. Nothing is lost yet: this thread can do it, only not as well.
        hand = ownHand(begin);
        continue;
      }
      if (out) write(out[0], out[1]);
      at = to;
      share = (ahead * at) / frames;
    }
    const last = await hand.end((rest) => (share = ahead + (1 - ahead) * rest));
    if (last.type === 'finished') write(last.left, last.right);
    share = 1;
    return last;
  };

  return {
    done: work()
      .catch((error: unknown) => {
        if (cancelled) return null;
        throw error;
      })
      .finally(() => hand.close()),
    progress: () => share,
    cancel() {
      cancelled = true;
      hand.close();
    },
  };
}

/** The song through its master, ready for a file, and how loud it is. Without a master it is only measured. */
export function finishSong(
  channels: Float32Array<ArrayBuffer>[],
  sampleRate: number,
  master: Master | null,
): FinishingJob<FinishedSong> {
  const job = handOver(channels, { type: 'finish', sampleRate, master });
  const nothing: Loudness = { integrated: -Infinity, truePeakDb: -Infinity, range: 0 };
  return {
    ...job,
    done: job.done.then((last) => ({
      channels,
      loudness: last?.type === 'finished' ? last.loudness : nothing,
    })),
  };
}

/**
 * The gain with which a song, through this master, is as loud as asked, or as
 * near to it as it gets. Null for a song that is silent.
 */
export function matchSong(
  channels: readonly Float32Array[],
  sampleRate: number,
  master: Master,
  lufs: number,
): FinishingJob<FoundGain | null> {
  const job = handOver(channels, { type: 'match', sampleRate, master, lufs });
  return { ...job, done: job.done.then((last) => (last?.type === 'matched' ? last.found : null)) };
}
