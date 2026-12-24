import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import type { CaptureChunk, MicrophoneControl } from '@/engine/recorder/types';
import { BANK_SIZE, PAD_COUNT, type PadSound } from '@/engine/sampler/types';
import type { SongRender } from '@/engine/tracks/render';
import { MemoryStore } from '@/library/memory-store';
import { defaultProject, parseProject, renderKit, serializeProject } from '@/studio';
import { cutPad, MAX_PAD_SEC } from '@/studio/pads';
import type { SongDoc } from '@/studio/tracks';

const RATE = 1000;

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

const refusal = async () =>
  new (await import('@/engine/recorder/types')).MicrophoneError('refused');
const full = async () => new (await import('@/library/song-store-types')).StoreFullError();
/** A store that is still there at the next visit, as far as the app can tell. */
const lastingStore = () => Object.assign(new MemoryStore(), { lasting: true });

/** Silence, then a sound that dies away. */
function hit(silentSec: number, soundSec: number): Float32Array<ArrayBuffer> {
  const silent = silentSec * RATE;
  return Float32Array.from({ length: silent + soundSec * RATE }, (_, i) =>
    i < silent ? 0 : 0.5 * Math.exp((silent - i) / 200) * (i % 2 ? 1 : -1),
  );
}

/** A fresh app on the same device. Without a store the songs are not read yet. */
async function start(store: MemoryStore | null = new MemoryStore()) {
  vi.resetModules();
  const { useTracks, attachTracks, loadSongs, restSongs } = await import('./tracks');
  const { useStudio } = await import('./studio');
  const { useBooth } = await import('./booth');
  const { usePads } = await import('./pads');

  const context = Object.assign(new EventTarget(), {
    currentTime: 100,
    sampleRate: RATE,
    state: 'running',
  });
  let onChunk: ((chunk: CaptureChunk) => void) | null = null;
  let grant: () => void = () => undefined;
  const bank: PadSound[] = [];
  const setSound = vi.fn((pad: number, sound: PadSound) => void (bank[pad] = sound));
  const trigger = vi.fn();
  const sounding = vi.fn(() => false);
  const setPadModes = vi.fn();
  const player = { kit: [] as readonly PadSound[] };
  const song = {
    onEnded: null,
    setScore: (score: { secPerBeat: number }) => void (song.secPerBeat = score.secPerBeat),
    secPerBeat: 0.5,
    setStrips() {},
    setBuffer() {},
    setKit: (sounds: readonly PadSound[]) => void (player.kit = sounds),
    clear() {},
    setSpace() {},
    setMaster() {},
    setCycle() {},
    setClick() {},
    play: ({ countInBeats = 0 }) => context.currentTime + countInBeats * song.secPerBeat,
    stop() {},
    positionSec: () => 0,
    stripLevel: () => 0,
    stripSqueeze: () => 0,
  };
  const microphone = {
    isOpen: false,
    deviceId: 'mic',
    asks: false,
    opened: 0,
    problem: null as Error | null,
    onLost: null as (() => void) | null,
    onOutputsChange: null as (() => void) | null,
    open: async () => {
      microphone.opened += 1;
      if (microphone.asks) await new Promise<void>((resolve) => (grant = resolve));
      if (microphone.problem) throw microphone.problem;
      microphone.isOpen = true;
    },
    close: () => void (microphone.isOpen = false),
    startCapture: (handler: (chunk: CaptureChunk) => void) => void (onChunk = handler),
    stopCapture: async () => void (onChunk = null),
    level: () => 0.5,
    setMonitor() {},
    devices: async () => [],
    reportedRoundTripSec: () => 0,
    measureRoundTripSec: async () => null,
    dispose() {},
  };
  const engine = {
    context,
    mixer: { setPadsLevel() {}, songInput: {} },
    pads: { setSound, trigger, sounding, release: vi.fn() },
    sequencer: {
      bpm: 120,
      swing: 0,
      setTempo: (bpm: number) => void (engine.sequencer.bpm = bpm),
      setSwing() {},
      setPattern() {},
      setClick() {},
      setPadModes,
      start() {},
      stop() {},
    },
    song,
    resume: async () => {},
  };
  useStudio.getState().attach(engine as unknown as AudioEngine);
  attachTracks(engine as unknown as AudioEngine, microphone as unknown as MicrophoneControl);
  if (store) await loadSongs(store);

  const settle = () => vi.advanceTimersByTimeAsync(1000);
  const hear = (samples: Float32Array<ArrayBuffer>) => {
    const startFrame = Math.round(context.currentTime * RATE);
    context.currentTime += samples.length / RATE;
    onChunk?.({ startFrame, samples });
  };
  const pads = () => usePads.getState();
  const tracks = () => useTracks.getState();
  const studio = () => useStudio.getState();
  /** Tap Record, hit something, tap again. */
  const record = async (pad: number, sound = hit(0.4, 1)) => {
    await pads().recordPad(pad);
    hear(sound);
    await pads().stopRecordingPad();
    await settle();
  };
  const take = (id: string | undefined) => tracks().song.takes.find((each) => each.id === id);
  return {
    pads,
    tracks,
    studio,
    own: (pad: number) => studio().project.pads?.[pad] ?? null,
    take,
    bank,
    player,
    setSound,
    trigger,
    sounding,
    setPadModes,
    microphone,
    grant: () => grant(),
    context,
    store,
    hear,
    settle,
    record,
    restSongs,
    loadSongs,
    notice: () => useBooth.getState().notice,
  };
}

