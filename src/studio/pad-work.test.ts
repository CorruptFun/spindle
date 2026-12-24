import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PadReply, PadRequest } from './pad-work';
import { cutPad } from './pads';
import { PLAIN_PAD, type OwnPad } from './types';

const RATE = 8000;
const PAD: OwnPad = {
  ...PLAIN_PAD,
  takeId: 'take',
  name: 'Mine',
  startSec: 0.0501,
  lengthSec: 0.2,
  semitones: 3,
  level: 0.75,
};
const tone = (hz: number) =>
  Float32Array.from({ length: RATE / 2 }, (_, i) => Math.sin((i * hz * 2 * Math.PI) / RATE) / 2);
const AUDIO = { sampleRate: RATE, channels: [tone(200), tone(300)] };

/** A worker on this thread, which moves what it is sent as a real one does. */
class FakeWorker {
  static made: FakeWorker[] = [];
  static answer: (request: PadRequest) => PadReply | 'crash';

  onmessage: ((event: { data: PadReply }) => void) | null = null;
  onerror: (() => void) | null = null;
  received: PadRequest[] = [];
  terminated = false;

  constructor() {
    FakeWorker.made.push(this);
  }

  postMessage(message: PadRequest, transfer: ArrayBuffer[]): void {
    const moved = structuredClone(message, { transfer });
    this.received.push(moved);
    setTimeout(() => {
      const reply = FakeWorker.answer(moved);
      if (reply === 'crash') this.onerror?.();
      else this.onmessage?.({ data: reply });
    }, 1);
  }

  terminate(): void {
    this.terminated = true;
  }
}

/** The module as a fresh page would see it. */
async function load() {
  vi.resetModules();
  return import('./pad-work');
}

beforeEach(() => {
  FakeWorker.made = [];
  FakeWorker.answer = ({ request, pad, audio, sampleRate, bpm }) => ({
    request,
    sound: cutPad(pad, audio, sampleRate, bpm),
  });
  vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => vi.unstubAllGlobals());

describe('cutting a pad aside', () => {
  it('gives the same sound, sends only the stretch, and leaves the recording alone', async () => {
    const { cutPadAside } = await load();
    const sound = await cutPadAside(PAD, AUDIO, 2 * RATE);
    expect(sound).toEqual(cutPad(PAD, AUDIO, 2 * RATE));
    expect(FakeWorker.made[0]!.received[0]!.audio.channels[0]).toHaveLength(0.2 * RATE);
    expect(AUDIO.channels[0]).toHaveLength(RATE / 2);
  });

  it('gives the same loop, fitted to the tempo, with what is around it sent along', async () => {
    const { cutPadAside } = await load();
    for (const more of [
      { mode: 'loop' as const },
      { mode: 'loop' as const, reverse: true, semitones: 7 },
      { mode: 'loop' as const, fitBeats: 1 },
      { fitBeats: 1, reverse: true },
    ]) {
      const pad = { ...PAD, ...more };
      const [there, here] = [
        await cutPadAside(pad, AUDIO, RATE, 170),
        cutPad(pad, AUDIO, RATE, 170),
      ];
      expect(there).toEqual(here);
    }
  });

  it('answers each request with its own sound', async () => {
    const { cutPadAside } = await load();
    const higher = { ...PAD, semitones: 12 };
    const [low, high] = await Promise.all([
      cutPadAside(PAD, AUDIO, RATE),
      cutPadAside(higher, AUDIO, RATE),
    ]);
    expect(low).toEqual(cutPad(PAD, AUDIO, RATE));
    expect(high).toEqual(cutPad(higher, AUDIO, RATE));
    expect(FakeWorker.made).toHaveLength(1);
  });

  it('does it here when the worker breaks down, and from then on', async () => {
    const { cutPadAside } = await load();
    FakeWorker.answer = () => 'crash';
    const both = await Promise.all([cutPadAside(PAD, AUDIO, RATE), cutPadAside(PAD, AUDIO, RATE)]);
    expect(both).toEqual([cutPad(PAD, AUDIO, RATE), cutPad(PAD, AUDIO, RATE)]);
    expect(FakeWorker.made[0]!.terminated).toBe(true);
    await cutPadAside(PAD, AUDIO, RATE);
    expect(FakeWorker.made).toHaveLength(1);
  });

  it('does it here where there are no workers', async () => {
    vi.stubGlobal('Worker', undefined);
    const { cutPadAside, catchBreath } = await load();
    expect(await cutPadAside(PAD, AUDIO, RATE)).toEqual(cutPad(PAD, AUDIO, RATE));
    // Then the screen has its turn between one and the next.
    let turns = 0;
    setTimeout(() => (turns += 1), 0);
    await catchBreath();
    expect(turns).toBe(1);
  });
});
