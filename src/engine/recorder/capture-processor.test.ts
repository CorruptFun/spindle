import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CaptureCommand, CaptureMessage } from './protocol';

const RATE = 1000;
const BLOCK = 128;
const CHUNK = RATE / 4;

interface Processor {
  readonly port: { onmessage: ((event: { data: CaptureCommand }) => void) | null };
  process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean;
}

/** The processor as the audio thread runs it, with a clock the test sets. */
async function start() {
  const heard: { startFrame: number; samples: number[] }[] = [];
  let made: (new () => Processor) | undefined;
  vi.resetModules();
  vi.stubGlobal('sampleRate', RATE);
  vi.stubGlobal(
    'AudioWorkletProcessor',
    class {
      port = {
        onmessage: null,
        postMessage: (message: CaptureMessage) => {
          if (message.type !== 'chunk') return;
          const samples = [...message.samples.subarray(0, message.frames)];
          heard.push({ startFrame: message.startFrame, samples });
        },
      };
    },
  );
  vi.stubGlobal('registerProcessor', (_name: string, type: new () => Processor) => (made = type));
  // By a name the compiler does not follow: it knows nothing of the audio thread's globals.
  const path = '../worklets/capture.worklet';
  await import(/* @vite-ignore */ `${path}.ts`);
  const processor = new made!();
  /** A block whose samples are the frames they really are, at a time the browser claims it is. */
  const block = (first: number, claimed = first) => {
    vi.stubGlobal('currentFrame', claimed);
    const samples = Float32Array.from({ length: BLOCK }, (_, i) => first + i);
    processor.process([[samples]], [[new Float32Array(BLOCK)]]);
  };
  const send = (data: CaptureCommand) => processor.port.onmessage?.({ data });
  return { heard, block, send };
}

/** Everything that was handed over, in a row, and whether each sample is where it says it is. */
function joined(heard: readonly { startFrame: number; samples: number[] }[]) {
  const first = heard[0]!.startFrame;
  const all = heard.flatMap(({ samples }) => samples);
  return { first, all, wrong: all.filter((sample, i) => sample !== first + i) };
}

describe('the capture processor', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('hands over what came in, stamped with when', async () => {
    const { heard, block, send } = await start();
    block(0);
    send({ type: 'start', capture: 1 });
    for (let n = 1; n < 9; n += 1) block(n * BLOCK);
    send({ type: 'stop' });
    const { first, all, wrong } = joined(heard);
    expect(heard[0]!.samples).toHaveLength(CHUNK);
    expect({ first, length: all.length, wrong }).toEqual({ first: BLOCK, length: 1024, wrong: [] });
  });

  it('adds nothing when the browser says the same time twice', async () => {
    const { heard, block, send } = await start();
    block(0);
    send({ type: 'start', capture: 1 });
    for (let n = 1; n < 9; n += 1) block(n * BLOCK, (n % 3 === 0 ? n - 1 : n) * BLOCK);
    send({ type: 'stop' });
    const { all, wrong } = joined(heard);
    expect({ length: all.length, wrong }).toEqual({ length: 1024, wrong: [] });
  });

  it('begins at the right time when the first block has the time of the one before', async () => {
    const { heard, block, send } = await start();
    block(0);
    send({ type: 'start', capture: 1 });
    block(BLOCK, 0);
    block(2 * BLOCK);
    send({ type: 'stop' });
    expect(joined(heard)).toMatchObject({ first: BLOCK, wrong: [] });
  });

  it('puts silence where blocks were left out, so that the rest is on time', async () => {
    const { heard, block, send } = await start();
    send({ type: 'start', capture: 1 });
    block(0);
    block(3 * BLOCK);
    send({ type: 'stop' });
    const { all, wrong } = joined(heard);
    expect(all).toHaveLength(4 * BLOCK);
    expect(wrong).toHaveLength(2 * BLOCK);
    expect(all[3 * BLOCK]).toBe(3 * BLOCK);
  });
});
