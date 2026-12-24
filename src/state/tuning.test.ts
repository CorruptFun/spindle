import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Learned, PitchTrack, VoiceRecipe, WorkOptions } from '@/analysis';
import type { AudioEvent, SongScore } from '@/engine/tracks/types';
import {
  addAudioTrack,
  addBacking,
  changeBacking,
  changeTrack,
  deleteClip,
  newSong,
  NO_TUNING,
  placeClip,
  setClean,
  setPin,
  setTuning,
  voiceBufferId,
  type AudioTrack,
  type Scale,
  type Tracks,
  type Tuning,
} from '@/studio/tracks';
import { createTuner, type Unmade } from './tuning';

/** Work that is done when the test says so. */
interface Job {
  readonly kind: 'listen' | 'make';
  readonly recipe?: VoiceRecipe;
  /** What it was told about the take. */
  readonly known?: Learned;
  readonly channels: readonly Float32Array[];
  readonly learn: (learned: Learned) => Promise<void>;
  /** Finds out what there is to find out that it was not told, and is done. */
  readonly finish: () => Promise<void>;
  readonly fail: () => Promise<void>;
  readonly stopped: () => boolean;
}
const jobs: Job[] = [];

const PITCH: PitchTrack = { hopSec: 0.005, hz: new Float32Array(4), level: new Float32Array(4) };
const CLEAN_PITCH: PitchTrack = { ...PITCH };
/** Cleaned sound can be told from any other. */
const isBare = (samples: Float32Array) => samples[0] === 0.125;

vi.mock('@/analysis/voice-work', () => ({
  listenForPitch: (samples: Float32Array) =>
    new Promise<PitchTrack>((resolve, reject) => {
      jobs.push({
        kind: 'listen',
        channels: [samples],
        learn: () => Promise.resolve(),
        finish: () => settle(() => resolve(isBare(samples) ? CLEAN_PITCH : PITCH)),
        fail: () => settle(() => reject(new Error('no memory'))),
        stopped: () => false,
      });
    }),
  makeInBackground: (
    channels: readonly Float32Array[],
    _rate: number,
    recipe: VoiceRecipe,
    { known = {}, onLearn, signal }: WorkOptions = {},
  ) =>
    new Promise<Float32Array[]>((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('not wanted')));
      const clean = recipe.clean > 0;
      const { strength, vibrato, shift, formant, pins } = recipe.tune;
      const sings = strength > 0 || vibrato < 1 || shift !== 0 || formant !== 0 || pins.length > 0;
      let facts = known;
      const learn = (learned: Learned) => {
        facts = { ...facts, ...learned };
        onLearn?.(learned);
      };
      jobs.push({
        kind: 'make',
        recipe,
        known,
        channels,
        learn: (learned) => settle(() => learn(learned)),
        finish: () =>
          settle(() => {
            if (clean && !facts.bare) learn({ bare: channels.map((x) => x.map(() => 0.125)) });
            if ((sings || recipe.backing) && !facts.pitch) {
              learn({ pitch: clean ? CLEAN_PITCH : PITCH });
            }
            const made =
              recipe.backing && channels.length === 1 ? [channels[0]!, channels[0]!] : channels;
            resolve(made.map((samples) => samples.map((x) => x / 2)));
          }),
        fail: () => settle(() => reject(new Error('no memory'))),
        stopped: () => signal?.aborted ?? false,
      });
    }),
}));

async function settle(done: () => void): Promise<void> {
  done();
  await vi.advanceTimersByTimeAsync(0);
}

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
  versionOf(tune(withTakes(takeId), { ...ON, ...change }), takeId, 0, scale)!;