const kit = () => renderKit(defaultProject().kitId, RATE);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  vi.stubGlobal('localStorage', fakeStorage());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a sound recorded for a pad', () => {
  it('is cut to where it starts, kept with the song, and played by that pad', async () => {
    const app = await start();
    const before = [...app.bank];
    await app.record(0);
    const own = app.own(0)!;
    expect(own).toMatchObject({ name: 'My kick', semitones: 0, level: 0.75 });
    expect(own.startSec).toBeCloseTo(0.397, 3);
    // As far as it can be heard: 40 dB down, and a little more.
    expect(own.startSec + own.lengthSec).toBeCloseTo(1.38, 2);
    expect(app.take(own.takeId)).toMatchObject({
      name: 'My kick',
      kind: 'recording',
      frames: 1400,
    });
    expect(app.bank[0]).toEqual(cutPad(own, { sampleRate: RATE, channels: [hit(0.4, 1)] }, RATE));
    // Only that pad was made again, and it is heard.
    expect(app.bank.slice(1)).toEqual(before.slice(1));
    expect(app.setSound.mock.calls.filter(([pad]) => pad !== 0)).toHaveLength(7);
    expect(app.trigger).toHaveBeenLastCalledWith(0);
    // Whole on the device, and in the song that is saved there.
    const { id } = app.tracks().song;
    expect((await app.store!.loadTake(own.takeId))!.channels[0]).toHaveLength(1400);
    expect(await app.store!.loadSong(id)).toMatchObject({
      takes: [{ id: own.takeId }],
      beat: { pads: [own, ...new Array<null>(BANK_SIZE - 1).fill(null)] },
    });
    expect(app.microphone.isOpen).toBe(false);
    expect(app.tracks()).toMatchObject({ recording: 'off', microphone: 'closed' });
    expect(app.pads().recordingPad).toBeNull();
    expect(app.tracks().canUndo).toBe(false);
  });

  it('gets a name of its own each time', async () => {
    const app = await start();
    await app.record(3);
    await app.record(3);
    expect(app.tracks().song.takes.map((take) => take.name)).toEqual(['My hat', 'My hat 2']);
    expect(app.own(3)!.name).toBe('My hat');
  });

  it('stops the loop, and stops by itself after twelve seconds', async () => {
    const app = await start();
    app.studio().togglePlay();
    await app.pads().recordPad(1);
    expect(app.studio().playing).toBe(false);
    expect(app.pads().recordingPad).toBe(1);
    app.hear(hit(0, 11.9));
    expect(app.pads().recordingPad).toBe(1);
    app.hear(hit(0, 0.25));
    await app.settle();
    expect(app.pads().recordingPad).toBeNull();
    expect(app.take(app.own(1)!.takeId)!.frames).toBe(MAX_PAD_SEC * RATE);
  });

  it('changes nothing when the microphone is refused, and says why', async () => {
    const app = await start();
    app.microphone.problem = await refusal();
    await app.pads().recordPad(0);
    expect(app.notice()).toMatch(/microphone is not allowed/);
    expect(app.pads().recordingPad).toBeNull();
    expect(app.tracks()).toMatchObject({ recording: 'off', microphone: 'closed' });
    expect(app.studio().project).toEqual(defaultProject());
    expect(app.tracks().song.takes).toEqual([]);
  });

  it('can be given up while the browser is still asking', async () => {
    const app = await start();
    app.microphone.asks = true;
    const asking = app.pads().recordPad(0);
    expect(app.tracks().microphone).toBe('asking');
    await app.pads().stopRecordingPad();
    expect(app.pads().recordingPad).toBeNull();
    app.grant();
    await asking;
    await app.settle();
    expect(app.tracks()).toMatchObject({ recording: 'off', microphone: 'closed' });
    expect(app.own(0)).toBeNull();
  });

  it('leaves the kit’s sound where there was nothing to hear', async () => {
    const app = await start();
    await app.record(0, new Float32Array(2000));
    expect(app.own(0)).toBeNull();
    expect(app.tracks().song.takes).toEqual([]);
    expect(app.notice()).toMatch(/Nothing was heard/);
  });

  it('waits for a song that is being recorded, and the other way round', async () => {
    const app = await start();
    app.tracks().toggleRecord();
    await app.settle();
    await app.pads().recordPad(0);
    expect(app.pads().recordingPad).toBeNull();
    expect(app.notice()).toMatch(/song is being recorded/);
    app.tracks().toggleRecord();
    await app.settle();

    await app.pads().recordPad(0);
    expect(app.tracks().recording).toBe('pad');
    app.hear(hit(0.1, 1));
    // The song's own Record key, wherever it is pressed, ends what is being recorded.
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.tracks().recording).toBe('off');
    expect(app.own(0)).not.toBeNull();
  });

  it('leaves the microphone on for a track that is armed', async () => {
    const app = await start();
    app.tracks().addTrack();
    app.tracks().toggleArm(app.tracks().song.tracks[1]!.id);
    await app.settle();
    await app.record(0);
    expect(app.microphone.isOpen).toBe(true);
    expect(app.tracks()).toMatchObject({ microphone: 'open' });
    expect(app.tracks().armedTrackId).toBe(app.tracks().song.tracks[1]!.id);
  });

  it('is kept, in its own song, when another one is opened in the middle of it', async () => {
    const app = await start();
    const { id } = app.tracks().song;
    await app.pads().recordPad(0);
    app.hear(hit(0.1, 1));
    await app.tracks().newSong();
    await app.settle();
    expect(app.tracks().song.id).not.toBe(id);
    expect(app.studio().project.pads).toBeUndefined();
    expect(app.bank).toEqual(kit());
    await app.tracks().openSong(id);
    await app.settle();
    expect(app.own(0)!.name).toBe('My kick');
    expect(app.bank[0]).not.toEqual(kit()[0]);
  });

  it('is kept when the microphone is unplugged or a call comes in', async () => {
    const app = await start();
    await app.pads().recordPad(0);
    app.hear(hit(0.1, 1));
    app.microphone.onLost!();
    await app.settle();
    expect(app.own(0)).not.toBeNull();
    expect(app.notice()).toMatch(/kept/);

    await app.pads().recordPad(1);
    app.hear(hit(0.1, 1));
    app.context.state = 'suspended';
    app.context.dispatchEvent(new Event('statechange'));
    await app.settle();
    expect(app.own(1)).not.toBeNull();
  });

  it('is on its pad when the device is full, and it is said that it is not kept', async () => {
    const app = await start();
    const store = vi.spyOn(app.store!, 'appendTake').mockRejectedValue(await full());
    await app.record(0);
    const own = app.own(0)!;
    expect(own.name).toBe('My kick');
    expect(app.bank[0]).not.toEqual(kit()[0]);
    expect(app.take(own.takeId)).toBeDefined();
    expect(app.notice()).toMatch(/no room left.*not kept.*Delete a song/);
    expect(await app.store!.loadTake(own.takeId)).toBeNull();
    // Another device error is no different: what was played cannot be played again.
    store.mockRejectedValue(new Error('disk'));
    await app.record(1);
    expect(app.own(1)!.name).toBe('My snare');
    expect(app.notice()).toMatch(/could not be saved.*Save the song as a file/);
  });

  it('can be thrown away, and then everything is as it was', async () => {
    const app = await start();
    await app.record(0);
    const { project } = app.studio();
    const { takes } = app.tracks().song;
    const before = app.notice();
    await app.pads().recordPad(0);
    app.hear(hit(0.4, 1));
    const over = app.pads().cancelRecordingPad();
    // Stop comes too late.
    await Promise.all([over, app.pads().stopRecordingPad()]);
    await app.settle();
    expect(app.studio().project).toBe(project);
    expect(app.tracks().song.takes).toBe(takes);
    expect(app.pads().recordingPad).toBeNull();
    expect(app.tracks()).toMatchObject({ recording: 'off', microphone: 'closed' });
    expect(app.notice()).toBe(before);
    // Nothing to throw away.
    await app.pads().cancelRecordingPad();
    await app.record(0);
    expect(app.own(0)!.takeId).not.toBe(project.pads![0]!.takeId);
  });

  it('is waited for by a new version of the app', async () => {
    const app = await start();
    await app.pads().recordPad(0);
    let rested = false;
    const resting = app.restSongs().then(() => (rested = true));
    app.hear(hit(0.1, 1));
    await app.settle();
    expect(rested).toBe(false);
    void app.pads().stopRecordingPad();
    await app.settle();
    await resting;
    expect(await app.store!.loadSong(app.tracks().song.id)).toMatchObject({
      beat: { pads: [{ name: 'My kick' }, ...new Array<null>(BANK_SIZE - 1).fill(null)] },
    });
  });
});

