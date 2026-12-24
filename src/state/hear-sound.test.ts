import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAIN_PAD } from '@/studio/types';

const RATE = 8000;
const { desk, sources } = vi.hoisted(() => ({
  desk: { audio: null as unknown, engine: null as unknown },
  sources: [] as {
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    buffer: { length: number } | null;
    onended: (() => void) | null;
  }[],
}));
vi.mock('./tracks', () => ({
  padDesk: () => ({ audioOf: () => desk.audio }),
  soundDesk: () => ({ engine: () => desk.engine }),
}));

const { hearSound, stopHearing } = await import('./hear-sound');
const { useStudio } = await import('./studio');

const part = { ...PLAIN_PAD, takeId: 'a', name: 'Part 1', startSec: 0.25, lengthSec: 0.5 };

beforeEach(() => {
  sources.length = 0;
  vi.stubGlobal(
    'AudioBuffer',
    class {
      readonly length: number;
      constructor(options: { length: number }) {
        this.length = options.length;
      }
      getChannelData() {
        return new Float32Array(this.length);
      }
    },
  );
  desk.audio = { sampleRate: RATE, channels: [new Float32Array(RATE).fill(0.2)] };
  desk.engine = {
    resume: vi.fn(async () => {}),
    mixer: { songInput: {} },
    context: {
      sampleRate: RATE,
      createBufferSource: () => {
        const source = {
          buffer: null,
          onended: null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        sources.push(source);
        return source;
      },
    },
  };
});

describe('hearing a part of a recording', () => {
  it('plays just that part, and says when it is over', () => {
    const over = vi.fn();
    expect(hearSound(part, over)).toBe(true);
    expect(sources[0]!.start).toHaveBeenCalled();
    expect(sources[0]!.buffer!.length).toBe(RATE / 2);
    expect(over).not.toHaveBeenCalled();
    sources[0]!.onended!();
    expect(over).toHaveBeenCalledTimes(1);
  });

  it('has one that is to last so many beats last them at the tempo of the song', () => {
    const { bpm } = useStudio.getState().project;
    hearSound({ ...part, fitBeats: 1.5 });
    expect(sources[0]!.buffer!.length).toBe(Math.round((1.5 * 60 * RATE) / bpm));
    stopHearing();
  });

  it('stops the one before it', () => {
    const over = vi.fn();
    hearSound(part, over);
    hearSound({ ...part, startSec: 0 });
    expect(sources[0]!.stop).toHaveBeenCalled();
    expect(over).toHaveBeenCalledTimes(1);
    stopHearing();
    expect(sources[1]!.stop).toHaveBeenCalled();
    stopHearing();
  });

  it('plays nothing when the recording is not in memory', () => {
    desk.audio = null;
    expect(hearSound(part)).toBe(false);
    expect(sources).toHaveLength(0);
  });
});
