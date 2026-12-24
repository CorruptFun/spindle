import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SongPlayer } from './SongPlayer';
import type { SongScore } from './types';

/** Takes any call and any setting: whatever is asked of it is another of its kind. */
function anything(): unknown {
  const parts = new Map<PropertyKey, unknown>();
  return new Proxy(() => undefined, {
    get: (_, key) => {
      if (key === Symbol.toPrimitive) return () => 0;
      if (!parts.has(key)) parts.set(key, anything());
      return parts.get(key);
    },
    set: (_, key, value) => parts.set(key, value) !== undefined,
    apply: () => anything(),
  });
}

/** A context with a clock that is set by hand, which writes down when its oscillators start. */
function fakeContext(sampleRate: number, currentTime: number) {
  const beeps: number[] = [];
  const own: Record<PropertyKey, unknown> = {
    sampleRate,
    currentTime,
    outputLatency: 0,
    createOscillator: () => {
      const tone = anything() as { start: unknown };
      tone.start = (at: number) => beeps.push(at);
      return tone;
    },
  };
  const rest = anything() as Record<PropertyKey, unknown>;
  const context = new Proxy(own, { get: (_, key) => (key in own ? own[key] : rest[key]) });
  return { context: context as unknown as AudioContext, beeps, own };
}

const EMPTY: SongScore = {
  secPerBeat: 0.5,
  beatsPerBar: 4,
  endSec: 60,
  ringSec: 0,
  events: [],
  notes: [],
  instruments: new Map(),
  hits: [],
  drumStripId: 'drums',
  rides: new Map(),
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe.each([44_100, 48_000])('a song that is started, at %i Hz', (rate) => {
  /** Whenever it is pressed: the clock only ever stands at the start of a block. */
  const moments = [0, 1, 7, 333, 100_001].map((block) => (block * 128) / rate);

  it('begins with a whole block of the audio clock, as a file does', () => {
    for (const now of moments) {
      const { context, own } = fakeContext(rate, now);
      const player = new SongPlayer(context, anything() as AudioNode);
      player.setScore(EMPTY);
      const at = player.play({ fromSec: 2 });
      const blocks = (at * rate) / 128;
      expect(Math.abs(blocks - Math.round(blocks))).toBeLessThan(1e-6);
      expect(at - now).toBeGreaterThanOrEqual(0.05 - 1e-9);
      expect(at - now).toBeLessThan(0.05 + 129 / rate);
      own['currentTime'] = at + 0.25;
      expect(player.positionSec()).toBeCloseTo(2.25, 9);
      player.stop();
    }
  });

  it('is recorded from the beat that the count-in counts to', () => {
    for (const now of moments) {
      const { context, own, beeps } = fakeContext(rate, now);
      const player = new SongPlayer(context, anything() as AudioNode);
      player.setScore(EMPTY);
      player.setClick(true);
      const at = player.play({ fromSec: 2, countInBeats: 4, recording: true });
      while ((own['currentTime'] as number) < at + 1) {
        own['currentTime'] = (own['currentTime'] as number) + 0.025;
        vi.advanceTimersByTime(25);
      }
      const clicks = Array.from({ length: 6 }, (_, beat) => at + (beat - 4) * 0.5);
      clicks.forEach((click, i) => expect(beeps[i]).toBeCloseTo(click, 9));
      player.stop();
    }
  });
});