describe('a file for a pad', () => {
  const file = () => new File(['x'], 'Door.wav', { type: 'audio/wav' });
  const decode = async (channels: Float32Array[]) => {
    const local = await import('@/sources/local');
    vi.spyOn(local, 'decodeAudioFile').mockResolvedValue({
      audio: { sampleRate: RATE, channels },
      meta: { title: 'The old kitchen door' },
    } as never);
  };

  it('is kept from where its sound starts, no longer than a pad can play', async () => {
    const app = await start();
    await decode([hit(5, 30), hit(5, 30)]);
    await app.pads().importPad(2, file());
    await app.settle();
    const own = app.own(2)!;
    expect(own).toMatchObject({ name: 'The old kitc', startSec: 0, lengthSec: MAX_PAD_SEC });
    expect(app.take(own.takeId)).toMatchObject({
      name: 'The old kitchen door',
      kind: 'import',
      frames: MAX_PAD_SEC * RATE,
      channels: 2,
    });
    expect(app.pads().busyPad).toBeNull();
    expect(app.trigger).toHaveBeenLastCalledWith(2);
  });

  it('that cannot be used leaves the pad as it is and says why', async () => {
    const app = await start();
    await app.pads().importPad(2, new File(['x'], 'letter.txt', { type: 'text/plain' }));
    expect(app.notice()).toMatch(/not a kind of sound file/);
    await decode([new Float32Array(100)]);
    await app.pads().importPad(2, file());
    expect(app.notice()).toMatch(/no sound in that file/);
    expect(app.own(2)).toBeNull();
    expect(app.pads().busyPad).toBeNull();
  });
});

