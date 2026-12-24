import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PcmAudio } from '@/engine/core/types';
import type { InstrumentSound } from '@/engine/tracks/types';
import {
  addNoteTrack,
  buildScore,
  newSong,
  sampleBufferId,
  setSample,
  setVoice,
  type Take,
  type Tracks,
} from '@/studio/tracks';
import { defaultProject } from '@/studio';
import { PLAIN_PAD, type OwnPad } from '@/studio/types';
import { createInstruments } from './instruments';

/** Sounds that are made when the test says so. */
const jobs: { sound: OwnPad; finish: () => Promise<void>; fail: () => Promise<void> }[] = [];

vi.mock('@/studio/pad-work', () => ({
  cutPadAside: vi.fn(
    (sound: OwnPad, audio: PcmAudio, sampleRate: number) =>
      new Promise((resolve, reject) => {
        const settle = async (done: () => void) => {
          done();
          await vi.advanceTimersByTimeAsync(0);
        };
        const channels = audio.channels.map((all) => all.map((x) => x / 2));
        jobs.push({
          sound,
          finish: () => settle(() => resolve({ audio: { sampleRate, channels } })),
          fail: () => settle(() => reject(new Error('no memory'))),
        });
      }),
  ),
}));

class FakeBuffer {
  readonly data: Float32Array[];
  readonly length: number;
  constructor(options: { length: number; numberOfChannels: number; sampleRate: number }) {
    this.length = options.length;
    this.data = Array.from(
      { length: options.numberOfChannels },
      () => new Float32Array(options.length),
    );
  }
  getChannelData(channel: number) {
    return this.data[channel]!;
  }
}

const RATE = 1000;
const takes: Take[] = ['bark', 'other'].map((id) => ({
  id,
  name: id,
  kind: 'recording',
  sampleRate: RATE,
  frames: 1000,
  channels: 1,
  createdAt: 1,
}));
const bark: OwnPad = { ...PLAIN_PAD, takeId: 'bark', name: 'Bark', startSec: 0, lengthSec: 1 };

/** A track for each sound, called t0, t1 and so on. */
const playing = (...sounds: OwnPad[]): Tracks =>
  sounds.reduce<Tracks>(
    (tracks, sound, i) =>
      setSample(addNoteTrack(tracks, 'bass', `t${i}`), `t${i}`, { sound, rootMidi: 60 }, takes),
    newSong('Song').tracks,
  );

