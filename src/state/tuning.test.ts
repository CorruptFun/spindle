import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PitchTrack, TuneSettings } from '@/analysis';
import type { AudioEvent, SongScore } from '@/engine/tracks/types';
import {
  addAudioTrack,
  deleteClip,
  newSong,
  NO_TUNING,
  placeClip,
  setTuning,
  tunedBufferId,
  type Scale,
  type Tracks,
  type Tuning,
} from '@/studio/tracks';
import { createTuner } from './tuning';

/** Work that is done when the test says so. */
interface Job {
  readonly kind: 'listen' | 'tune';
  readonly settings?: TuneSettings;
  readonly finish: () => Promise<void>;
  readonly fail: () => Promise<void>;
}
const jobs: Job[] = [];

function job<T>(kind: Job['kind'], result: T, settings?: TuneSettings): Promise<T> {
  return new Promise((resolve, reject) => {
    const settle = async (done: () => void) => {
      done();
      await vi.advanceTimersByTimeAsync(0);
    };
    jobs.push({
      kind,
      settings,
      finish: () => settle(() => resolve(result)),
      fail: () => settle(() => reject(new Error('no memory'))),
    });
  });
}

const PITCH: PitchTrack = { hopSec: 0.005, hz: new Float32Array(4), level: new Float32Array(4) };

vi.mock('@/analysis/voice-work', () => ({
  listenForPitch: vi.fn(() => job('listen', PITCH)),
  tuneInBackground: vi.fn(
    (channels: Float32Array[], _rate: number, _pitch: PitchTrack, settings: TuneSettings) =>
      job(
        'tune',
        channels.map((samples) => samples.map((x) => x / 2)),
        settings,
      ),
  ),
}));

class FakeBuffer {
  readonly data: Float32Array<ArrayBuffer>[];
  readonly length: number;
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  constructor(options: { length: number; numberOfChannels: number; sampleRate: number }) {
    this.length = options.length;
    this.numberOfChannels = options.numberOfChannels;
    this.sampleRate = options.sampleRate;
    this.data = Array.from(
      { length: options.numberOfChannels },
      () => new Float32Array(options.length),
    );
  }
  getChannelData(channel: number) {
    return this.data[channel]!;
  }
}

const recording = (channels = 1) => {
  const buffer = new FakeBuffer({ length: 100, numberOfChannels: channels, sampleRate: 1000 });
  for (const samples of buffer.data) samples.fill(0.5);
  return buffer as unknown as AudioBuffer;
};

const ON: Tuning = { ...NO_TUNING, on: true, strength: 1, speedMs: 0 };

/** Audio tracks named by what is on them: `withTakes('a', 'b c')` is two, the second with two takes. */
function withTakes(...rows: string[]): Tracks {
  let tracks = newSong('Song').tracks;
  for (const row of rows) {
    tracks = addAudioTrack(tracks);
    const trackId = tracks.at(-1)!.id;
    row.split(' ').forEach((takeId, index) => {
      const place = { offsetSec: 0, lengthSec: 0.1, fadeInSec: 0, fadeOutSec: 0 };
      const clip = { id: `${trackId} ${takeId}`, takeId, start: index * 4, ...place };
      tracks = placeClip(tracks, trackId, clip, { bpm: 120, takes: [] });
    });
  }
  return tracks;
}

const trackIds = (tracks: Tracks) =>
  tracks.filter((track) => track.kind === 'audio').map(({ id }) => id);
const tune = (tracks: Tracks, change: Partial<Tuning> = ON) =>
  trackIds(tracks).reduce((all, id) => setTuning(all, id, change), tracks);
/** What a track's tuned recordings are called now. */
const nameOf = (takeId: string, change: Partial<Tuning> = {}, scale: Scale | null = null) =>
  tunedBufferId(takeId, { ...ON, ...change }, scale);

const plainScore = (...events: [stripId: string, bufferId: string][]) =>
  ({
    events: events.map(([stripId, bufferId]) => ({ stripId, bufferId }) as AudioEvent),
  }) as unknown as SongScore;

function setUp() {
  const audio = new Map<string, AudioBuffer>([
    ['a', recording()],
    ['b', recording(2)],
  ]);
  const given = new Map<string, AudioBuffer>();
  const seen = { working: [] as string[], changes: 0, failed: [] as string[] };
  const tuner = createTuner({
    audioOf: (takeId) => audio.get(takeId),
    give: (id, buffer) => void (buffer ? given.set(id, buffer) : given.delete(id)),
    onChange: () => void (seen.changes += 1),
    onWorking: (ids) => void (seen.working = [...ids]),
    onFailed: (takeId) => void seen.failed.push(takeId),
  });
  const update = (tracks: Tracks, scale: Scale | null = null) => tuner.update({ tracks, scale });
  /** What a track would play for a take. */
  const heard = (tracks: Tracks, takeId: string, row = 0) =>
    tuner.standIn(plainScore([trackIds(tracks)[row]!, takeId])).events[0]!.bufferId;
  return { tuner, audio, given, seen, update, heard };
}