describe('a file that is still being read when another song is opened', () => {
  it('is not put on a pad of that song', async () => {
    const app = await start();
    await app.record(2);
    const second = app.own(2);
    const first = app.tracks().song.id;
    await app.tracks().newSong();
    await app.settle();
    const local = await import('@/sources/local');
    let read = (): void => undefined;
    const audio = { sampleRate: RATE, channels: [hit(0, 1)] };
    vi.spyOn(local, 'decodeAudioFile').mockReturnValue(
      new Promise((resolve) => {
        read = () => resolve({ audio, meta: { title: 'Door' } } as never);
      }),
    );
    const importing = app.pads().importPad(2, new File(['x'], 'Door.wav', { type: 'audio/wav' }));
    await app.settle();
    await app.tracks().openSong(first);
    await app.settle();
    read();
    await importing;
    expect(app.own(2)).toEqual(second);
    expect(app.tracks().song.takes.map(({ name }) => name)).not.toContain('Door');
    expect(app.notice()).toMatch(/another song was opened/);
  });
});

describe('a recording of the song on a pad', () => {
  /** A song with four seconds sung on a track, silent for the first of them. */
  async function sung() {
    const app = await start();
    app.tracks().toggleRecord();
    await app.settle();
    app.hear(new Float32Array(2000));
    await vi.advanceTimersByTimeAsync(2000);
    app.hear(hit(1, 3));
    app.tracks().toggleRecord();
    await app.settle();
    const { takes, tracks } = app.tracks().song;
    return { app, take: takes[0]!, clip: tracks[1]!.clips[0]! };
  }

  it('begins with the first sound of the stretch', async () => {
    const { app, take, clip } = await sung();
    await app.pads().clipToPad(clip.id, 7);
    await app.settle();
    const own = app.own(7)!;
    expect(own.takeId).toBe(take.id);
    expect(own.startSec).toBeCloseTo(2.997, 2);
    expect(own.startSec + own.lengthSec).toBeCloseTo(6, 2);
    await app.pads().padFromTake(6, take.id, 3.5, 0.5, 'Bit');
    expect(app.own(6)).toMatchObject({ name: 'Bit', lengthSec: 0.5 });
    // One recording, on two pads and in the song: it is held once.
    expect(app.tracks().song.takes).toHaveLength(1);
  });

  it('cannot be deleted while a pad plays it, and Undo leaves the pads alone', async () => {
    const { app, take, clip } = await sung();
    await app.pads().clipToPad(clip.id, 7);
    app.tracks().deleteSelected();
    app.tracks().undo();
    app.tracks().undo();
    expect(app.own(7)).not.toBeNull();
    app.tracks().deleteTake(take.id);
    expect(app.tracks().song.takes).toHaveLength(1);
    expect(app.notice()).toContain(`“${app.own(7)!.name}”`);
  });

  it('is counted for what a song can hold', async () => {
    const { app } = await sung();
    const long = { ...app.tracks().song.takes[0]!, id: 'long', frames: 39.95 * 60 * RATE };
    const { useTracks } = await import('./tracks');
    useTracks.setState({
      song: { ...app.tracks().song, takes: [...app.tracks().song.takes, long] },
    });
    await app.pads().padFromTake(0, 'long', 0, 1);
    expect(app.own(0)).toBeNull();
    expect(app.notice()).toMatch(/minutes of recordings/);
  });
});

