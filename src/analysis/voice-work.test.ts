import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectPitch } from './pitch';
import { sing } from './test-voice';
import { tuneVoice, type TuneSettings } from './tune';
import { doVoiceJob } from './voice-job';
import type { VoiceReply, VoiceRequest } from './voice-work';

const RATE = 16_000;
const SETTINGS: TuneSettings = { strength: 1, speedMs: 20, scale: null };
const voice = sing({ sampleRate: RATE, seconds: 0.4, midi: () => 57.4 });
const pitch = detectPitch(voice, RATE);

/** A worker on this thread, which moves what it is sent as a real one does. */
class FakeWorker {
  static made: FakeWorker[] = [];
  static answer: (request: VoiceRequest) => VoiceReply | 'crash' = ({ request, job }) => ({
    request,
    result: doVoiceJob(job),
  });
  /** How many jobs were ever with a worker at the same time. */
  static most = 0;

  onmessage: ((event: { data: VoiceReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  received: VoiceRequest[] = [];
  private busy = 0;

  constructor() {
    FakeWorker.made.push(this);
  }

  postMessage(message: VoiceRequest, transfer: ArrayBuffer[]): void {
    const moved = structuredClone(message, { transfer });
    this.received.push(moved);
    this.busy += 1;
    FakeWorker.most = Math.max(FakeWorker.most, this.busy);
    setTimeout(() => {
      this.busy -= 1;
      if (this.terminated) return;
      const reply = FakeWorker.answer(moved);
      if (reply === 'crash') this.onerror?.();
      else this.onmessage?.({ data: reply });
    }, 1);
  }

  terminate(): void {
    this.terminated = true;
  }
}

const normal = FakeWorker.answer;

/** The module as a fresh page would see it. */
async function load() {
  vi.resetModules();
  return import('./voice-work');
}

beforeEach(() => {
  FakeWorker.made = [];
  FakeWorker.most = 0;
  FakeWorker.answer = normal;
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => vi.unstubAllGlobals());

describe('voice-work', () => {
  it('does the same as on this thread, and leaves the samples with the caller', async () => {
    const { listenForPitch, tuneInBackground } = await load();
    const samples = voice.slice();
    const right = voice.map((x) => x / 2);
    expect(await listenForPitch(samples, RATE)).toEqual(pitch);
    expect(await tuneInBackground([samples, right], RATE, pitch, SETTINGS)).toEqual(
      tuneVoice([voice, right], RATE, pitch, SETTINGS),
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
    const sent = FakeWorker.made[0]!.received[0]!.job.channels[0]!;
    expect(sent.buffer.byteLength).toBe(voice.byteLength);
    expect(long.length).toBe(voice.length * 4);
  });

  it('takes several requests in order, one at a time', async () => {
    const { listenForPitch, tuneInBackground } = await load();
    const done: string[] = [];
    await Promise.all([
      tuneInBackground([voice], RATE, pitch, SETTINGS).then(() => done.push('first')),
      listenForPitch(voice, RATE).then(() => done.push('second')),
      tuneInBackground([voice], RATE, pitch, { ...SETTINGS, strength: 0 }).then(([out]) => {
        expect(out).toEqual(voice);
        done.push('third');
      }),
    ]);
    expect(done).toEqual(['first', 'second', 'third']);
    expect(FakeWorker.most).toBe(1);
  });

  it('falls back to this thread when the worker crashes, for good', async () => {
    const { listenForPitch, tuneInBackground } = await load();
    FakeWorker.answer = () => 'crash';
    const [track, tuned] = await Promise.all([
      listenForPitch(voice, RATE),
      tuneInBackground([voice], RATE, pitch, SETTINGS),
    ]);
    expect(track).toEqual(pitch);
    expect(tuned).toEqual(tuneVoice([voice], RATE, pitch, SETTINGS));
    expect(FakeWorker.made.length).toBe(1);
    expect(FakeWorker.made[0]!.terminated).toBe(true);
    expect(FakeWorker.made[0]!.received.length).toBe(1);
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

  it('rejects when the work fails, and carries on with the next', async () => {
    const { listenForPitch } = await load();
    FakeWorker.answer = ({ request }) => ({ request, error: 'RangeError: out of memory' });
    const failed = listenForPitch(voice, RATE);
    await expect(failed).rejects.toThrow('out of memory');
    FakeWorker.answer = normal;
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