function host() {
  /** What has been read. Null for what cannot be. */
  const audio = new Map<string, PcmAudio | null>(
    takes.map(({ id }) => [id, { sampleRate: RATE, channels: [new Float32Array(1000).fill(1)] }]),
  );
  const given = new Map<string, AudioBuffer>();
  const missing: string[][] = [];
  const onChange = vi.fn();
  const instruments = createInstruments({
    sampleRate: () => RATE,
    audioOf: (takeId) => audio.get(takeId),
    give: (id, buffer) => void (buffer ? given.set(id, buffer) : given.delete(id)),
    onChange,
    onMissing: (trackIds) => void missing.push([...trackIds].sort()),
  });
  const heard = (tracks: Tracks): InstrumentSound | undefined =>
    instruments.standIn(buildScore(tracks, defaultProject()), tracks).instruments.get('t0');
  return { instruments, audio, given, missing, onChange, heard };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  jobs.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the sounds of own instruments', () => {
  it('are made aside, once for each, and handed to the player', async () => {
    const { instruments, given, missing, onChange } = host();
    const tracks = playing(bark, bark, { ...bark, semitones: 3 });
    instruments.update(tracks);
    instruments.update(tracks);
    expect(missing).toEqual([['t0', 't1', 't2']]);
    expect(jobs).toHaveLength(1);
    await jobs[0]!.finish();
    expect([...given.keys()]).toEqual([sampleBufferId(bark)]);
    expect(given.get(sampleBufferId(bark))!.getChannelData(0)[5]).toBe(0.5);
    expect(missing.at(-1)).toEqual(['t2']);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(jobs).toHaveLength(2);
    await jobs[1]!.finish();
    expect(given.size).toBe(2);
    expect(missing.at(-1)).toEqual([]);
    expect([...instruments.buffers.keys()]).toEqual([...given.keys()]);
    instruments.update(tracks);
    expect(jobs).toHaveLength(2);
  });

  it('are given back when nobody plays them any more', async () => {
    const { instruments, given } = host();
    const tracks = playing(bark);
    instruments.update(tracks);
    await jobs[0]!.finish();
    instruments.update(setVoice(tracks, 't0', 'bass'));
    expect(given.size).toBe(0);
    instruments.update(tracks);
    expect(jobs).toHaveLength(2);
    await jobs[1]!.finish();
    instruments.clear();
    expect(given.size).toBe(0);
  });

  it('are the last one made of the same recording while a newer one is on its way', async () => {
    const { instruments, given, heard } = host();
    instruments.update(playing(bark));
    await jobs[0]!.finish();
    const higher = { ...bark, semitones: 2 };
    instruments.update(playing(higher));
    expect(heard(playing(higher))).toMatchObject({ bufferId: sampleBufferId(bark) });
    await jobs[1]!.finish();
    expect(heard(playing(higher))).toMatchObject({ bufferId: sampleBufferId(higher) });
    expect([...given.keys()]).toEqual([sampleBufferId(higher)]);
    // Another recording is another sound: not that of the first until it is there.
    const other = { ...bark, takeId: 'other' };
    instruments.update(playing(other));
    expect(heard(playing(other))).toMatchObject({ bufferId: sampleBufferId(other) });
    expect(given.size).toBe(0);
  });

  it('are only the newest of many asked for one after the other', async () => {
    const { instruments, given } = host();
    for (const semitones of [0, 1, 2, 3]) instruments.update(playing({ ...bark, semitones }));
    await jobs[0]!.finish();
    expect(jobs.map(({ sound }) => sound.semitones)).toEqual([0, 3]);
    // The first is not what anyone asks for any more, but it is that recording.
    await jobs[1]!.finish();
    expect([...given.keys()]).toEqual([sampleBufferId({ ...bark, semitones: 3 })]);
  });

  it('wait for their recording', async () => {
    const { instruments, audio, missing, heard } = host();
    const found = audio.get('bark')!;
    audio.delete('bark');
    instruments.update(playing(bark));
    expect(jobs).toHaveLength(0);
    expect(missing).toEqual([['t0']]);
    // Silent until then: a piano for a moment would be a fright.
    expect(heard(playing(bark))).toMatchObject({ bufferId: sampleBufferId(bark) });
    audio.set('bark', found);
    instruments.update(playing(bark));
    expect(jobs).toHaveLength(1);
  });

  it('are the voice of the track when their recording cannot be read, or no sound be made of it', async () => {
    const { instruments, audio, heard, onChange, missing } = host();
    audio.set('bark', null);
    instruments.update(playing(bark));
    expect(heard(playing(bark))).toBe('bass');
    const other = playing({ ...bark, takeId: 'other' });
    instruments.update(other);
    await jobs[0]!.fail();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(heard(other)).toBe('bass');
    expect(missing).toEqual([['t0']]);
    // Not tried over and over, but again when it is asked for afresh.
    instruments.update(other);
    expect(jobs).toHaveLength(1);
    instruments.update(playing());
    instruments.update(other);
    expect(jobs).toHaveLength(2);
  });

  it('can be waited for: only what is asked about, and it says what is not there', async () => {
    const { instruments, audio } = host();
    const tracks = playing(bark, { ...bark, takeId: 'other' });
    instruments.update(tracks);
    const [first, both] = [vi.fn(), vi.fn()];
    void instruments.settled(['t0']).then(first);
    void instruments.settled(['t0', 't1', 'nobody']).then(both);
    await jobs[0]!.finish();
    expect(first).toHaveBeenCalledWith(null);
    expect(both).not.toHaveBeenCalled();
    await jobs[1]!.fail();
    expect(both).toHaveBeenCalledWith('t1');
    await expect(instruments.settled(['t0'])).resolves.toBeNull();
    await expect(instruments.settled([])).resolves.toBeNull();
    audio.set('bark', null);
    instruments.clear();
    instruments.update(tracks);
    await expect(instruments.settled(['t0'])).resolves.toBe('t0');
  });

  it('are not for a song that was put away meanwhile', async () => {
    const { instruments, given, onChange } = host();
    instruments.update(playing(bark));
    const waited = instruments.settled(['t0']);
    instruments.clear();
    await expect(waited).resolves.toBeNull();
    await jobs[0]!.finish();
    expect(given.size).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('leave a score alone that has none of them', () => {
    const { instruments } = host();
    const tracks = addNoteTrack(newSong('Song').tracks, 'bass', 't0');
    const score = buildScore(tracks, defaultProject());
    expect(instruments.standIn(score, tracks)).toBe(score);
  });
});