describe('changing an own sound', () => {
  it('is a step to undo for every knob that is turned, and for every switch', async () => {
    const app = await start();
    await app.record(0);
    const own = app.own(0)!;
    for (const semitones of [1, 2, 3]) app.pads().changePad(0, { semitones });
    app.pads().changePad(0, { level: 0.2 });
    app.pads().changePad(0, { level: 0.1 });
    app.pads().changePad(0, { group: 1 });
    app.pads().changePad(0, { group: 2 });
    app.studio().undoLoop();
    expect(app.own(0)).toEqual({ ...own, semitones: 3, level: 0.1, group: 1 });
    app.studio().undoLoop();
    app.studio().undoLoop();
    expect(app.own(0)).toEqual({ ...own, semitones: 3 });
    app.studio().undoLoop();
    expect(app.own(0)).toEqual(own);
    app.studio().undoLoop();
    expect(app.own(0)).toBeNull();
    app.studio().redoLoop();
    expect(app.own(0)).toEqual(own);
    // Nor are two pads one.
    await app.record(1);
    app.pads().changePad(0, { level: 0.2 });
    app.pads().changePad(1, { level: 0.2 });
    app.studio().undoLoop();
    expect(app.own(0)!.level).toBe(0.2);
  });

  it('stays inside its recording, is heard once it settles, and is saved', async () => {
    const app = await start();
    await app.record(0);
    app.trigger.mockClear();
    app.pads().changePad(0, { semitones: 5 });
    app.pads().changePad(0, { semitones: 7, startSec: 1, lengthSec: 9 });
    expect(app.own(0)).toMatchObject({ semitones: 7, startSec: 1 });
    expect(app.own(0)!.lengthSec).toBeCloseTo(0.4, 5);
    await app.settle();
    expect(app.trigger).toHaveBeenCalledTimes(1);
    app.pads().changePad(0, { name: 'Pot' });
    await app.settle();
    expect(app.trigger).toHaveBeenCalledTimes(1);
    app.pads().changePad(4, { semitones: 1 });
    expect(app.own(4)).toBeNull();
    expect(parseProject(serializeProject(app.studio().project))!.pads![0]).toEqual(app.own(0));
  });

  it('keeps it through a change of kit, and gives the kit’s back when asked', async () => {
    const app = await start();
    await app.record(0);
    const mine = app.bank[0];
    app.studio().pickKit('dusty');
    expect(app.bank[0]).toBe(mine);
    expect(app.bank[1]).toEqual(renderKit('dusty', RATE)[1]);
    app.pads().clearPad(0);
    expect(app.bank).toEqual(renderKit('dusty', RATE));
    expect(app.studio().project).not.toHaveProperty('pads');
    // The recording is still there, to be put on a pad again.
    expect(app.tracks().song.takes).toHaveLength(1);
  });

  it('is heard in the song as well', async () => {
    const app = await start();
    await app.record(0);
    app.tracks().setView('tracks');
    expect(app.player.kit[0]).toBe(app.bank[0]);
    app.pads().changePad(0, { semitones: -5 });
    await app.settle();
    expect(app.player.kit[0]).toBe(app.bank[0]);
  });
});