/** What a take on a track is called now, made as the track wants it. */
const versionOf = (tracks: Tracks, takeId: string, row = 0, scale: Scale | null = null) => {
  const id = trackIds(tracks)[row]!;
  return voiceBufferId(tracks.find((track) => track.id === id) as AudioTrack, takeId, scale);
};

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
  const seen = { working: [] as string[], changes: 0, failed: [] as Unmade[] };
  /** Seconds of one channel that there is room for: "a" is 0.1 of them. */
  const room = { sec: 1000 };
  /** The takes there was said to be no room for, each time. */
  const crowded: string[][] = [];
  const tuner = createTuner({
    roomSec: () => room.sec,
    onNoRoom: (takeIds) => void crowded.push([...takeIds]),
    audioOf: (takeId) => audio.get(takeId),
    give: (id, buffer) => void (buffer ? given.set(id, buffer) : given.delete(id)),
    onChange: () => void (seen.changes += 1),
    onWorking: (ids) => void (seen.working = [...ids]),
    onFailed: (unmade) => void seen.failed.push(unmade),
  });
  const update = (tracks: Tracks, scale: Scale | null = null) => tuner.update({ tracks, scale });
  /** What a track would play for a take. */
  const heard = (tracks: Tracks, takeId: string, row = 0) =>
    tuner.standIn(plainScore([trackIds(tracks)[row]!, takeId])).events[0]!.bufferId;
  return { tuner, audio, given, seen, room, crowded, update, heard };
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
    expect(jobs).toMatchObject([
      { kind: 'make', known: {}, recipe: { tune: { strength: 1, speedMs: 0, notes: null } } },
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
    expect(jobs).toMatchObject([{ recipe: { tune: { strength: 0.3 } } }]);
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
    expect(jobs).toMatchObject([{ known: { pitch: PITCH } }]);
    expect([...given.keys()]).toEqual([nameOf('a')]);
    await finishAll();
    expect(heard(second, 'a')).toBe(nameOf('a', { speedMs: 200 }));
    expect([...given.keys()]).toEqual([nameOf('a', { speedMs: 200 })]);
  });

  it('stops what is out of date, once it knows what is sung', async () => {
    const { update, given, seen } = setUp();
    const tracks = tune(withTakes('a'));
    update(tracks);
    await pause();
    const [late] = jobs;
    update(tune(tracks, { strength: 0.2 }));
    update(tune(tracks, { strength: 0.4 }));
    await pause();
    // What it is finding out is needed for the new one as well.
    expect(late!.stopped()).toBe(false);
    expect(jobs).toHaveLength(1);
    await late!.learn({ pitch: PITCH });
    expect(late!.stopped()).toBe(true);
    expect(given.size).toBe(0);
    jobs.shift();
    expect(jobs).toMatchObject([{ known: { pitch: PITCH }, recipe: { tune: { strength: 0.4 } } }]);
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('a', { strength: 0.4 })]);
    expect(seen).toMatchObject({ working: [], failed: [] });
  });

  it('stops at once when nothing is wanted of the take any more', async () => {
    const { update, seen } = setUp();
    const tracks = tune(withTakes('a'));
    update(tracks);
    await pause();
    update(tune(tracks, { on: false }));
    await pause();
    expect(jobs.shift()!.stopped()).toBe(true);
    expect(jobs).toHaveLength(0);
    expect(seen).toMatchObject({ working: [], failed: [] });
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
    expect(jobs).toMatchObject([{ recipe: { tune: { notes: [0, 2, 4, 5, 7, 9, 10] } } }]);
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
    expect(given.size).toBe(1);
    const late = jobs.shift()!;
    tuner.clear();
    expect(late.stopped()).toBe(true);
    expect(given.size).toBe(0);
    expect(seen.working).toEqual([]);
    const changes = seen.changes;
    await late.finish();
    expect(jobs).toHaveLength(0);
    expect(given.size).toBe(0);
    expect(seen.changes).toBe(changes);
  });
});

