import { describe, expect, it } from 'vitest';
import { MAX_SAMPLE_NOTES, SampleKeys } from './SampleKeys';
import type { SampleVoice } from './types';

const RATE = 48_000;

/** A gain as it was told to go: enough to know what it does at any time. */
class FakeParam {
  value = 1;
  events: { type: 'set' | 'ramp'; value: number; at: number }[] = [];
  setValueAtTime(value: number, at: number) {
    this.events.push({ type: 'set', value, at });
  }
  linearRampToValueAtTime(value: number, at: number) {
    this.events.push({ type: 'ramp', value, at });
  }
  cancelScheduledValues(at: number) {
    this.events = this.events.filter((event) => event.at < at);
  }
}

class FakeNode {
  readonly gain = new FakeParam();
  connected = false;
  connect(to: unknown) {
    this.connected = true;
    return to;
  }
  disconnect() {
    this.connected = false;
  }
}

class FakeSource extends FakeNode {
  buffer: unknown = null;
  loop = false;
  readonly playbackRate = { value: 1 };
  started: { at: number; offset: number } | null = null;
  stopsAt = Infinity;
  onended: (() => void) | null = null;
  start(at: number, offset = 0) {
    this.started = { at, offset };
  }
  stop(at = 0) {
    this.stopsAt = at;
  }
}

function setUp(change: Partial<SampleVoice> = {}, seconds = 2) {
  const sources: FakeSource[] = [];
  const gains: FakeNode[] = [];
  const context = {
    currentTime: 10,
    sampleRate: RATE,
    createGain: () => {
      gains.push(new FakeNode());
      return gains.at(-1);
    },
    createBufferSource: () => {
      sources.push(new FakeSource());
      return sources.at(-1);
    },
  };
  const keys = new SampleKeys(context as unknown as BaseAudioContext);
  const buffer = { duration: seconds, sampleRate: RATE } as AudioBuffer;
  keys.setVoice({ buffer, rootMidi: 60, loop: false, held: false, ...change });
  /** What the note's gate does: its own gain is the last one made. */
  const gate = () => gains.at(-1)!.gain;
  return { keys, context, sources, gains, gate, buffer };
}