describe('a file of the song', () => {
  /** An app whose renders are only written down. */
  async function exporting(store: MemoryStore) {
    const renders: SongRender[] = [];
    vi.doMock('@/engine/tracks/render', () => ({
      renderSong: (render: SongRender) => {
        renders.push(render);
        return { done: Promise.reject(new Error('not here')), progress: () => 0, cancel() {} };
      },
    }));
    const app = await start(store);
    vi.doUnmock('@/engine/tracks/render');
    const render = async () => {
      void app.tracks().exportSong({ sampleRate: 44100, bits: 16 });
      await app.settle();
      return renders.splice(0)[0];
    };
    return { ...app, render, rendered: () => renders.length };
  }

  it('has the own sounds in it, at the rate of the file', async () => {
    const app = await exporting(new MemoryStore());
    app.tracks().addLoop(0);
    await app.record(0);
    const { kit: sounds } = (await app.render())!;
    const audio = { sampleRate: RATE, channels: [hit(0.4, 1)] };
    expect(sounds[0]!.audio).toEqual(cutPad(app.own(0)!, audio, 44100).audio);
    expect(sounds[1]).toEqual(renderKit(defaultProject().kitId, 44100)[1]);
  });

  it('is not made with another sound than the one that was asked for', async () => {
    const store = lastingStore();
    const first = await start(store);
    first.tracks().addLoop(0);
    await first.record(0);
    await first.record(5);
    vi.spyOn(store, 'loadTake').mockResolvedValue(null);
    const app = await exporting(store);
    await app.settle();
    expect(await app.render()).toBeUndefined();
    expect(app.notice()).toMatch(/“My kick” could not be read/);
    // The tom is not in this loop, so it holds nothing up.
    app.pads().clearPad(0);
    expect(await app.render()).toBeDefined();
  });

  it('is not made of another song that is opened while its sound is being read', async () => {
    const store = lastingStore();
    const before = await start(store);
    before.tracks().addLoop(0);
    await before.record(0);
    const first = before.tracks().song.id;
    await before.tracks().newSong();
    before.tracks().addLoop(0);
    await before.settle();
    const second = before.tracks().song.id;
    await before.tracks().openSong(first);
    await before.settle();

    const app = await exporting(store);
    let read = (): void => undefined;
    const slow = new Promise<null>((resolve) => (read = () => resolve(null)));
    vi.spyOn(store, 'loadTake').mockReturnValue(slow);
    await app.tracks().openSong(second);
    await app.tracks().openSong(first);
    const exported = app.tracks().exportSong({ sampleRate: 44100, bits: 16 });
    await app.tracks().openSong(second);
    read();
    await app.settle();
    expect(await exported).toBe(false);
    expect(app.rendered()).toBe(0);
    expect(app.notice()).toMatch(/another song was opened/);
    expect(app.notice()).not.toMatch(/could not be read/);
    expect(app.tracks().exporting).toBe(false);
  });
});

