import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectPitch } from './pitch';
import { sing } from './test-voice';
import { UNTUNED } from './tune';
import { voiceServer, type VoiceJob, type VoiceReply, type VoiceRequest } from './voice-job';
import { makeVoice, type Learned, type VoiceRecipe } from './voice-recipe';

const RATE = 16_000;
const RECIPE: VoiceRecipe = {
  clean: 0,
  tune: { ...UNTUNED, strength: 1, speedMs: 20 },
  backing: null,
};
const CLEANED: VoiceRecipe = { ...RECIPE, clean: 0.5 };
const voice = sing({ sampleRate: RATE, seconds: 0.4, midi: () => 57.4 });
const pitch = detectPitch(voice, RATE);

/** A worker on this thread, which does what the real one does and moves what it is sent. */
class FakeWorker {
  static made: FakeWorker[] = [];
  /** Something other than the real work. */
  static instead: ((request: number) => VoiceReply | 'crash' | null) | null = null;
  /** Whether it gets as far as saying that it is there. */
  static starts = false;

  onmessage: ((event: { data: VoiceReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  received: VoiceRequest[] = [];
  answered: VoiceReply[] = [];

  private readonly serve = voiceServer((reply, transfer) =>
    this.answer(structuredClone(reply, { transfer })),
  );

  constructor() {
    FakeWorker.made.push(this);
    if (FakeWorker.starts) setTimeout(() => this.answer({ ready: true }), 0);
  }

  postMessage(message: VoiceRequest, transfer: ArrayBuffer[] = []): void {
    const moved = structuredClone(message, { transfer });
    this.received.push(moved);
    setTimeout(() => {
      if (this.terminated) return;
      const instead = 'request' in moved ? FakeWorker.instead?.(moved.request) : null;
      if (instead === 'crash') this.onerror?.();
      else if (instead) this.answer(instead);
      else this.serve(moved);
    }, 1);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** The jobs it was sent. */
  get jobs(): VoiceJob[] {
    return this.received.flatMap((each) => ('job' in each ? [each.job] : []));
  }

  private answer(reply: VoiceReply): void {
    this.answered.push(reply);
    if (!this.terminated) this.onmessage?.({ data: reply });
  }
}

/** The module as a fresh page would see it. */
async function load() {
  vi.resetModules();
  return import('./voice-work');
}

beforeEach(() => {
  FakeWorker.made = [];
  FakeWorker.instead = null;
  FakeWorker.starts = false;
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => vi.unstubAllGlobals());

describe('voice-work', () => {
  it('does the same as on this thread, and leaves the samples with the caller', async () => {
    const { listenForPitch, makeInBackground } = await load();
    const samples = voice.slice();
    const right = voice.map((x) => x / 2);
    expect(await listenForPitch(samples, RATE)).toEqual(pitch);
    expect(await makeInBackground([samples, right], RATE, CLEANED)).toEqual(
      makeVoice([voice, right], RATE, CLEANED),
    );
    expect(samples).toEqual(voice);
    expect(right.length).toBe(voice.length);
    expect(pitch.hz.length).toBeGreaterThan(0);
    expect(FakeWorker.made.length).toBe(1);
  });

  it('sends only the part of a buffer that was asked for', async () => {
    const { listenForPitch } = await load();
    const long = new Float32Array(voice.length * 4);
    long.set(voice, 100);
    const track = await listenForPitch(long.subarray(100, 100 + voice.length), RATE);
    expect(track).toEqual(pitch);
    const sent = FakeWorker.made[0]!.jobs[0]!.channels[0]!;
    expect(sent.buffer.byteLength).toBe(voice.byteLength);
    expect(long.length).toBe(voice.length * 4);
  });

  it('says what it has learned on the way, and need not learn it twice', async () => {
    const { makeInBackground } = await load();
    let known: Learned = {};
    let done = false;
    const first = makeInBackground([voice], RATE, CLEANED, {
      onLearn: (learned) => {
        expect(done).toBe(false);
        known = { ...known, ...learned };
      },
    });
    const made = await first;
    done = true;
    expect(Object.keys(known)).toEqual(['bare', 'pitch']);

    const onLearn = vi.fn();
    expect(await makeInBackground([voice], RATE, CLEANED, { known, onLearn })).toEqual(made);
    expect(onLearn).not.toHaveBeenCalled();
    // What is known was only lent.
    expect(known.bare![0]!.length).toBe(voice.length);
    expect(known.pitch!.hz.length).toBe(pitch.hz.length);
  });

  it('takes several requests in order, one at a time', async () => {
    const { listenForPitch, makeInBackground } = await load();
    const done: string[] = [];
    await Promise.all([
      makeInBackground([voice], RATE, RECIPE).then(() => {
        // The others have not even been sent.
        expect(FakeWorker.made[0]!.received.length).toBe(1);
        done.push('first');
      }),
      listenForPitch(voice, RATE).then(() => done.push('second')),
      makeInBackground([voice], RATE, { ...RECIPE, tune: UNTUNED }).then(([out]) => {
        expect(out).toEqual(voice);
        done.push('third');
      }),
    ]);
    expect(done).toEqual(['first', 'second', 'third']);
  });

  it('stops a job that is not wanted any more, and goes on to the next', async () => {
    const { listenForPitch, makeInBackground } = await load();
    const long = sing({ sampleRate: RATE, seconds: 6, midi: () => 57.4 });
    const [now, never] = [new AbortController(), new AbortController()];
    const running = makeInBackground([long], RATE, CLEANED, { signal: now.signal });
    const waiting = makeInBackground([long], RATE, CLEANED, { signal: never.signal });
    const next = listenForPitch(voice, RATE);
    never.abort();
    setTimeout(() => now.abort(), 20);
    await expect(running).rejects.toThrow('not wanted');
    await expect(waiting).rejects.toThrow('not wanted');
    expect(await next).toEqual(pitch);
    const [made] = FakeWorker.made;
    expect(made!.jobs.length).toBe(2);
    expect(made!.received).toContainEqual({ cancel: 1 });
    // The worker did stop: nothing of the first job ever came.
    expect(made!.answered.filter((reply) => 'result' in reply).length).toBe(1);
  });

  it('falls back to this thread when the worker crashes, for good', async () => {
    const { listenForPitch, makeInBackground } = await load();
    FakeWorker.instead = () => 'crash';
    const [track, made] = await Promise.all([
      listenForPitch(voice, RATE),
      makeInBackground([voice], RATE, RECIPE),
    ]);
    expect(track).toEqual(pitch);
    expect(made).toEqual(makeVoice([voice], RATE, RECIPE));
    expect(FakeWorker.made.length).toBe(1);
    expect(FakeWorker.made[0]!.terminated).toBe(true);
    expect(FakeWorker.made[0]!.received.length).toBe(1);
  });

  it('gives up a long job that brought the worker down, and has another for the next', async () => {
    const { listenForPitch, makeInBackground } = await load();
    FakeWorker.starts = true;
    FakeWorker.instead = () => 'crash';
    const long = new Float32Array(RATE * 130);
    long.set(voice);
    const learned = vi.fn();
    await expect(makeInBackground([long], RATE, CLEANED, { onLearn: learned })).rejects.toThrow(
      'memory',
    );
    await expect(listenForPitch(long, RATE)).rejects.toThrow('memory');
    // It was not tried again on the page.
    expect(learned).not.toHaveBeenCalled();
    expect(long.length).toBe(RATE * 130);
    expect(FakeWorker.made.map(({ terminated }) => terminated)).toEqual([true, true]);

    // A short one is still done here.
    expect(await listenForPitch(voice, RATE)).toEqual(pitch);
    FakeWorker.instead = null;
    expect(await listenForPitch(voice, RATE)).toEqual(pitch);
    expect(FakeWorker.made.length).toBe(4);
    expect(FakeWorker.made[3]!.answered.length).toBeGreaterThan(1);
  });

  it('gives up a long job that there is no memory to send, but not a short one', async () => {
    const { listenForPitch } = await load();
    const send = vi.spyOn(FakeWorker.prototype, 'postMessage').mockImplementation(() => {
      throw new RangeError('Array buffer allocation failed');
    });
    await expect(listenForPitch(new Float32Array(RATE * 130), RATE)).rejects.toThrow('memory');
    expect(await listenForPitch(voice, RATE)).toEqual(pitch);
    send.mockRestore();
    expect(await listenForPitch(voice, RATE)).toEqual(pitch);
  });

  it('works where there is no worker, or it may not start', async () => {
    vi.stubGlobal('Worker', undefined);
    expect(await (await load()).listenForPitch(voice, RATE)).toEqual(pitch);
    vi.stubGlobal(
      'Worker',
      class {
        constructor() {
          throw new Error('not allowed');
        }
      },
    );
    expect(await (await load()).listenForPitch(voice, RATE)).toEqual(pitch);
  });

  it('lets the page go on where there is no worker, and can be stopped there', async () => {
    vi.stubGlobal('Worker', undefined);
    const { makeInBackground } = await load();
    const long = sing({ sampleRate: RATE, seconds: 6, midi: () => 57.4 });
    let turns = 0;
    const timer = setInterval(() => (turns += 1), 1);
    const learned: string[] = [];
    const onLearn = (each: Learned) => learned.push(...Object.keys(each));
    const made = await makeInBackground([long], RATE, CLEANED, { onLearn });
    clearInterval(timer);
    expect(turns).toBeGreaterThan(5);
    expect(made).toEqual(makeVoice([long], RATE, CLEANED));
    expect(learned).toEqual(['bare', 'pitch']);

    const stop = new AbortController();
    const running = makeInBackground([long], RATE, CLEANED, { signal: stop.signal });
    setTimeout(() => stop.abort(), 20);
    await expect(running).rejects.toThrow('not wanted');
  });

  it('rejects when the work fails, and carries on with the next', async () => {
    const { listenForPitch } = await load();
    FakeWorker.instead = (request) => ({ request, error: 'RangeError: out of memory' });
    const failed = listenForPitch(voice, RATE);
    await expect(failed).rejects.toThrow('out of memory');
    FakeWorker.instead = null;
    expect(await listenForPitch(voice, RATE)).toEqual(pitch);
  });

  it('rejects when the recording is taken away while it waits', async () => {
    const { listenForPitch } = await load();
    const samples = voice.slice();
    const first = listenForPitch(voice, RATE);
    const second = listenForPitch(samples, RATE);
    structuredClone(samples, { transfer: [samples.buffer] });
    await expect(second).rejects.toThrow('gone');
    expect(await first).toEqual(pitch);
  });
});