const pause = () => vi.advanceTimersByTimeAsync(1000);

/** Finish everything that is asked for until nothing more is. */
async function finishAll(): Promise<void> {
  while (jobs.length > 0) await jobs.shift()!.finish();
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

describe('tuning a track', () => {
  it('does nothing while it is off', async () => {
    const { update, seen } = setUp();
    update(withTakes('a'));
    await pause();
    expect(jobs).toHaveLength(0);
    expect(seen.working).toEqual([]);
  });

  it('listens to a take, tunes it, and hands over what comes out', async () => {
    const { tuner, update, given, seen } = setUp();
    const tracks = tune(withTakes('a'));
    update(tracks);
    expect(seen.working).toEqual(trackIds(tracks));
    expect(tuner.ready(nameOf('a'))).toBe(false);
    await pause();
    expect(jobs.map(({ kind }) => kind)).toEqual(['listen']);
    await jobs.shift()!.finish();
    expect(jobs).toMatchObject([
      { kind: 'tune', settings: { strength: 1, speedMs: 0, notes: null } },
    ]);
    await jobs.shift()!.finish();

    expect(tuner.ready(nameOf('a'))).toBe(true);
    const tuned = given.get(nameOf('a'))!;
    expect(tuned).toMatchObject({ length: 100, numberOfChannels: 1, sampleRate: 1000 });
    expect(tuned.getChannelData(0)[50]).toBe(0.25);
    expect(seen).toEqual({ working: [], changes: 1, failed: [] });
  });

  it('works on every take that is heard, one after the other', async () => {
    const { update, given } = setUp();
    update(tune(withTakes('a b')));
    await pause();
    expect(jobs).toHaveLength(1);
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('a'), nameOf('b')]);
    expect(given.get(nameOf('b'))!.numberOfChannels).toBe(2);
  });

  it('makes one version for each way that a take is tuned', async () => {
    const { update, given, heard } = setUp();
    const both = tune(withTakes('a', 'a'));
    const tracks = setTuning(both, trackIds(both)[1]!, { strength: 0.5 });
    update(tracks);
    await pause();
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('a'), nameOf('a', { strength: 0.5 })]);
    expect(heard(tracks, 'a', 0)).toBe(nameOf('a'));
    expect(heard(tracks, 'a', 1)).toBe(nameOf('a', { strength: 0.5 }));
  });

  it('waits for a recording that is still being read, and leaves out one that never comes', async () => {
    const { tuner, update, audio, given, seen } = setUp();
    const tracks = tune(withTakes('late'));
    update(tracks);
    await pause();
    expect(jobs).toHaveLength(0);
    expect(seen.working).toEqual([]);
    expect(await tuner.settled(trackIds(tracks))).toBeNull();

    audio.set('late', recording());
    update(tracks);
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('late')]);
  });
});

describe('changing how it is tuned', () => {
  it('waits for a slider to rest, then makes only what it was left at', async () => {
    const { update } = setUp();
    const tracks = tune(withTakes('a'));
    for (let strength = 0; strength <= 1; strength += 0.05) {
      update(tune(tracks, { strength }));
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(jobs).toHaveLength(0);
    update(tune(tracks, { strength: 0.3 }));
    await pause();
    await jobs.shift()!.finish();
    expect(jobs).toMatchObject([{ settings: { strength: 0.3 } }]);
  });

  it('plays the last finished version until the new one is there, then gives it back', async () => {
    const { tuner, update, given, heard, seen } = setUp();
    const first = tune(withTakes('a'));
    update(first);
    await pause();
    await finishAll();

    const second = tune(first, { speedMs: 200 });
    update(second);
    expect(tuner.ready(nameOf('a', { speedMs: 200 }))).toBe(false);
    expect(heard(second, 'a')).toBe(nameOf('a'));
    expect(seen.working).toEqual(trackIds(second));
    await pause();
    // It has been listened to already.
    expect(jobs.map(({ kind }) => kind)).toEqual(['tune']);
    expect([...given.keys()]).toEqual([nameOf('a')]);
    await finishAll();
    expect(heard(second, 'a')).toBe(nameOf('a', { speedMs: 200 }));
    expect([...given.keys()]).toEqual([nameOf('a', { speedMs: 200 })]);
  });

  it('drops what is out of date by the time it is done', async () => {
    const { update, given, seen } = setUp();
    const tracks = tune(withTakes('a'));
    update(tracks);
    await pause();
    await jobs.shift()!.finish();
    const late = jobs.shift()!;
    update(tune(tracks, { strength: 0.2 }));
    update(tune(tracks, { strength: 0.4 }));
    await pause();
    // The worker is still on the old one.
    expect(jobs).toHaveLength(0);
    await late.finish();
    expect(given.size).toBe(0);
    expect(jobs).toMatchObject([{ kind: 'tune', settings: { strength: 0.4 } }]);
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('a', { strength: 0.4 })]);
    expect(seen.working).toEqual([]);
  });

  it('listens only once, even when the slider moves while it does', async () => {
    const { update } = setUp();
    const tracks = tune(withTakes('a'));
    update(tracks);
    await pause();
    update(tune(tracks, { strength: 0.2 }));
    await jobs.shift()!.finish();
    expect(jobs).toHaveLength(0);
    await pause();
    expect(jobs).toMatchObject([{ kind: 'tune', settings: { strength: 0.2 } }]);
  });

  it('is there at once when a slider goes back to where it was', async () => {
    const { update, heard, seen } = setUp();
    const tracks = tune(withTakes('a'));
    update(tracks);
    await pause();
    await finishAll();
    update(tune(tracks, { strength: 0.2 }));
    update(tracks);
    expect(seen.working).toEqual([]);
    expect(heard(tracks, 'a')).toBe(nameOf('a'));
    await pause();
    expect(jobs).toHaveLength(0);
  });

  it('goes to the notes of another scale', async () => {
    const { update, given, heard } = setUp();
    const tracks = tune(withTakes('a'));
    update(tracks);
    await pause();
    await finishAll();
    const scale: Scale = { root: 2, mode: 'minor' };
    update(tracks, scale);
    expect(heard(tracks, 'a')).toBe(nameOf('a'));
    await pause();
    expect(jobs).toMatchObject([{ kind: 'tune', settings: { notes: [0, 2, 4, 5, 7, 9, 10] } }]);
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('a', {}, scale)]);
  });
});