describe('coming back', () => {
  it('has the kit’s sound until the recording has been read, and says so', async () => {
    const store = lastingStore();
    const first = await start(store);
    await first.record(0);
    const own = first.own(0)!;

    const app = await start(null);
    expect(app.own(0)).toEqual(own);
    expect(app.bank).toEqual(kit());
    expect([...app.pads().missing]).toEqual([0]);
    expect(app.pads().peaksOf(0)).toBeNull();
    await app.loadSongs(store);
    await app.settle();
    expect(app.pads().missing.size).toBe(0);
    expect(app.bank[0]).toEqual(first.bank[0]);
    expect(app.pads().peaksOf(0)!.durationSec).toBe(1.4);
  });

  it('keeps the kit’s sound when the recording cannot be read', async () => {
    const store = lastingStore();
    const first = await start(store);
    await first.record(0);
    vi.spyOn(store, 'loadTake').mockResolvedValue(null);
    const app = await start(store);
    await app.settle();
    expect(app.bank).toEqual(kit());
    expect([...app.pads().missing]).toEqual([0]);
    expect(app.own(0)).not.toBeNull();
    expect(app.notice()).toMatch(/could not be read/);
  });

  it('plays and saves a beat without own sounds as before', async () => {
    localStorage.setItem('spindle.studio.v1', serializeProject({ ...defaultProject(), bpm: 97 }));
    const app = await start();
    await app.settle();
    expect(app.bank).toEqual(kit());
    expect(app.pads().missing.size).toBe(0);
    const song = (await app.store!.loadSong(app.tracks().song.id)) as SongDoc;
    expect(serializeProject(song.beat)).toBe(serializeProject({ ...defaultProject(), bpm: 97 }));
  });

  it('does not record or read anything before the songs are there', async () => {
    const app = await start(null);
    await app.pads().recordPad(0);
    expect(app.pads().recordingPad).toBeNull();
    expect(app.notice()).toMatch(/still being read/);
  });
});

describe('sampling onto the next free pad', () => {
  const sample = async (app: Awaited<ReturnType<typeof start>>, sound = hit(0.1, 0.5)) => {
    await app.pads().samplePad();
    const pad = app.pads().recordingPad;
    if (pad === null) return null;
    app.hear(sound);
    await app.pads().stopRecordingPad();
    await app.settle();
    return pad;
  };

  it('begins with the second bank, shows it when the sound is there, and plays it', async () => {
    const app = await start();
    expect(await sample(app)).toBe(8);
    expect(app.own(8)).toMatchObject({ name: 'Sound', mode: 'once' });
    expect(app.studio()).toMatchObject({ bank: 1, selectedPad: 8 });
    expect(app.trigger).toHaveBeenLastCalledWith(8);
    expect(app.bank[8]).not.toBeNull();
    expect(await sample(app)).toBe(9);
    expect(app.own(9)!.name).toBe('Sound 2');
  });

  it('goes on in the bank that is shown, then in the next one, and from the last to the second', async () => {
    const app = await start();
    app.studio().setBank(3);
    expect(await sample(app)).toBe(24);
    const own = app.own(24)!;
    app.studio().setPads(new Map(Array.from({ length: 8 }, (_, i) => [24 + i, own])));
    expect(await sample(app)).toBe(8);
    expect(app.studio().bank).toBe(1);
  });

  it('says so when every pad has a sound', async () => {
    const app = await start();
    await sample(app);
    const own = app.own(8)!;
    app.studio().setPads(new Map(Array.from({ length: 24 }, (_, i) => [8 + i, own])));
    expect(await sample(app)).toBeNull();
    expect(app.notice()).toMatch(/Every pad has a sound/);
    expect(app.microphone.isOpen).toBe(false);
  });

  it('stays where it is when nothing was heard', async () => {
    const app = await start();
    await sample(app, new Float32Array(2000));
    expect(app.studio().bank).toBe(0);
    expect(app.own(8)).toBeNull();
  });
});

