import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import type { MicrophoneControl } from '@/engine/recorder/types';
import type { SongRender } from '@/engine/tracks/render';
import type { SongScore } from '@/engine/tracks/types';
import { MemoryStore } from '@/library/memory-store';
import type { SongStore } from '@/library/song-store-types';
import { defaultProject, serializeProject } from '@/studio';
import { MAX_PAD_SEC } from '@/studio/pads';
import { sampleBufferId, type NoteTrack, type Take } from '@/studio/tracks';
import { PLAIN_PAD } from '@/studio/types';

const RATE = 8000;

class FakeBuffer {
  readonly data: Float32Array[];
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

class FakeSource {
  buffer: FakeBuffer | null = null;
  loop = false;
  onended: (() => void) | null = null;
  connect = vi.fn();
  disconnect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

function fakeStorage(): Storage {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
    key: () => null,
    length: 0,
  };
}

const lastingStore = () => Object.assign(new MemoryStore(), { lasting: true });
const full = async () => new (await import('@/library/song-store-types')).StoreFullError();

/** Half a second of nothing, then a steady A at 220 Hz: midi 57. */
function tone(seconds: number, hz = 220): Float32Array {
  const silent = RATE / 2;
  return Float32Array.from({ length: silent + seconds * RATE }, (_, i) =>
    i < silent ? 0 : 0.5 * Math.sin((2 * Math.PI * hz * (i - silent)) / RATE),
  );
}

/** A fresh app on the same device, with a recording in its song. */
async function start(store: SongStore = lastingStore(), seconds = 1) {
  vi.resetModules();
  const { useTracks, attachTracks, loadSongs, padDesk } = await import('./tracks');
  const { useStudio } = await import('./studio');
  const { useBooth } = await import('./booth');
  const { usePads } = await import('./pads');
  const { useSounds } = await import('./sounds');
  const { giveSound } = await import('./give-sound');

  const sources: FakeSource[] = [];
  const context = Object.assign(new EventTarget(), {
    currentTime: 100,
    sampleRate: RATE,
    state: 'running',
    createBufferSource: () => {
      const source = new FakeSource();
      sources.push(source);
      return source;
    },
  });
  const buffers = new Map<string, unknown>();
  const song = {
    score: null as SongScore | null,
    onEnded: null,
    setScore: (score: SongScore) => void (song.score = score),
    setBuffer: (id: string, buffer: unknown) =>
      void (buffer ? buffers.set(id, buffer) : buffers.delete(id)),
    setStrips() {},
    setKit() {},
    clear() {},
    setSpace() {},
    setMaster() {},
    setCycle() {},
    setClick() {},
    play: ({ countInBeats = 0 }) => context.currentTime + countInBeats / 2,
    stop() {},
    positionSec: () => 0,
    stripLevel: () => 0,
    stripSqueeze: () => 0,
  };
  const microphone = {
    isOpen: true,
    deviceId: 'mic',
    onLost: null,
    onOutputsChange: null,
    open: async () => {},
    close() {},
    startCapture() {},
    stopCapture: async () => {},
    level: () => 0,
    setMonitor() {},
    devices: async () => [],
    reportedRoundTripSec: () => 0,
    dispose() {},
  };
  const nothing = () => undefined;
  const engine = {
    context,
    mixer: { setPadsLevel() {}, songInput: {} },
    pads: new Proxy({}, { get: () => nothing }),
    sequencer: new Proxy({ bpm: 120, swing: 0 } as Record<string | symbol, unknown>, {
      get: (target, key) => (key in target ? target[key] : nothing),
    }),
    song,
    resume: vi.fn(async () => {}),
  };
  useStudio.getState().attach(engine as unknown as AudioEngine);
  attachTracks(engine as unknown as AudioEngine, microphone as unknown as MicrophoneControl);
  await loadSongs(store);

  const settle = () => vi.advanceTimersByTimeAsync(1000);
  /** A recording in the song, on no track. */
  const record = async (id: string, samples = tone(seconds)) => {
    const take: Take = {
      id,
      name: `Take ${id}`,
      kind: 'recording',
      sampleRate: RATE,
      frames: samples.length,
      channels: 1,
      createdAt: 5,
    };
    await padDesk().addTake(take, [samples]);
    await settle();
  };
  if (!(await store.loadTake('a'))) await record('a');
  const tracks = () => useTracks.getState();
  return {
    tracks,
    sounds: () => useSounds.getState(),
    giveSound,
    pads: () => usePads.getState(),
    studio: () => useStudio.getState(),
    notice: () => useBooth.getState().notice,
    keys: () => tracks().song.tracks.filter((track): track is NoteTrack => track.kind === 'notes'),
    ownPad: (pad: number) => useStudio.getState().project.pads?.[pad] ?? null,
    putPad: (pad: number, change = {}) =>
      useStudio.getState().setPad(pad, {
        ...PLAIN_PAD,
        ...{ takeId: 'a', name: 'Door', startSec: 0.5, lengthSec: 0.5, ...change },
      }),
    store,
    song,
    buffers,
    sources,
    engine,
    record,
    settle,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  vi.stubGlobal('localStorage', fakeStorage());
  localStorage.setItem('spindle.studio.v1', serializeProject(defaultProject()));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('a recording as an instrument', () => {
  it('has a track of its own, at the key it is heard at, and is chosen', async () => {
    const app = await start();
    await expect(app.tracks().takeToInstrument('a')).resolves.toBe(true);
    const [track] = app.keys();
    expect(track).toMatchObject({ name: 'Take a', sample: { sound: { takeId: 'a' } } });
    expect(track!.sample!.rootMidi).toBeCloseTo(57, 1);
    expect(track!.sample!.sound.startSec).toBeCloseTo(0.5, 1);
    expect(app.tracks().selectedTrackId).toBe(track!.id);
    await app.settle();
    const bufferId = sampleBufferId(track!.sample!.sound);
    expect(app.song.score!.instruments.get(track!.id)).toMatchObject({ bufferId });
    expect(app.buffers.has(bufferId)).toBe(true);
    expect(app.tracks().missingSounds.size).toBe(0);
    app.tracks().undo();
    expect(app.keys()).toEqual([]);
    await app.settle();
    expect(app.buffers.has(bufferId)).toBe(false);
    app.tracks().redo();
    await app.settle();
    expect(app.buffers.has(bufferId)).toBe(true);
  });

  it('can be a part of it, by another name', async () => {
    const app = await start();
    await app.tracks().takeToInstrument('a', 0.75, 0.5, 'Ding');
    expect(app.keys()[0]).toMatchObject({
      name: 'Ding',
      sample: { sound: { startSec: 0.75, lengthSec: 0.5 } },
    });
  });

  it('can be the sound of a pad, as the pad plays it', async () => {
    const app = await start();
    app.putPad(2, { semitones: 12, mode: 'hold', reverse: true, group: 1 });
    await expect(app.tracks().padToInstrument(2)).resolves.toBe(true);
    const { sample, name } = app.keys()[0]!;
    expect(name).toBe('Door');
    expect(sample!.sound).toMatchObject({ semitones: 12, mode: 'hold', reverse: true, group: 0 });
    // The pad plays it an octave up, so that is the key it is at.
    expect(sample!.rootMidi).toBeCloseTo(69, 1);
  });

  it('is not made of a sound of the kit, nor of a recording that is gone', async () => {
    const app = await start();
    await expect(app.tracks().padToInstrument(1)).resolves.toBe(false);
    expect(app.notice()).toMatch(/sound of the kit/);
    await expect(app.tracks().takeToInstrument('gone')).resolves.toBe(false);
    expect(app.keys()).toEqual([]);
  });

  it('needs room for a track, and a song that is not being recorded', async () => {
    const app = await start();
    app.tracks().addTrack('bass');
    app.tracks().toggleRecord();
    await expect(app.tracks().takeToInstrument('a')).resolves.toBe(false);
    expect(app.notice()).toMatch(/being recorded/);
    app.tracks().toggleRecord();
    await app.settle();
    for (let i = 0; i < 30; i += 1) app.tracks().addTrack();
    const { length } = app.tracks().song.tracks;
    await expect(app.tracks().takeToInstrument('a')).resolves.toBe(false);
    expect(app.notice()).toMatch(/as many tracks/);
    expect(app.tracks().song.tracks).toHaveLength(length);
  });

  it('is changed in one step to undo while a knob is turned, and lets go for a voice', async () => {
    const app = await start();
    await app.tracks().takeToInstrument('a');
    const { id, sample } = app.keys()[0]!;
    await vi.advanceTimersByTimeAsync(3000);
    for (const rootMidi of [58, 59, 60]) app.tracks().setSample(id, { ...sample!, rootMidi });
    expect(app.keys()[0]!.sample!.rootMidi).toBe(60);
    app.tracks().undo();
    expect(app.keys()[0]!.sample).toEqual(sample);
    app.tracks().setVoice(id, 'bass');
    expect(app.keys()[0]).toMatchObject({ sample: null, voice: 'bass', name: 'Bass' });
    app.tracks().setSample(id, sample);
    app.tracks().setSample(id, null);
    expect(app.keys()[0]!.sample).toBeNull();
  });

  it('keeps its recording from being deleted, also while undo could bring it back', async () => {
    const app = await start();
    await app.tracks().takeToInstrument('a');
    app.tracks().deleteTake('a');
    expect(app.notice()).toMatch(/“Take a” plays that recording as its sound/);
    app.tracks().removeTrack(app.keys()[0]!.id);
    app.tracks().deleteTake('a');
    expect(app.notice()).toMatch(/Undo could still bring back/);
    expect(app.tracks().song.takes).toHaveLength(1);
  });

  it('is there again when the song is opened again', async () => {
    const app = await start();
    await app.tracks().takeToInstrument('a');
    await app.settle();
    const sample = app.keys()[0]!.sample!;
    const id = app.tracks().song.id;
    await app.tracks().newSong();
    await app.settle();
    expect(app.buffers.size).toBe(0);
    await app.tracks().openSong(id);
    await app.settle();
    expect(app.keys()[0]!.sample).toEqual(sample);
    expect([...app.buffers.keys()].sort()).toEqual(['a', sampleBufferId(sample.sound)].sort());
  });

  it('plays its voice when the recording cannot be read', async () => {
    const app = await start();
    await app.tracks().takeToInstrument('a');
    await app.settle();
    const { id, voice } = app.keys()[0]!;
    const songId = app.tracks().song.id;
    await app.tracks().newSong();
    app.store.loadTake = async () => null;
    await app.tracks().openSong(songId);
    await app.settle();
    expect(app.song.score!.instruments.get(id)).toBe(voice);
    expect(app.tracks().missingSounds).toEqual(new Set([id]));
    expect(app.notice()).toMatch(/could not be read from this device/);
  });

  it('does not hold up a tempo with a word about recordings that keep their speed', async () => {
    const app = await start();
    await app.tracks().takeToInstrument('a');
    const before = app.notice();
    app.tracks().setTempo(90);
    expect(app.notice()).toBe(before);
  });
});

describe('an export with an own instrument', () => {
  async function exporting(missing = false) {
    const renders: SongRender[] = [];
    vi.doMock('@/engine/tracks/render', () => ({
      renderSong: (input: SongRender) => {
        renders.push(input);
        return { done: Promise.resolve([new Float32Array(1)]), progress: () => 1, cancel() {} };
      },
    }));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const app = await start();
    vi.stubGlobal('document', {
      createElement: () => ({ click() {}, remove() {} }),
      body: { appendChild: () => undefined },
    });
    await app.tracks().takeToInstrument('a');
    const { id } = app.keys()[0]!;
    app.tracks().newNoteClip(id, 0);
    app.tracks().addNote({ midi: 60, start: 0, length: 1, velocity: 1 });
    await app.settle();
    if (missing) {
      const songId = app.tracks().song.id;
      await app.tracks().newSong();
      app.store.loadTake = async () => null;
      await app.tracks().openSong(songId);
      await app.settle();
    }
    return { app, renders, id };
  }

  afterEach(() => void vi.doUnmock('@/engine/tracks/render'));

  it('has its sound', async () => {
    const { app, renders, id } = await exporting();
    // Changed at the last moment: it is waited for.
    const sample = app.keys()[0]!.sample!;
    app.tracks().setSample(id, { ...sample, sound: { ...sample.sound, semitones: 3 } });
    const done = app.tracks().exportSong({ sampleRate: 48000, bits: 16 });
    await app.settle();
    await expect(done).resolves.toBe(true);
    const { score, buffers } = renders[0]!;
    const sound = score.instruments.get(id) as { bufferId: string };
    expect(sound.bufferId).toContain('~3~');
    expect([...buffers.keys()]).toEqual([sound.bufferId]);
  });

  it('is not made without it, unless its track is muted', async () => {
    const { app, renders, id } = await exporting(true);
    const done = app.tracks().exportSong({ sampleRate: 48000, bits: 16 });
    await app.settle();
    await expect(done).resolves.toBe(false);
    expect(app.notice()).toMatch(/“Take a” plays could not be read.*mute it/);
    app.tracks().toggleMute(id);
    const muted = app.tracks().exportSong({ sampleRate: 48000, bits: 16 });
    await app.settle();
    await expect(muted).resolves.toBe(true);
    expect(renders).toHaveLength(1);
  });
});

describe('sounds kept for every song', () => {
  it('are cut to what is used, with how they are played', async () => {
    const app = await start();
    app.putPad(0, { semitones: -2, level: 0.6, mode: 'loop', reverse: true, group: 2 });
    await expect(app.sounds().keepPad(0)).resolves.toBe(true);
    const [kept] = app.sounds().list;
    expect(kept).toMatchObject({
      name: 'Door',
      frames: 0.7 * RATE,
      startSec: expect.closeTo(0.1, 6),
      lengthSec: 0.5,
      settings: { semitones: -2, level: 0.6, mode: 'loop', reverse: true, group: 0 },
    });
    const audio = await app.store.loadSound(kept!.id);
    // With a little on either side: one that goes round needs it at its seam.
    expect(audio!.channels[0]).toEqual(tone(1).slice(0.4 * RATE, 1.1 * RATE));
    expect(app.notice()).toMatch(/“Door” is kept, for all your songs/);
    await app.sounds().keepPad(0);
    expect(
      app
        .sounds()
        .list.map(({ name }) => name)
        .sort(),
    ).toEqual(['Door', 'Door 2']);
  });

  it('are there at the next visit', async () => {
    const app = await start();
    app.putPad(0);
    await app.sounds().keepPad(0);
    const again = await start(app.store);
    await again.settle();
    expect(again.sounds().list).toMatchObject([{ name: 'Door' }]);
  });

  it('are not the kit’s', async () => {
    const app = await start();
    await expect(app.sounds().keepPad(3)).resolves.toBe(false);
    expect(app.notice()).toMatch(/sound of the kit/);
    expect(app.sounds().list).toEqual([]);
  });

  it('can be a part of a recording, and no longer than a sound can be', async () => {
    const app = await start();
    await app.sounds().keepTake('a', 0, 1, 'Hum');
    expect(app.sounds().list[0]).toMatchObject({ name: 'Hum' });
    expect(app.sounds().list[0]!.lengthSec).toBeCloseTo(0.5, 1);
    await app.record('long', tone(MAX_PAD_SEC + 3));
    await app.sounds().keepTake('long', 0, MAX_PAD_SEC + 3);
    expect(app.sounds().list.find(({ name }) => name === 'Take long')!.lengthSec).toBe(MAX_PAD_SEC);
    expect(app.notice()).toMatch(new RegExp(`Only the first ${MAX_PAD_SEC} seconds`));
  });

  it('say when they are gone with the app, or could not be kept', async () => {
    const app = await start(new MemoryStore());
    app.putPad(0);
    await app.sounds().keepPad(0);
    // It may be the browser, or the app being open in another tab: the reason is not known here.
    expect(app.notice()).toMatch(/until the app is closed.*save that song as a file/);
    expect(app.notice()).not.toMatch(/browser/);
    app.store.keepSound = async () => Promise.reject(await full());
    await expect(app.sounds().keepPad(0)).resolves.toBe(false);
    expect(app.notice()).toMatch(/no room left on this device/);
    expect(app.sounds().list).toHaveLength(1);
    expect(app.sounds().busy).toBe(false);
  });

  it('are renamed and deleted, and songs keep their copy', async () => {
    const app = await start();
    app.putPad(0);
    await app.sounds().keepPad(0);
    const { id } = app.sounds().list[0]!;
    await app.sounds().rename(id, '  Big   door ');
    expect(app.sounds().list[0]!.name).toBe('Big door');
    await app.sounds().rename(id, ' ');
    expect(app.sounds().list[0]!.name).toBe('Big door');
    await app.sounds().putOnPad(id, 1);
    await app.sounds().remove(id);
    expect(app.sounds().list).toEqual([]);
    expect(await app.store.loadTake(app.ownPad(1)!.takeId)).not.toBeNull();
  });
});

describe('a kept sound in another song', () => {
  /** A sound that was kept from one song, and an empty one that is open now. */
  async function elsewhere(store?: SongStore) {
    const app = await start(store);
    app.putPad(0, { semitones: 1 });
    await app.sounds().keepPad(0);
    await app.tracks().newSong();
    app.studio().setPad(0, null);
    await app.settle();
    return { app, soundId: app.sounds().list[0]!.id };
  }

  it('goes on a pad, as a copy that the song has for itself', async () => {
    const { app, soundId } = await elsewhere();
    await expect(app.sounds().putOnPad(soundId, 4)).resolves.toBe(true);
    const [take] = app.tracks().song.takes;
    expect(take).toMatchObject({ name: 'Door', frames: 0.7 * RATE });
    expect(app.ownPad(4)).toMatchObject({
      ...{ takeId: take!.id, name: 'Door', lengthSec: 0.5, semitones: 1 },
      startSec: expect.closeTo(0.1, 6),
    });
    expect((await app.store.loadTake(take!.id))!.channels[0]).toHaveLength(0.7 * RATE);
  });

  it('is copied once, however often the song uses it', async () => {
    const { app, soundId } = await elsewhere();
    await app.sounds().putOnPad(soundId, 4);
    await app.sounds().putOnPad(soundId, 5);
    await app.tracks().soundToInstrument(soundId);
    expect(app.tracks().song.takes).toHaveLength(1);
    expect(app.ownPad(5)!.takeId).toBe(app.ownPad(4)!.takeId);
    expect(app.keys()[0]!.sample!.sound.takeId).toBe(app.ownPad(4)!.takeId);
  });

  it('is an instrument', async () => {
    const { app, soundId } = await elsewhere();
    await expect(app.tracks().soundToInstrument(soundId)).resolves.toBe(true);
    expect(app.keys()[0]!.name).toBe('Door');
    expect(app.keys()[0]!.sample!.rootMidi).toBeCloseTo(58, 1);
    await app.settle();
    expect(app.tracks().missingSounds.size).toBe(0);
  });

  it('leaves nothing behind in a song that has no room for a track', async () => {
    const { app, soundId } = await elsewhere();
    for (let i = 0; i < 30; i += 1) app.tracks().addTrack();
    await expect(app.tracks().soundToInstrument(soundId)).resolves.toBe(false);
    expect(app.tracks().song.takes).toEqual([]);
  });

  it('leaves nothing behind when recording begins while it is copied', async () => {
    const { app, soundId } = await elsewhere();
    app.tracks().addTrack('bass');
    const append = app.store.appendTake.bind(app.store);
    let copied = '';
    app.store.appendTake = async (id, channels) => {
      copied = id;
      app.tracks().toggleRecord();
      await append(id, channels);
    };
    await expect(app.tracks().soundToInstrument(soundId)).resolves.toBe(false);
    expect(app.notice()).toMatch(/being recorded/);
    await app.settle();
    expect(app.tracks().song.takes).toEqual([]);
    expect(copied).not.toBe('');
    expect(await app.store.loadTake(copied)).toBeNull();
  });

  it.each(['pad', 'instrument'])('goes nowhere when another song is opened (%s)', async (what) => {
    const { app, soundId } = await elsewhere();
    const first = app.tracks().songs.find(({ id }) => id !== app.tracks().song.id)!;
    const second = app.tracks().song.id;
    const load = app.store.loadSound.bind(app.store);
    app.store.loadSound = async (id) => {
      await app.tracks().openSong(first.id);
      return load(id);
    };
    const done =
      what === 'pad' ? app.sounds().putOnPad(soundId, 4) : app.tracks().soundToInstrument(soundId);
    await app.settle();
    await expect(done).resolves.toBe(false);
    expect(app.notice()).toMatch(/another song was opened/);
    expect(app.tracks().song.takes.map(({ id }) => id)).toEqual(['a']);
    expect(app.ownPad(4)).toBeNull();
    app.store.loadSound = load;
    await app.tracks().openSong(second);
    expect(app.tracks().song.takes).toEqual([]);
  });

  it('is not half there when the device is full', async () => {
    const { app, soundId } = await elsewhere();
    app.store.appendTake = async () => Promise.reject(await full());
    const discard = vi.spyOn(app.store, 'discardTake');
    await expect(app.sounds().putOnPad(soundId, 4)).resolves.toBe(false);
    expect(app.notice()).toMatch(/no room left on this device. “Door” was not added/);
    expect(discard).toHaveBeenCalledTimes(1);
    expect([app.ownPad(4), app.tracks().song.takes]).toEqual([null, []]);
  });

  it('is said to be gone when it is', async () => {
    const { app, soundId } = await elsewhere();
    await app.store.deleteSound(soundId);
    await expect(app.sounds().putOnPad(soundId, 4)).resolves.toBe(false);
    expect(app.notice()).toMatch(/not on this device any more/);
  });
});

describe('an older copy of the app in another tab', () => {
  afterEach(() => void vi.doUnmock('@/library/open-store'));

  it('is named when it holds the songs, and there is a song to go on with', async () => {
    vi.resetModules();
    vi.doMock('@/library/open-store', () => ({
      openSongStore: async () => {
        throw new (await import('@/library/song-store-types')).OldCopyError();
      },
    }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { openSongs, useTracks } = await import('./tracks');
    const { useBooth } = await import('./booth');
    await openSongs();
    expect(useBooth.getState().notice).toMatch(/older copy.*Close that tab, then load this page/);
    expect(useTracks.getState()).toMatchObject({ ready: true, lasting: false });
  });
});

describe('hearing a kept sound', () => {
  async function kept(change = {}) {
    const app = await start();
    app.putPad(0, change);
    await app.sounds().keepPad(0);
    return { app, id: app.sounds().list[0]!.id };
  }

  it('plays it through to its end, or until it is asked again', async () => {
    const { app, id } = await kept();
    await app.sounds().hear(id);
    expect(app.engine.resume).toHaveBeenCalled();
    const [source] = app.sources;
    expect(app.sounds().hearing).toBe(id);
    expect(source!.start).toHaveBeenCalled();
    expect(source!.loop).toBe(false);
    source!.onended!();
    expect(app.sounds().hearing).toBeNull();
    await app.sounds().hear(id);
    await app.sounds().hear(id);
    expect(app.sources[1]!.stop).toHaveBeenCalled();
    expect(app.sounds().hearing).toBeNull();
  });

  it('goes round twice for one that goes round', async () => {
    const { app, id } = await kept({ mode: 'loop' });
    await app.sounds().hear(id);
    const [source] = app.sources;
    expect(source!.loop).toBe(true);
    expect(source!.stop.mock.calls[0]![0]).toBeCloseTo(
      100 + (2 * source!.buffer!.length) / RATE,
      6,
    );
  });

  it('is quiet when stopped before it was read, and while recording', async () => {
    const { app, id } = await kept();
    const hearing = app.sounds().hear(id);
    app.sounds().stop();
    await hearing;
    expect(app.sources).toHaveLength(0);
    await app.sounds().hear(id);
    app.tracks().addTrack('bass');
    app.tracks().toggleRecord();
    expect(app.sources[0]!.stop).toHaveBeenCalled();
    await app.sounds().hear(id);
    expect(app.sources).toHaveLength(1);
    expect(app.sounds().hearing).toBeNull();
  });
});

describe('another sound for an instrument track', () => {
  it('is one of a pad, at the key it is heard at, and one step to undo', async () => {
    const app = await start();
    app.tracks().addTrack('organ');
    const { id } = app.keys()[0]!;
    app.putPad(9);
    await expect(app.giveSound(id, { pad: 9 })).resolves.toBe(true);
    expect(app.keys()).toHaveLength(1);
    expect(app.keys()[0]).toMatchObject({ voice: 'organ', sample: { sound: { name: 'Door' } } });
    expect(app.keys()[0]!.sample!.rootMidi).toBeCloseTo(57, 1);
    app.tracks().undo();
    expect(app.keys()[0]!.sample).toBeNull();
  });

  it('is one that was kept, copied into the song', async () => {
    const app = await start();
    app.putPad(9);
    await app.sounds().keepPad(9);
    const kept = app.sounds().list[0]!;
    app.tracks().addTrack('organ');
    const { id } = app.keys()[0]!;
    await expect(app.giveSound(id, { soundId: kept.id })).resolves.toBe(true);
    const { takeId } = app.keys()[0]!.sample!.sound;
    expect(app.tracks().song.takes.some((take) => take.id === takeId)).toBe(true);
    expect(takeId).not.toBe('a');
  });

  it('changes nothing for a pad of the kit, or a track that is gone', async () => {
    const app = await start();
    app.tracks().addTrack('organ');
    await expect(app.giveSound(app.keys()[0]!.id, { pad: 2 })).resolves.toBe(false);
    app.putPad(9);
    await expect(app.giveSound('gone', { pad: 9 })).resolves.toBe(false);
    expect(app.keys()[0]!.sample).toBeNull();
  });
});