describe('a budget for what is made', () => {
  /** A tenth of a second in one channel, and what adding tenths makes of it. */
  const FEW = 0.0001;
  const mute = (tracks: Tracks, row: number, muted = true) =>
    changeTrack(tracks, trackIds(tracks)[row]!, { muted });
  const clean = (tracks: Tracks, amount = 0.6) =>
    trackIds(tracks).reduce((all, id) => setClean(all, id, { on: true, amount }), tracks);

  it('keeps a voice in one channel when all that is added to it is in the middle', async () => {
    const { update, given } = setUp();
    const plain = withTakes('a');
    const [id] = trackIds(plain);
    const middle = addBacking(plain, id!, 0, null);
    update(middle);
    await pause();
    await finishAll();
    expect(given.get(versionOf(middle, 'a')!)).toMatchObject({ numberOfChannels: 1, length: 100 });

    const voice = (middle.find((track) => track.id === id) as AudioTrack).backing[0]!;
    const aside = changeBacking(middle, id!, voice.id, { pan: 0.2 });
    update(aside);
    await pause();
    await finishAll();
    expect(given.get(versionOf(aside, 'a')!)!.numberOfChannels).toBe(2);
    // One that is turned all the way down is on no side.
    const silent = changeBacking(aside, id!, voice.id, { level: 0 });
    update(silent);
    await pause();
    await finishAll();
    expect(given.get(versionOf(silent, 'a')!)!.numberOfChannels).toBe(1);
  });

  it('plays a take as it was recorded when there is no room for more, and says so once', async () => {
    const { tuner, audio, update, given, heard, room, crowded, seen } = setUp();
    audio.set('c', recording());
    room.sec = 0.2 + FEW;
    // "b" is in stereo: it would need all of it.
    const tracks = tune(withTakes('a', 'b', 'c'));
    update(tracks);
    expect(crowded).toEqual([['b']]);
    expect(seen.working).toEqual([trackIds(tracks)[0], trackIds(tracks)[2]]);
    await pause();
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('a'), nameOf('c')]);
    expect(heard(tracks, 'b', 1)).toBe('b');
    expect(await tuner.settled(trackIds(tracks))).toBeNull();
    expect(tuner.withoutRoom(trackIds(tracks))).toEqual(['b']);
    expect(tuner.withoutRoom([trackIds(tracks)[0]!])).toEqual([]);
    update(tune(tracks, { strength: 0.5 }));
    await pause();
    await finishAll();
    expect(crowded).toHaveLength(1);
    expect(seen.failed).toEqual([]);
  });

  it('makes it as soon as there is room', async () => {
    const { update, given, room, crowded } = setUp();
    room.sec = 0.1 + FEW;
    const tracks = tune(withTakes('b'));
    update(tracks);
    await pause();
    expect(jobs).toHaveLength(0);
    room.sec = 0.2 + FEW;
    update(tracks);
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('b')]);
    // And lets go of it when there is none any more, which is worth saying again.
    room.sec = 0;
    update(tracks);
    expect(given.size).toBe(0);
    expect(crowded).toEqual([['b'], ['b']]);
  });

  it('counts a version once however many tracks play it', async () => {
    const { update, given, room, crowded } = setUp();
    room.sec = 0.1 + FEW;
    update(tune(withTakes('a', 'a')));
    await pause();
    await finishAll();
    expect(given.size).toBe(1);
    expect(crowded).toEqual([]);
  });

  it('lets go of what nobody hears first, and not of what was there first', async () => {
    const { audio, update, given, room, crowded } = setUp();
    for (const id of ['c', 'd']) audio.set(id, recording());
    room.sec = 0.2 + FEW;
    let tracks = tune(withTakes('d', 'a', 'c'));
    const [first] = trackIds(tracks);
    const off = setTuning(tracks, first!, { on: false });
    update(off);
    await pause();
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('a'), nameOf('c')]);
    // Higher up in the song, but later: the others stay.
    update(tracks);
    await pause();
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('a'), nameOf('c')]);
    expect(crowded).toEqual([['d']]);
    tracks = mute(tracks, 2);
    update(tracks);
    await pause();
    await finishAll();
    expect([...given.keys()]).toEqual([nameOf('a'), nameOf('d')]);
    // Nobody hears it, so there is nothing to say about it.
    expect(crowded).toHaveLength(1);
  });

  it('keeps what is only muted while there is room', async () => {
    const { update, given } = setUp();
    const tracks = tune(withTakes('a', 'b'));
    update(tracks);
    await pause();
    await finishAll();
    update(mute(tracks, 0));
    await pause();
    expect(given.size).toBe(2);
    expect(jobs).toHaveLength(0);
  });

  it('lets go of the last version first when there is no room for two', async () => {
    const { update, given, heard, room } = setUp();
    room.sec = 0.1 + FEW;
    const first = tune(withTakes('a'));
    update(first);
    await pause();
    await finishAll();
    const second = tune(first, { speedMs: 200 });
    update(second);
    expect(heard(second, 'a')).toBe(nameOf('a'));
    await pause();
    expect(given.size).toBe(0);
    expect(heard(second, 'a')).toBe('a');
    await finishAll();
    expect(heard(second, 'a')).toBe(nameOf('a', { speedMs: 200 }));
  });

  it('stops making what there is no room for any more', async () => {
    const { update, given, room } = setUp();
    const tracks = clean(tune(withTakes('a')));
    update(tracks);
    await pause();
    room.sec = 0;
    update(tracks);
    expect(jobs.shift()!.stopped()).toBe(true);
    await pause();
    expect(jobs).toHaveLength(0);
    expect(given.size).toBe(0);
  });

  it('keeps cleaned sound only where it leaves room for the rest', async () => {
    const { update, room } = setUp();
    room.sec = 0.15;
    const tracks = clean(withTakes('a'));
    update(tracks);
    await pause();
    await finishAll();
    update(clean(tracks, 0.3));
    await pause();
    expect(jobs[0]!.known!.bare).toBeUndefined();
    room.sec = 0.2 + FEW;
    update(clean(tracks, 0.3));
    await finishAll();
    update(clean(tracks, 0.4));
    await pause();
    expect(isBare(jobs[0]!.known!.bare![0]!)).toBe(true);
  });

  it('lets go of cleaned sound when nothing was made for a while', async () => {
    const { update } = setUp();
    const tracks = clean(withTakes('a'));
    update(tracks);
    await pause();
    await finishAll();
    await vi.advanceTimersByTimeAsync(50_000);
    update(clean(tracks, 0.3));
    await pause();
    expect(jobs[0]!.known!.bare).toBeDefined();
    // However long it takes to make, nothing is let go of meanwhile.
    await vi.advanceTimersByTimeAsync(100_000);
    await finishAll();
    await vi.advanceTimersByTimeAsync(50_000);
    update(clean(tracks, 0.4));
    await pause();
    expect(jobs[0]!.known!.bare).toBeDefined();
    await finishAll();
    await vi.advanceTimersByTimeAsync(70_000);
    update(clean(tracks, 0.5));
    await pause();
    expect(jobs[0]!.known!.bare).toBeUndefined();
  });
});