describe('memory', () => {
  it('is given back when tuning is switched off, and when nothing plays the take any more', async () => {
    const { tuner, update, given, heard } = setUp();
    const tracks = tune(withTakes('a b'));
    update(tracks);
    await pause();
    await finishAll();
    expect(given.size).toBe(2);
    const [trackId] = trackIds(tracks);
    const without = deleteClip(tracks, `${trackId} b`);
    update(without);
    expect([...given.keys()]).toEqual([nameOf('a')]);
    const off = tune(without, { on: false });
    update(off);
    expect(given.size).toBe(0);
    expect(tuner.ready(nameOf('a'))).toBe(false);
    expect(heard(off, 'a')).toBe('a');
  });

  it('is given back when the song is put away, whatever is still being made', async () => {
    const { tuner, update, given, seen } = setUp();
    update(tune(withTakes('a b')));
    await pause();
    await jobs.shift()!.finish();
    await jobs.shift()!.finish();
    expect(given.size).toBe(1);
    const late = jobs.shift()!;
    tuner.clear();
    expect(given.size).toBe(0);
    expect(seen.working).toEqual([]);
    const changes = seen.changes;
    await late.finish();
    expect(jobs).toHaveLength(0);
    expect(given.size).toBe(0);
    expect(seen.changes).toBe(changes);
  });
});

describe('a take that cannot be tuned', () => {
  it('does not go on sounding as it was tuned before', async () => {
    const { update, given, heard, seen } = setUp();
    const tracks = tune(withTakes('a'));
    update(tracks);
    await pause();
    await finishAll();
    const next = tune(tracks, { strength: 0.2 });
    update(next);
    await pause();
    await jobs.shift()!.fail();
    expect(heard(next, 'a')).toBe('a');
    expect(given.size).toBe(0);
    expect(seen).toEqual({ working: [], changes: 2, failed: ['a'] });
  });

  it('is said once, played as it was recorded, and tried again when tuning is switched on again', async () => {
    const { tuner, update, seen, heard } = setUp();
    const tracks = tune(withTakes('a b'));
    update(tracks);
    await pause();
    await jobs.shift()!.finish();
    await jobs.shift()!.fail();
    // The other one is still made.
    await finishAll();
    expect(seen).toMatchObject({ failed: ['a'], working: [] });
    expect(heard(tracks, 'a')).toBe('a');
    expect(heard(tracks, 'b')).toBe(nameOf('b'));
    expect(await tuner.settled(trackIds(tracks))).toBe('a');

    update(tracks);
    await pause();
    expect(jobs).toHaveLength(0);
    update(tune(tracks, { on: false }));
    update(tracks);
    await pause();
    await finishAll();
    expect(seen.failed).toEqual(['a']);
    expect(heard(tracks, 'a')).toBe(nameOf('a'));
    expect(await tuner.settled(trackIds(tracks))).toBeNull();
  });
});

describe('waiting for it', () => {
  it('lasts until the tracks asked about are done, and no longer', async () => {
    const { tuner, update } = setUp();
    const tracks = tune(withTakes('a', 'b'));
    update(tracks);
    const [first, second] = trackIds(tracks);
    let done = '';
    void tuner.settled([first!]).then(() => (done += '1'));
    void tuner.settled([second!]).then(() => (done += '2'));
    await pause();
    expect(done).toBe('');
    await jobs.shift()!.finish();
    await jobs.shift()!.finish();
    expect(done).toBe('1');
    await finishAll();
    expect(done).toBe('12');
  });

  it('ends when the song is put away', async () => {
    const { tuner, update } = setUp();
    const tracks = tune(withTakes('a'));
    update(tracks);
    const waiting = tuner.settled(trackIds(tracks));
    tuner.clear();
    expect(await waiting).toBeNull();
  });
});