describe('SampleKeys', () => {
  it('plays the recording at the pitch of the key', () => {
    const { keys, sources, buffer } = setUp();
    keys.noteOn(60, 0.8, 11);
    keys.noteOn(72, 0.8, 11);
    keys.noteOn(53, 0.8, 11);
    expect(sources.map((source) => source.playbackRate.value)).toEqual([1, 2, 2 ** (-7 / 12)]);
    expect(sources[0]).toMatchObject({ buffer, loop: false, started: { at: 11, offset: 0 } });
  });

  it('is in tune with the song when the recording lies between two keys', () => {
    const { keys, sources } = setUp({ rootMidi: 60.4 });
    keys.noteOn(60);
    expect(12 * Math.log2(sources[0]!.playbackRate.value)).toBeCloseTo(-0.4, 6);
  });

  it('sounds at once without a time, and never in the past', () => {
    const { keys, sources } = setUp();
    keys.noteOn(60);
    keys.noteOn(62, 1, 3);
    expect(sources.map((source) => source.started!.at)).toEqual([10, 10]);
  });

  it('is silent without a sound, off the keyboard, and for a key that was not struck', () => {
    const { keys, sources } = setUp();
    expect(keys.noteOn(20)).toBeNull();
    expect(keys.noteOn(109)).toBeNull();
    expect(keys.noteOn(60.5)).toBeNull();
    expect(keys.noteOn(60, 0)).toBeNull();
    keys.setVoice(null);
    expect(keys.voice).toBeNull();
    expect(keys.noteOn(60)).toBeNull();
    expect(sources).toHaveLength(0);
  });

  it('is louder the harder it is struck', () => {
    const { keys, gate } = setUp();
    const levels = [0.2, 0.8, 1].map((velocity, i) => {
      keys.noteOn(60 + i, velocity);
      return gate().value;
    });
    expect(levels[0]).toBeLessThan(0.2);
    expect(levels[1]).toBeGreaterThan(levels[0]! * 3);
    expect(levels[2]).toBe(1);
  });

  it('rings to its end when it is played once, whatever the key does', () => {
    const { keys, sources, gate } = setUp();
    const note = keys.noteOn(72, 1, 11)!;
    keys.noteOff(72, 11.1);
    keys.endNote(note, 11.2);
    expect(gate().events).toEqual([]);
    // An octave up it is over in half the time.
    expect(sources[0]!.stopsAt).toBe(12);
  });

  it('stops with the key when it is held, without a click', () => {
    const { keys, sources, gate } = setUp({ held: true });
    keys.noteOn(60, 1, 11);
    keys.noteOff(60, 11.5);
    const [from, to] = gate().events;
    expect(from).toEqual({ type: 'set', value: 1, at: 11.5 });
    expect(to).toMatchObject({ type: 'ramp', value: 0 });
    expect(to!.at - 11.5).toBeGreaterThan(0.01);
    expect(to!.at - 11.5).toBeLessThan(0.15);
    expect(sources[0]!.stopsAt).toBe(to!.at);
  });

  it('fades from the level it was struck at', () => {
    const { keys, gate } = setUp({ held: true });
    keys.noteOn(60, 0.5, 11);
    const { value } = gate();
    keys.noteOff(60, 11.5);
    expect(gate().events[0]).toEqual({ type: 'set', value, at: 11.5 });
  });

  it('goes round until the key comes up', () => {
    const { keys, sources } = setUp({ held: true, loop: true });
    keys.noteOn(60, 1, 11);
    expect(sources[0]!.loop).toBe(true);
    expect(sources[0]!.stopsAt).toBe(Infinity);
    keys.noteOff(60, 100);
    expect(sources[0]!.stopsAt).toBeGreaterThan(100);
    expect(sources[0]!.stopsAt).toBeLessThan(100.2);
  });

  it('never goes round for ever on a key that would not stop it', () => {
    const { keys, sources } = setUp({ held: false, loop: true });
    keys.noteOn(60, 1, 11);
    keys.noteOff(60, 12);
    expect(sources[0]!.stopsAt).toBeLessThan(12.2);
  });

  it('ends a held note where the song jumps, and never starts one that begins there', () => {
    const { keys, sources } = setUp({ held: true, loop: true });
    const held = keys.noteOn(60, 1, 11)!;
    const later = keys.noteOn(62, 1, 12)!;
    keys.endNote(held, 12);
    keys.endNote(later, 12);
    expect(sources[0]!.stopsAt).toBeGreaterThan(12);
    expect(sources[1]!.stopsAt).toBe(12);
  });

  it('comes in part way along for a note that began before', () => {
    const { keys, sources, gate } = setUp({ held: true });
    // An octave up, half a second into the note is a whole second into the recording.
    keys.noteOn(72, 1, 11, 0.5);
    expect(sources[0]!.started).toEqual({ at: 11, offset: 1 });
    expect(sources[0]!.stopsAt).toBe(11.5);
    expect(gate().events[0]).toEqual({ type: 'set', value: 0, at: 11 });
    // It was over before that.
    expect(keys.noteOn(72, 1, 11, 1.5)).toBeNull();
  });

  it('does not jump to its full level when it is ended while it still comes in', () => {
    const { keys, gate } = setUp({ held: true, loop: true });
    keys.noteOn(60, 1, 11);
    // It takes 3 ms to come in, and the same key is struck again after 1.
    const first = gate();
    keys.noteOn(60, 1, 11.001);
    expect(first.events).toEqual([
      { type: 'set', value: 0, at: 11 },
      { type: 'ramp', value: expect.closeTo(1 / 3, 5), at: 11.001 },
      { type: 'ramp', value: 0, at: expect.closeTo(11.031, 6) },
    ]);
  });

  it('finds its place in a sound that goes round', () => {
    const { keys, sources } = setUp({ held: true, loop: true });
    keys.noteOn(60, 1, 11, 5);
    expect(sources[0]!.started).toEqual({ at: 11, offset: 1 });
  });

  it('strikes the same key afresh instead of doubling it', () => {
    const { keys, sources } = setUp();
    keys.noteOn(60, 1, 11);
    keys.noteOn(60, 1, 11.5);
    expect(sources[0]!.stopsAt).toBeCloseTo(11.53, 6);
    expect(sources[1]!.stopsAt).toBe(13.5);
  });

  it('has room for 32 notes, and lets the oldest go for another', () => {
    const { keys, sources } = setUp();
    expect(MAX_SAMPLE_NOTES).toBeGreaterThanOrEqual(32);
    for (let i = 0; i <= MAX_SAMPLE_NOTES; i += 1) keys.noteOn(21 + i, 1, 11 + i / 1000);
    expect(sources[0]!.stopsAt).toBeLessThan(11.2);
    expect(sources.slice(1).filter((source) => source.stopsAt < 11.2)).toEqual([]);
  });

  it('holds notes on the pedal', () => {
    const { keys, context, sources } = setUp({ held: true, loop: true });
    keys.setSustain(true);
    keys.noteOn(60, 1, 10);
    keys.noteOff(60, 10);
    expect(sources[0]!.stopsAt).toBe(Infinity);
    context.currentTime = 12;
    keys.setSustain(false);
    expect(sources[0]!.stopsAt).toBeGreaterThan(12);
    expect(sources[0]!.stopsAt).toBeLessThan(12.2);
  });

  it('leaves notes that ring alone when it gets another sound', () => {
    const { keys, sources, buffer } = setUp();
    keys.noteOn(60);
    keys.setVoice({ buffer, rootMidi: 48, loop: false, held: false });
    keys.noteOn(62);
    expect(sources[0]!.stopsAt).toBe(12);
    expect(sources[1]!.playbackRate.value).toBeCloseTo(2 ** (14 / 12), 6);
  });

  it('clears up after a note that is over, and after itself', () => {
    const { keys, sources, gains } = setUp({ held: true, loop: true });
    keys.noteOn(60);
    keys.noteOn(62);
    sources[0]!.onended!();
    expect([sources[0]!.connected, sources[1]!.connected]).toEqual([false, true]);
    keys.dispose();
    expect(sources[1]!.connected).toBe(false);
    expect(gains.some((node) => node.connected)).toBe(false);
  });
});