describe('chopping a recording', () => {
  /** A recording of two seconds on pad 0, with nothing else done to it. */
  async function recorded() {
    const app = await start();
    await app.record(0, hit(0, 2));
    return { app, from: (name: string) => ({ ...app.own(0)!, name }) };
  }

  it('puts the parts on one pad after another, in one group, and shows and plays the first', async () => {
    const { app, from } = await recorded();
    await app.pads().chopToPads(from('Break'), [0, 0.5, 1, 2], 14);
    await app.settle();
    const parts = [14, 15, 16].map((pad) => app.own(pad)!);
    expect(
      parts.map(({ name, startSec, lengthSec, group }) => [name, startSec, lengthSec, group]),
    ).toEqual([
      ['Break 1', 0, 0.5, 1],
      ['Break 2', 0.5, 0.5, 1],
      ['Break 3', 1, 1, 1],
    ]);
    expect(app.own(17)).toBeNull();
    // It dies away, and so do its parts.
    expect(parts[0]!.level).toBeGreaterThan(parts[2]!.level);
    expect(app.studio()).toMatchObject({ bank: 1, selectedPad: 14 });
    expect(app.trigger).toHaveBeenLastCalledWith(14);
    // The parts of another one do not cut these off; those that they replace do not count.
    await app.pads().chopToPads(from('Two'), [0, 1, 2], 20);
    expect(app.own(20)!.group).toBe(2);
    await app.pads().chopToPads(from('Two'), [0, 1, 2], 20);
    expect(app.own(20)!.group).toBe(2);
    expect(app.pads().busyPad).toBeNull();
  });

  it('keeps what was done to it, and is one thing to undo', async () => {
    const { app } = await recorded();
    app.pads().changePad(0, { semitones: 2, reverse: true, fitBeats: 4, lengthSec: 1 });
    app.studio().selectPad(0);
    const { project } = app.studio();
    await app.pads().chopToPads(app.own(0)!, [0, 0.25, 1], 8);
    expect([app.own(8), app.own(9)]).toMatchObject([
      { startSec: 0.25, semitones: 2, reverse: true, fitBeats: 3 },
      { startSec: 0, semitones: 2, reverse: true, fitBeats: 1 },
    ]);
    app.studio().undoLoop();
    expect(app.studio().project).toBe(project);
    expect(app.studio()).toMatchObject({ bank: 0, selectedPad: 0 });
  });

  it('says so when not all of them fit, or there are none', async () => {
    const { app, from } = await recorded();
    const cuts = Array.from({ length: 5 }, (_, i) => i * 0.4);
    await app.pads().chopToPads(from('Break'), cuts, 30);
    expect(app.own(31)!.name).toBe('Break 2');
    expect(app.notice()).toMatch(/Only the first 2 of 4 parts/);
    const { project } = app.studio();
    await app.pads().chopToPads(from('Break'), [5, 9], 8);
    expect(app.notice()).toMatch(/no part long enough/);
    await app.pads().chopToPads({ ...from('Break'), takeId: 'gone' }, [0, 1], 8);
    expect(app.studio().project).toBe(project);
  });
});

describe('a pad’s sound on another pad', () => {
  it('goes there with its settings, and what was there comes here', async () => {
    const app = await start();
    await app.record(0);
    app.pads().changePad(0, { mode: 'hold', reverse: true, group: 2, semitones: 3 });
    const first = app.own(0)!;
    expect(first).toMatchObject({ mode: 'hold', reverse: true, group: 2, semitones: 3 });
    app.pads().movePad(0, 9);
    expect([app.own(0), app.own(9)]).toEqual([null, first]);
    expect(app.studio()).toMatchObject({ bank: 1, selectedPad: 9 });

    await app.record(1);
    const second = app.own(1)!;
    app.pads().movePad(9, 1);
    expect([app.own(1), app.own(9)]).toEqual([first, second]);

    app.pads().copyPad(9, 30);
    expect([app.own(9), app.own(30)]).toEqual([second, second]);
    // The person stays with the one they were at.
    expect(app.studio()).toMatchObject({ bank: 0, selectedPad: 1 });
    await app.settle();
    expect(app.trigger).toHaveBeenLastCalledWith(30);
    // One recording each, however many pads play it.
    expect(app.tracks().song.takes).toHaveLength(2);

    const { project } = app.studio();
    app.pads().movePad(12, 13);
    app.pads().copyPad(9, 9);
    app.pads().copyPad(9, PAD_COUNT);
    expect(app.studio().project).toBe(project);
  });

  it('that goes round is heard for one round, and not started over while it is going', async () => {
    const app = await start();
    await app.record(0, hit(0, 1));
    app.pads().changePad(0, { mode: 'loop', fitBeats: 2 });
    await app.settle();
    // Two beats at the tempo of the beat.
    const { bpm } = app.studio().project;
    const [pad, velocity, when, durationSec] = app.trigger.mock.lastCall as [
      number,
      number,
      undefined,
      number,
    ];
    expect([pad, velocity, when]).toEqual([0, 1, undefined]);
    expect(durationSec).toBeCloseTo(120 / bpm, 2);
    app.sounding.mockReturnValue(true);
    const heard = app.trigger.mock.calls.length;
    app.pads().changePad(0, { semitones: 2 });
    await app.settle();
    expect(app.trigger).toHaveBeenCalledTimes(heard);
  });
});
