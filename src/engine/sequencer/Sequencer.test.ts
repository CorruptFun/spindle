import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PadBank } from '../sampler/PadBank';
import { PAD_COUNT, type PadSound } from '../sampler/types';
import { Sequencer } from './Sequencer';
import type { DrumPattern, StepMode } from './types';

const RATE = 48_000;
/** The first step sounds this long after start(). */
const FIRST = 0.04;
/** One sixteenth at 120. */
const STEP = 0.125;
const PAD = 2;

/** When a sound was started and stopped on the made-up audio clock. */
interface Played {
  start: number;
  stop: number;
}

/** An audio context that has a clock and remembers what was played, and makes no sound. */
function fakeContext() {
  const played: Played[] = [];
  const param = () => ({
    value: 0,
    cancelScheduledValues: () => undefined,
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: () => undefined,
    setTargetAtTime: () => undefined,
  });
  const node = () => ({ connect: () => undefined, disconnect: () => undefined, gain: param() });
  const context = {
    currentTime: 0,
    sampleRate: RATE,
    createGain: node,
    createBufferSource: () => {
      const voice: Played = { start: Infinity, stop: Infinity };
      played.push(voice);
      return {
        ...node(),
        playbackRate: param(),
        start: (when: number) => (voice.start = when),
        stop: (when: number) => (voice.stop = when),
      };
    },
  };
  return { context: context as unknown as BaseAudioContext & { currentTime: number }, played };
}

class FakeBuffer {
  readonly duration: number;
  private readonly samples: Float32Array;
  constructor({ length, sampleRate }: { length: number; sampleRate: number }) {
    this.duration = length / sampleRate;
    this.samples = new Float32Array(length);
  }
  getChannelData(): Float32Array {
    return this.samples;
  }
}

const sound = (more: Partial<PadSound>): PadSound => ({
  audio: { sampleRate: RATE, channels: [new Float32Array(6 * RATE)] },
  ...more,
});

function beat(mode: StepMode, ...lit: number[]) {
  const { context, played } = fakeContext();
  const pads = new PadBank(context);
  pads.setSound(PAD, sound({ held: mode === 'hold', loop: mode === 'loop' }));
  const sequencer = new Sequencer(context, pads);
  const lanes = Array.from({ length: PAD_COUNT }, (_, pad) =>
    Array.from({ length: 16 }, (_, step) => (pad === PAD && lit.includes(step) ? 1 : 0)),
  );
  sequencer.setTempo(120);
  sequencer.setPattern({ bars: 1, lanes } satisfies DrumPattern);
  sequencer.setPadModes(lanes.map((_, pad) => (pad === PAD ? mode : 'once')));
  sequencer.start();
  /** Let the clock run, with the scheduler waking on the way. */
  const until = (sec: number): void => {
    while (context.currentTime < sec - 1e-9) {
      const step = Math.min(0.005, sec - context.currentTime);
      context.currentTime += step;
      vi.advanceTimersByTime(step * 1000);
    }
  };
  // As the Studio does it while recording.
  const down = (): void => {
    pads.trigger(PAD);
    sequencer.recordHit(PAD, 1);
  };
  const up = (): void => {
    pads.release(PAD);
    sequencer.recordRelease(PAD);
  };
  /** What has been heard, with its beginning and its end. */
  const heard = (): Played[] => played.filter(({ start, stop }) => stop > start);
  return { sequencer, until, down, up, heard };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioBuffer', FakeBuffer);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a held pad that is recorded over', () => {
  it.each(['hold', 'loop'] as const)(
    'does not ring on when the finger is up again before the loop comes to it, %s',
    (mode) => {
      const { sequencer, until, down, up, heard } = beat(mode, 4);
      // The step sounds at 0.54, and has been handed out by now.
      const step = FIRST + 4 * STEP;
      until(step - 0.09);
      down();
      until(step - 0.02);
      up();
      until(step + 1);
      const voices = heard();
      expect(voices).toHaveLength(1);
      expect(voices[0]!.start).toBeCloseTo(step - 0.09, 6);
      expect(voices[0]!.stop).toBeLessThan(step);
      sequencer.dispose();
    },
  );

  it('goes on under the finger over the steps the loop had there, and ends with it', () => {
    const { sequencer, until, down, up, heard } = beat('hold', 4, 5);
    const step = FIRST + 4 * STEP;
    until(step - 0.05);
    down();
    until(step + 0.5);
    up();
    until(step + 1);
    expect(heard()).toHaveLength(1);
    expect(heard()[0]!.stop).toBeCloseTo(step + 0.5, 1);
    sequencer.dispose();
  });

  it('leaves a pad alone that nobody touches', () => {
    const { sequencer, until, heard } = beat('hold', 4, 5);
    until(1.5);
    const [voice, ...others] = heard();
    expect(others).toEqual([]);
    expect(voice!.start).toBeCloseTo(FIRST + 4 * STEP, 6);
    expect(voice!.stop).toBeCloseTo(FIRST + 6 * STEP, 6);
    sequencer.dispose();
  });
});