it('goes on with the next one after something unforeseen', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const given = new Map<string, AudioBuffer>();
  let trouble = true;
  const tuner = createTuner({
    audioOf: () => recording(),
    give: (id, buffer) => void (buffer ? given.set(id, buffer) : given.delete(id)),
    onChange: () => {
      if (trouble) throw new Error('no memory');
    },
    onWorking: () => {},
    onFailed: () => {},
    roomSec: () => 1000,
    onNoRoom: () => {},
  });
  const tracks = tune(withTakes('a'));
  tuner.update({ tracks, scale: null });
  await pause();
  await jobs.shift()!.fail();
  trouble = false;
  tuner.update({ tracks: tune(tracks, { strength: 0.5 }), scale: null });
  await pause();
  await finishAll();
  expect([...given.keys()]).toEqual([nameOf('a', { strength: 0.5 })]);
  warn.mockRestore();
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
    expect(seen).toEqual({ working: [], changes: 2, failed: [{ takeId: 'a', work: 'tuned' }] });
  });

  it('is said once, played as it was recorded, and tried again when tuning is switched on again', async () => {
    const { tuner, update, seen, heard } = setUp();
    const tracks = tune(withTakes('a b'));
    update(tracks);
    await pause();
    await jobs.shift()!.fail();
    // The other one is still made.
    await finishAll();
    expect(seen).toMatchObject({ failed: [{ takeId: 'a' }], working: [] });
    expect(heard(tracks, 'a')).toBe('a');
    expect(heard(tracks, 'b')).toBe(nameOf('b'));
    expect(await tuner.settled(trackIds(tracks))).toEqual({ takeId: 'a', work: 'tuned' });

    update(tracks);
    await pause();
    expect(jobs).toHaveLength(0);
    update(tune(tracks, { on: false }));
    update(tracks);
    await pause();
    await finishAll();
    expect(seen.failed).toHaveLength(1);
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

describe('everything a voice can be made into', () => {
  const clean = (tracks: Tracks, amount = 0.6, on = true) =>
    trackIds(tracks).reduce((all, id) => setClean(all, id, { on, amount }), tracks);

  it('is one version, made in one go', async () => {
    const { update, given, heard } = setUp();
    let tracks = clean(tune(withTakes('a')));
    const [id] = trackIds(tracks);
    tracks = setPin(tracks, id!, 'a', { startSec: 0, lengthSec: 0.1 }, 60);
    tracks = addBacking(tracks, id!, 'wide', null);
    update(tracks);
    await pause();
    expect(jobs).toMatchObject([
      { recipe: { clean: 0.6, tune: { strength: 1, pins: [{ midi: 60 }] }, backing: {} } },
    ]);
    expect(jobs[0]!.recipe!.backing!.parts).toHaveLength(2);
    await finishAll();
    const version = versionOf(tracks, 'a')!;
    expect([...given.keys()]).toEqual([version]);
    // One channel was recorded, and with voices on both sides there are two.
    expect(given.get(version)!.numberOfChannels).toBe(2);
    expect(heard(tracks, 'a')).toBe(version);
  });

  it('is made for moved notes and backing voices without any tuning, and only where they are', async () => {
    const { update, given } = setUp();
    const plain = withTakes('a b');
    const [id] = trackIds(plain);
    const tracks = setPin(plain, id!, 'b', { startSec: 0, lengthSec: 0.1 }, 60);
    update(tracks);
    await pause();
    await finishAll();
    expect([...given.keys()]).toEqual([versionOf(tracks, 'b')]);
  });

  it('does not clean again while only the tuning changes', async () => {
    const { update } = setUp();
    const tracks = clean(tune(withTakes('a')));
    update(tracks);
    await pause();
    expect(jobs).toMatchObject([{ known: { bare: undefined, pitch: undefined } }]);
    await finishAll();
    update(tune(tracks, { strength: 0.3 }));
    await pause();
    expect(isBare(jobs[0]!.known!.bare![0]!)).toBe(true);
    expect(jobs[0]!.known!.pitch).toBe(CLEAN_PITCH);
    await finishAll();
    // How much it is cleaned changes nothing about what was found out either.
    update(clean(tracks, 0.3));
    await pause();
    expect(isBare(jobs[0]!.known!.bare![0]!)).toBe(true);
    await finishAll();
    // Without cleaning it is listened to as it is, as it always was.
    update(clean(tracks, 0.3, false));
    await pause();
    expect(jobs).toMatchObject([{ known: { pitch: undefined }, recipe: { clean: 0 } }]);
    await finishAll();
    // The cleaned sound was let go of. What was heard in it was not.
    update(clean(tracks, 0.4));
    await pause();
    expect(jobs[0]!.known).toEqual({ bare: undefined, pitch: CLEAN_PITCH });
  });

  it('keeps no more cleaned sound than there is room for', async () => {
    const { update, audio } = setUp();
    const long = (seconds: number) =>
      ({
        length: seconds * 48_000,
        numberOfChannels: 1,
        sampleRate: 48_000,
        getChannelData: () => new Float32Array(1),
      }) as unknown as AudioBuffer;
    vi.stubGlobal(
      'AudioBuffer',
      class {
        getChannelData = () => ({ set: () => {} });
      },
    );
    audio.set('a', long(200)).set('b', long(200)).set('c', long(10));
    const tracks = clean(withTakes('a b c'));
    update(tracks);
    await pause();
    for (const seconds of [200, 200, 10]) {
      const bare = { length: seconds * 48_000, 0: 0.125 } as unknown as Float32Array;
      await jobs[0]!.learn({ bare: [bare] });
      await jobs.shift()!.finish();
    }
    update(clean(tracks, 0.3));
    await pause();
    const kept: boolean[] = [];
    while (jobs.length > 0) {
      const job = jobs.shift()!;
      kept.push(job.known!.bare !== undefined);
      if (!kept[kept.length - 1]) await job.learn({ bare: [{ length: 1 } as Float32Array] });
      await job.finish();
    }
    expect(kept).toEqual([false, true, true]);
  });

  it('says what could not be done', async () => {
    const { update, seen, tuner } = setUp();
    let tracks = clean(tune(withTakes('a')));
    tracks = addBacking(tracks, trackIds(tracks)[0]!, 'double', null);
    update(tracks);
    await pause();
    await jobs.shift()!.fail();
    const unmade = { takeId: 'a', work: 'cleaned, tuned and given its backing voices' };
    expect(seen.failed).toEqual([unmade]);
    expect(await tuner.settled(trackIds(tracks))).toEqual(unmade);
    update(clean(withTakes('a')));
    await pause();
    await jobs.shift()!.fail();
    expect(seen.failed[1]).toEqual({ takeId: 'a', work: 'cleaned' });
  });
});

describe('what is sung in a take', () => {
  it('is heard when somebody asks, and once', async () => {
    const { tuner, update } = setUp();
    const tracks = withTakes('a');
    update(tracks);
    const asked = [tuner.hear('a'), tuner.hear('a')];
    await vi.advanceTimersByTimeAsync(0);
    expect(jobs.map(({ kind }) => kind)).toEqual(['listen']);
    await jobs.shift()!.finish();
    expect(await Promise.all(asked)).toEqual([PITCH, PITCH]);
    expect(await tuner.hear('a')).toBe(PITCH);
    // The tuning knows it too.
    update(tune(tracks));
    await pause();
    expect(jobs).toMatchObject([{ known: { pitch: PITCH } }]);
    await finishAll();
    expect(await tuner.hear('a')).toBe(PITCH);
    expect(jobs).toHaveLength(0);
  });

  it('is known as soon as the tuning has heard it', async () => {
    const { tuner, update } = setUp();
    update(tune(withTakes('a')));
    await pause();
    let pitch: PitchTrack | null = null;
    void tuner.hear('a').then((heard) => (pitch = heard));
    await vi.advanceTimersByTimeAsync(0);
    expect(jobs).toHaveLength(1);
    await jobs[0]!.learn({ pitch: PITCH });
    expect(pitch).toBe(PITCH);
  });

  it('is heard in the cleaned sound where the take is cleaned', async () => {
    const { tuner, update } = setUp();
    const plain = withTakes('a');
    update(setClean(plain, trackIds(plain)[0]!, { on: true }));
    const asked = tuner.hear('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(jobs).toMatchObject([{ kind: 'make' }]);
    await jobs.shift()!.finish();
    expect(jobs).toMatchObject([{ kind: 'listen' }]);
    expect(isBare(jobs[0]!.channels[0]!)).toBe(true);
    await jobs.shift()!.finish();
    expect(await asked).toBe(CLEAN_PITCH);
    // The version itself need not clean it again.
    await pause();
    expect(isBare(jobs[0]!.known!.bare![0]!)).toBe(true);
  });

  it('is nothing where there is no sound, and an error where it cannot be heard', async () => {
    const { tuner, update } = setUp();
    update(withTakes('a'));
    expect(await tuner.hear('nowhere')).toBeNull();
    const failing = tuner.hear('a').catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(0);
    await jobs.shift()!.fail();
    expect(await failing).toBe('no memory');
    // It can be asked again.
    const asked = tuner.hear('a');
    await vi.advanceTimersByTimeAsync(0);
    await jobs.shift()!.finish();
    expect(await asked).toBe(PITCH);
    // And nobody waits for a song that was put away.
    update(withTakes('b'));
    const waiting = tuner.hear('b');
    await vi.advanceTimersByTimeAsync(0);
    tuner.clear();
    expect(await waiting).toBeNull();
    await finishAll();
  });
});
