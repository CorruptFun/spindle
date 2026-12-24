import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import type { CaptureChunk, MicrophoneControl } from '@/engine/recorder/types';
import { MemoryStore } from '@/library/memory-store';
import { defaultProject, serializeProject } from '@/studio';
import type { SongDoc, Take } from '@/studio/tracks';
import { PLAIN_PAD } from '@/studio/types';

const RATE = 8000;
/** How long the microphone takes to hand over the end of a recording. */
const LAST_BIT_MS = 400;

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

/**
 * A device that keeps songs, takes its time, and can be full: then what it has
 * can still be written over, but nothing is added.
 */
class Device extends MemoryStore {
  override readonly lasting = true as unknown as false;
  isFull = false;
  /** Writes nothing at all. */
  isBroken = false;
  slowMs = 0;
  saves = 0;
  /** What was done, in order. */
  readonly log: string[] = [];

  private wait = () =>
    this.slowMs > 0
      ? new Promise<void>((resolve) => setTimeout(resolve, this.slowMs))
      : Promise.resolve();

  private async refuse(): Promise<never> {
    // Modules are loaded afresh for each visit, so it has to be the error that visit knows.
    throw new (await import('@/library/song-store-types')).StoreFullError();
  }

  override async saveSong(song: SongDoc): Promise<void> {
    this.saves += 1;
    await this.wait();
    if (this.isBroken) throw new Error('disk');
    if (this.isFull && !(await super.loadSong(song.id))) await this.refuse();
    this.log.push(`save ${song.name}`);
    await super.saveSong(song);
  }

  override async loadSong(id: string): Promise<unknown> {
    await this.wait();
    return super.loadSong(id);
  }

  override async deleteSong(id: string): Promise<void> {
    await this.wait();
    await super.deleteSong(id);
    this.log.push('delete');
    this.isFull = false;
  }

  override async loadTake(id: string) {
    const found = await super.loadTake(id);
    await this.wait();
    return found;
  }

  /** Whether a recording is still there. */
  has = async (takeId: string) => (await super.loadTake(takeId)) !== null;
}

/** Half a second of an A. */
const tone = (seconds = 0.5): Float32Array =>
  Float32Array.from(
    { length: seconds * RATE },
    (_, i) => 0.5 * Math.sin((2 * Math.PI * 220 * i) / RATE),
  );

/** Every timer that is due, and what they set off, until this is over. */
async function finished<T>(work: Promise<T>): Promise<T> {
  let over = false;
  const done = work.finally(() => void (over = true));
  for (let i = 0; i < 400 && !over; i += 1) await vi.advanceTimersByTimeAsync(50);
  if (!over) throw new Error('It never came to an end');
  return done;
}

/** A visit to the app on this device. */
async function visit(device: Device) {
  vi.resetModules();
  const { useTracks, attachTracks, loadSongs, padDesk, restSongs } = await import('./tracks');
  const { useStudio } = await import('./studio');
  const { useBooth } = await import('./booth');
  const { usePads } = await import('./pads');
  const { useSounds } = await import('./sounds');
  const context = Object.assign(new EventTarget(), {
    currentTime: 100,
    sampleRate: RATE,
    state: 'running',
    createBufferSource: () => ({ connect() {}, disconnect() {}, start() {}, stop() {} }),
  });
  const buffers = new Map<string, unknown>();
  const nothing = () => undefined;
  const song = new Proxy(
    {
      setBuffer: (id: string, buffer: unknown) =>
        void (buffer ? buffers.set(id, buffer) : buffers.delete(id)),
      play: ({ countInBeats = 0 }) => context.currentTime + countInBeats / 2,
      positionSec: () => 0,
    } as Record<string | symbol, unknown>,
    { get: (target, key) => target[key] ?? nothing, set: () => true },
  );
  let onChunk: ((chunk: CaptureChunk) => void) | null = null;
  const microphone = {
    isOpen: true,
    deviceId: 'mic',
    open: async () => {},
    close() {},
    startCapture: (handler: (chunk: CaptureChunk) => void) => void (onChunk = handler),
    stopCapture: () => new Promise<void>((resolve) => setTimeout(resolve, LAST_BIT_MS)),
    level: () => 0,
    setMonitor() {},
    devices: async () => [],
    reportedRoundTripSec: () => 0,
  };
  const engine = {
    context,
    mixer: { setPadsLevel() {}, songInput: {} },
    pads: new Proxy({}, { get: () => nothing }),
    sequencer: new Proxy({ bpm: 120, swing: 0 } as Record<string | symbol, unknown>, {
      get: (target, key) => (key in target ? target[key] : nothing),
    }),
    song,
    resume: async () => {},
  };
  useStudio.getState().attach(engine as unknown as AudioEngine);
  attachTracks(engine as unknown as AudioEngine, microphone as unknown as MicrophoneControl);
  await finished(loadSongs(device));
  const tracks = () => useTracks.getState();
  return {
    tracks,
    studio: () => useStudio.getState(),
    pads: () => usePads.getState(),
    sounds: () => useSounds.getState(),
    notice: () => useBooth.getState().notice,
    hush: () => useBooth.getState().dismissNotice(),
    names: () =>
      tracks()
        .songs.map(({ name }) => name)
        .sort(),
    buffers,
    restSongs,
    hear: (samples: Float32Array) => onChunk?.({ startFrame: 0, samples } as CaptureChunk),
    /** A recording in the song, on no track, saved with it. */
    async record(id: string, seconds?: number) {
      const samples = tone(seconds);
      const take: Take = {
        ...{ id, name: `Take ${id}`, kind: 'recording', sampleRate: RATE },
        ...{ frames: samples.length, channels: 1, createdAt: 5 },
      };
      await finished(padDesk().addTake(take, [samples]));
      await finished(padDesk().save());
    },
    putPad: (pad: number, takeId: string) =>
      useStudio.getState().setPad(pad, {
        ...PLAIN_PAD,
        ...{ takeId, name: 'Door', startSec: 0, lengthSec: 0.4 },
      }),
    settle: () => vi.advanceTimersByTimeAsync(3000),
  };
}

/** A device with one song on it, "One", with a recording on a pad. */
async function withSong() {
  const device = new Device();
  const app = await visit(device);
  app.tracks().renameSong('One');
  await app.record('a');
  app.putPad(3, 'a');
  await app.settle();
  app.hush();
  return { device, app, original: app.tracks().song.id };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  vi.stubGlobal('localStorage', fakeStorage());
  localStorage.setItem('spindle.studio.v1', serializeProject(defaultProject()));
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('on a full device', () => {
  it('a copy that cannot be kept is not shown, and the original stays', async () => {
    const { device, app, original } = await withSong();
    device.isFull = true;
    await finished(app.tracks().duplicateSong());
    expect(app.tracks().song.id).toBe(original);
    expect(app.notice()).toMatch(/no room left.*“One” was not duplicated.*Delete/);
    expect(app.names()).toEqual(['One']);
    // It is not the open song that was refused: its own changes are kept, and said when not.
    app.hush();
    device.isBroken = true;
    app.tracks().addTrack();
    await app.settle();
    expect(app.notice()).toMatch(/could not be saved/);
  });

  it('nothing is lost by duplicating a song and deleting the original', async () => {
    const { device, app, original } = await withSong();
    device.isFull = true;
    await finished(app.tracks().duplicateSong());
    await finished(app.tracks().deleteSong(original));
    await app.settle();
    // What is on the screen now is kept, and plays what it has.
    expect(app.names()).toEqual([app.tracks().song.name]);
    for (const { id } of app.tracks().song.takes) expect(await device.has(id)).toBe(true);
    const again = await visit(device);
    expect(again.tracks().song.id).toBe(app.tracks().song.id);
    expect(again.tracks().song.takes).toEqual(app.tracks().song.takes);
  });

  it('a new song that is not kept says so, whatever was said before', async () => {
    const { device, app, original } = await withSong();
    device.isBroken = true;
    app.tracks().addTrack();
    await app.settle();
    expect(app.notice()).toMatch(/could not be saved/);
    await finished(app.tracks().newSong());
    expect(app.tracks().song.id).toBe(original);
    app.hush();
    await finished(app.tracks().newSong());
    expect(app.tracks().song.id).not.toBe(original);
    expect(app.notice()).toMatch(/“New song” .*not.*kept/);
  });

  it('asks again before it leaves what was made since it asked', async () => {
    const { device, app, original } = await withSong();
    device.isBroken = true;
    app.tracks().addTrack();
    await app.settle();
    await finished(app.tracks().newSong());
    expect(app.notice()).toMatch(/not all saved/);
    // They stay, and go on working.
    app.hush();
    app.tracks().addTrack();
    await app.settle();
    await finished(app.tracks().newSong());
    expect(app.tracks().song.id).toBe(original);
    expect(app.notice()).toMatch(/not all saved/);
    await finished(app.tracks().newSong());
    expect(app.tracks().song.id).not.toBe(original);
  });

  it('a new song is saved as soon as there is room again', async () => {
    const { device, app, original } = await withSong();
    device.isFull = true;
    await finished(app.tracks().newSong());
    expect(app.names()).toEqual(['One']);
    await finished(app.tracks().deleteSong(original));
    expect(app.names()).toEqual(['New song']);
    expect(app.notice()).toMatch(/“New song” is saved/);
  });

  it('a name that was not kept is said to be so', async () => {
    const { device, app } = await withSong();
    device.isBroken = true;
    app.tracks().addTrack();
    await app.settle();
    app.hush();
    app.tracks().renameSong('Another');
    await app.settle();
    expect(app.notice()).toMatch(/could not be saved/);
  });

  it('a file that does not fit does not keep the open song from saying it is not saved', async () => {
    const { device, app } = await withSong();
    const saved: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      saved.push(blob as Blob);
      return 'blob:x';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.stubGlobal('document', {
      createElement: () => ({ click() {}, remove() {} }),
      body: { appendChild() {} },
    });
    await finished(app.tracks().saveProject());
    device.isFull = true;
    const file = new File([saved[0]!], 'One.spindle');
    expect(await finished(app.tracks().openProject(file))).toBe(false);
    expect(app.notice()).toMatch(/not enough room/);
    expect(await device.songs()).toHaveLength(1);
    app.hush();
    device.isBroken = true;
    app.tracks().addTrack();
    await app.settle();
    expect(app.notice()).toMatch(/could not be saved/);
  });
});

describe('recordings that nothing plays any more', () => {
  it('are let go of once they are on the device, but for what the next undo needs', async () => {
    const { app } = await withSong();
    for (const id of ['b', 'c', 'd']) {
      await app.record(id);
      app.tracks().placeTake(id);
      await app.settle();
      app.tracks().undo();
      await app.settle();
    }
    // One is on a pad, and one comes back with Redo.
    expect([...app.buffers.keys()].sort()).toEqual(['a', 'd']);
    app.tracks().addTrack();
    await app.settle();
    expect([...app.buffers.keys()]).toEqual(['a']);
    // They are not gone: each is there again as soon as it is played.
    app.tracks().placeTake('b');
    await app.settle();
    expect(app.buffers.has('b')).toBe(true);
    app.tracks().undo();
    app.tracks().addTrack();
    await app.settle();
    expect(app.buffers.has('b')).toBe(false);
  });

  it('come back with an undo that goes further', async () => {
    const { app } = await withSong();
    await app.record('b');
    app.tracks().placeTake('b');
    await app.settle();
    const track = app.tracks().song.tracks.find(({ kind }) => kind === 'audio')!;
    app.tracks().removeTrack(track.id);
    app.tracks().addTrack();
    app.tracks().addTrack();
    await app.settle();
    expect(app.buffers.has('b')).toBe(false);
    for (let i = 0; i < 3; i += 1) app.tracks().undo();
    await app.settle();
    expect(app.buffers.has('b')).toBe(true);
  });

  it('stay as long as they are not on the device', async () => {
    const { device, app } = await withSong();
    device.isBroken = true;
    await app.record('b');
    await app.settle();
    expect(app.buffers.has('b')).toBe(true);
  });
});

describe('deleting a song', () => {
  /** "One" and its copy, which is open and has changes that cannot be saved. */
  async function copied() {
    const { device, app, original } = await withSong();
    await finished(app.tracks().duplicateSong());
    await app.settle();
    return { device, app, original };
  }

  it('leaves the recordings that the open one has in common with it', async () => {
    const { device, app, original } = await copied();
    expect(app.names()).toEqual(['One', 'One 2']);
    await finished(app.tracks().deleteSong(original));
    await app.settle();
    expect(app.names()).toEqual(['One 2']);
    expect(await device.has('a')).toBe(true);
  });

  it('is not done while that would take a recording from a song that cannot be saved', async () => {
    const { device, app, original } = await copied();
    // However it came about: the library has no song but the other one that lists the recording.
    const { song } = app.tracks();
    await device.deleteSong(song.id);
    device.isBroken = true;
    app.tracks().addTrack();
    await finished(app.tracks().deleteSong(original));
    expect(await device.has('a')).toBe(true);
    expect(await device.songs()).toHaveLength(1);
    expect(app.notice()).toMatch(/not deleted.*recordings/);
    // It can be once the open song is safe.
    device.isBroken = false;
    await finished(app.tracks().deleteSong(original));
    expect(app.names()).toEqual(['One 2']);
    expect(await device.has('a')).toBe(true);
  });

  it('saves what is open first, when it has something new', async () => {
    const { device, app, original } = await copied();
    app.tracks().addTrack();
    device.log.length = 0;
    await finished(app.tracks().deleteSong(original));
    expect(device.log).toEqual(['save One 2', 'delete']);
  });
});

describe('two wishes at once', () => {
  it.each([0, 10, 25, 50])('make one new song when pressed twice %i ms apart', async (gap) => {
    const { device, app } = await withSong();
    device.slowMs = 30;
    const before = device.saves;
    const first = app.tracks().newSong();
    await vi.advanceTimersByTimeAsync(gap);
    await finished(Promise.all([first, app.tracks().newSong()]));
    expect(app.names()).toEqual(['New song', 'One']);
    expect(app.tracks().song.name).toBe('New song');
    expect(device.saves - before).toBeLessThan(5);
  });

  it('make one copy, also while a recording is being put away', async () => {
    const { device, app } = await withSong();
    device.slowMs = 30;
    app.tracks().toggleRecord();
    await app.settle();
    const first = app.tracks().duplicateSong();
    await vi.advanceTimersByTimeAsync(LAST_BIT_MS / 2);
    await finished(Promise.all([first, app.tracks().duplicateSong()]));
    expect(app.names()).toEqual(['One', 'One 2']);
    expect(app.tracks()).toMatchObject({ recording: 'off', song: { name: 'One 2' } });
  });

  it('end with the song that was chosen last', async () => {
    const { device, app, original } = await withSong();
    await finished(app.tracks().newSong());
    const second = app.tracks().song.id;
    await finished(app.tracks().newSong());
    device.slowMs = 30;
    const { openSong } = app.tracks();
    await finished(Promise.all([openSong(original), openSong(second), openSong(original)]));
    expect(app.tracks().song.id).toBe(original);
  });

  it.each([0, 20, 40, 80, 120])(
    'keep every recording when a song is copied and deleted %i ms later',
    async (gap) => {
      const { device, app, original } = await withSong();
      device.slowMs = 30;
      const copying = app.tracks().duplicateSong();
      await vi.advanceTimersByTimeAsync(gap);
      await finished(Promise.all([copying, app.tracks().deleteSong(original)]));
      expect(app.names()).toEqual(['One 2']);
      expect(app.tracks().song.name).toBe('One 2');
      expect(await device.has('a')).toBe(true);
    },
  );

  it.each([0, 20, 50, 100])(
    'do not bring a song back that is being deleted, %i ms later',
    async (gap) => {
      const { device, app, original } = await withSong();
      await finished(app.tracks().newSong());
      device.slowMs = 30;
      const deleting = app.tracks().deleteSong(original);
      await vi.advanceTimersByTimeAsync(gap);
      await finished(Promise.all([deleting, app.tracks().openSong(original)]));
      expect(app.tracks().song.name).toBe('New song');
      expect(app.names()).toEqual(['New song']);
      expect(app.notice()).toMatch(/not there any more/);
    },
  );

  it('do not count as having read that a song is not all saved', async () => {
    const { device, app, original } = await withSong();
    await finished(app.tracks().newSong());
    const open = app.tracks().song.id;
    device.isBroken = true;
    app.tracks().addTrack();
    const { newSong, openSong } = app.tracks();
    await finished(Promise.all([openSong(original), newSong()]));
    expect(app.tracks().song.id).toBe(open);
    expect(app.notice()).toMatch(/not all saved/);
    // And now they have.
    await finished(app.tracks().openSong(original));
    expect(app.tracks().song.id).toBe(original);
  });

  it('do not go round and round with something else that saves', async () => {
    const { device, app } = await withSong();
    device.slowMs = 30;
    app.tracks().addTrack();
    const before = device.saves;
    expect(await finished(Promise.all([app.restSongs(), app.tracks().newSong()]))).toEqual([
      true,
      undefined,
    ]);
    expect(app.tracks().song.name).toBe('New song');
    expect(device.saves - before).toBeLessThan(6);
  });
});

describe('a recording that is on its way to a pad', () => {
  /** A second visit, where the recording is not in memory yet and nothing plays it. */
  async function unread() {
    const device = new Device();
    const first = await visit(device);
    first.tracks().renameSong('One');
    await first.record('a');
    await first.settle();
    const app = await visit(device);
    await app.settle();
    device.slowMs = 500;
    return { device, app };
  }

  it('cannot be deleted before it is there', async () => {
    const { device, app } = await unread();
    const putting = app.pads().padFromTake(3, 'a', 0, 0.4, 'Bit');
    await vi.advanceTimersByTimeAsync(200);
    app.tracks().deleteTake('a');
    expect(app.notice()).toMatch(/being used.*moment/);
    await finished(putting);
    await app.settle();
    expect(app.studio().project.pads?.[3]).toMatchObject({ name: 'Bit', takeId: 'a' });
    expect(app.tracks().song.takes).toHaveLength(1);
    expect(await device.has('a')).toBe(true);
  });

  it('can be once it is not wanted after all', async () => {
    const { device, app } = await unread();
    device.loadTake = async () => null;
    await finished(app.pads().padFromTake(3, 'a', 0, 0.4));
    app.tracks().deleteTake('a');
    await app.settle();
    expect(app.tracks().song.takes).toHaveLength(0);
  });

  it('is waited for before the app goes to a new version', async () => {
    const { app } = await unread();
    void app.pads().padFromTake(3, 'a', 0, 0.4, 'Bit');
    expect(await finished(app.restSongs())).toBe(true);
    expect(app.studio().project.pads?.[3]).toMatchObject({ name: 'Bit' });
  });

  it('is not replaced by a sound that was kept and arrives later, or the other way round', async () => {
    const { app } = await unread();
    expect(await finished(app.sounds().keepTake('a', 0, 0.4, 'Kept'))).toBe(true);
    const [kept] = app.sounds().list;
    const app2 = app;
    const song = app2.tracks().song.id;
    await finished(app2.tracks().newSong());
    await finished(app2.tracks().openSong(song));
    app2.hush();
    const putting = app2.pads().padFromTake(3, 'a', 0, 0.4, 'Bit');
    expect(await finished(app2.sounds().putOnPad(kept!.id, 3))).toBe(false);
    expect(app2.notice()).toMatch(/moment/);
    await finished(putting);
    expect(app2.studio().project.pads?.[3]).toMatchObject({ name: 'Bit' });

    app2.hush();
    const copying = app2.sounds().putOnPad(kept!.id, 4);
    await finished(app2.pads().padFromTake(4, 'a', 0, 0.4, 'Bit'));
    expect(app2.notice()).toMatch(/moment/);
    expect(await finished(copying)).toBe(true);
    expect(app2.studio().project.pads?.[4]).toMatchObject({ name: 'Kept' });
  });
});

describe('recordings that nothing plays', () => {
  it('are held one at a time when they are listened to', async () => {
    const device = new Device();
    const first = await visit(device);
    for (const id of ['a', 'b', 'c']) await first.record(id);
    first.putPad(3, 'a');
    await first.settle();
    const app = await visit(device);
    await app.settle();
    expect([...app.buffers.keys()]).toEqual(['a']);
    for (const id of ['b', 'c', 'a']) {
      app.tracks().auditionTake(id);
      await app.settle();
    }
    // What a pad plays stays. Of the others there is the last one, to be heard again at once.
    expect([...app.buffers.keys()].sort()).toEqual(['a', 'c']);
    app.putPad(4, 'c');
    app.tracks().auditionTake('b');
    await app.settle();
    expect([...app.buffers.keys()].sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('a recording that Undo in Beat could bring back', () => {
  it('is not deleted, in memory or on the device', async () => {
    const { device, app } = await withSong();
    const { project } = app.studio();
    app.pads().clearPad(3);
    app.tracks().deleteTake('a');
    await app.settle();
    expect(app.notice()).toMatch(/Undo in Beat/);
    expect(await device.has('a')).toBe(true);
    app.studio().undoLoop();
    expect(app.studio().project).toEqual(project);
    // Nor when Redo is what plays it.
    app.studio().undoLoop();
    expect(app.studio().project.pads).toBeUndefined();
    app.hush();
    app.tracks().deleteTake('a');
    expect(app.notice()).toMatch(/Undo in Beat/);
    expect(app.tracks().song.takes.map(({ id }) => id)).toContain('a');
  });

  it('stays in memory when another one is listened to, to be there at once', async () => {
    const device = new Device();
    const first = await visit(device);
    for (const id of ['a', 'b', 'c']) await first.record(id);
    await first.settle();
    const app = await visit(device);
    await app.settle();
    const hear = async (id: string) => {
      app.tracks().auditionTake(id);
      await app.settle();
    };
    await hear('a');
    app.putPad(4, 'a');
    app.pads().clearPad(4);
    await hear('b');
    expect([...app.buffers.keys()].sort()).toEqual(['a', 'b']);
    // The one that nothing could bring back is let go of.
    await hear('c');
    expect([...app.buffers.keys()].sort()).toEqual(['a', 'c']);
  });

  it('can be deleted once the song has been put away: its history is gone', async () => {
    const { device, app, original } = await withSong();
    app.pads().clearPad(3);
    await finished(app.tracks().newSong());
    await finished(app.tracks().openSong(original));
    expect(app.studio()).toMatchObject({ undo: null, canRedo: false });
    app.tracks().deleteTake('a');
    await app.settle();
    expect(app.tracks().song.takes).toEqual([]);
    expect(await device.has('a')).toBe(false);
  });
});

describe('a sound recorded for a pad on a full device', () => {
  /** Recorded with no room left, onto pad 5. */
  async function refused() {
    const { device, app, original } = await withSong();
    await finished(app.tracks().newSong());
    const { appendTake } = device;
    device.appendTake = async () => {
      throw new (await import('@/library/song-store-types')).StoreFullError();
    };
    await app.pads().recordPad(5);
    app.hear(tone());
    await finished(app.pads().stopRecordingPad());
    await app.settle();
    const takeId = app.studio().project.pads![5]!.takeId;
    return { device, app, original, takeId, makeRoom: () => (device.appendTake = appendTake) };
  }

  it('is not let go of while the app is open, and the song is not left without a word', async () => {
    const { device, app, takeId } = await refused();
    expect(app.buffers.has(takeId)).toBe(true);
    expect(await device.has(takeId)).toBe(false);
    app.pads().clearPad(5);
    for (const id of [takeId, 'x']) {
      app.tracks().auditionTake(id);
      await app.settle();
    }
    expect(app.buffers.has(takeId)).toBe(true);
    app.hush();
    const { id } = app.tracks().song;
    await finished(app.tracks().newSong());
    expect(app.tracks().song.id).toBe(id);
    expect(app.notice()).toMatch(/not all saved/);
  });

  it('is kept as soon as a song is deleted that makes room for it', async () => {
    const { device, app, original, takeId, makeRoom } = await refused();
    app.hush();
    makeRoom();
    await finished(app.tracks().deleteSong(original));
    await app.settle();
    expect(app.notice()).toMatch(/room again.*is saved/);
    expect(await device.has(takeId)).toBe(true);
    const again = await visit(device);
    expect(again.studio().project.pads![5]!.takeId).toBe(takeId);
    expect(again.buffers.has(takeId)).toBe(true);
    // It is the song's now, and not something left over from a recording that was cut short.
    expect(again.tracks().unfinished).toEqual([]);
  });
});

describe('an app that was closed before a song was saved', () => {
  beforeEach(() => {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('window', new EventTarget());
  });

  it('has the recordings of the song that was written down', async () => {
    const { device, app } = await withSong();
    device.saveSong = () => new Promise(() => undefined);
    void app.record('b').catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(app.tracks().song.takes).toHaveLength(2);
    window.dispatchEvent(new Event('pagehide'));
    Reflect.deleteProperty(device, 'saveSong');
    const spared: string[][] = [];
    const tidy = async (takeIds: ReadonlySet<string>) => {
      spared.push([...takeIds]);
      device.log.push('tidy');
    };
    Object.assign(device, { tidy });
    device.log.length = 0;
    const finish = vi.spyOn(device, 'finishTake');
    const again = await visit(device);
    // They are the song's now: deleted with it, and not offered again as something cut short.
    expect(finish.mock.calls.map(([id]) => id)).toEqual(expect.arrayContaining(['a', 'b']));
    // What no song lists is cleared away first, which may make the room it takes, and they are not.
    expect(spared).toEqual([['a', 'b']]);
    expect(device.log.slice(0, 2)).toEqual(['tidy', 'save One']);
    expect(again.tracks().song.takes.map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('has them still when it could not be put in the library', async () => {
    const device = new Device();
    const app = await visit(device);
    await app.record('a');
    localStorage.setItem('spindle.studio.unsaved', JSON.stringify(app.tracks().song));
    const tidy = vi.fn(async () => {});
    device.tidy = tidy;
    device.isBroken = true;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await visit(device);
    await visit(device);
    expect(tidy).toHaveBeenCalledTimes(2);
    expect(tidy).toHaveBeenLastCalledWith(new Set(['a']));
  });

  it('is tidied, and forgets what was written down, when that is damaged', async () => {
    const device = new Device();
    localStorage.setItem('spindle.studio.unsaved', '{"id": "cut sh');
    const tidy = vi.spyOn(device, 'tidy');
    await visit(device);
    expect(tidy).toHaveBeenCalledWith(new Set());
    expect(localStorage.getItem('spindle.studio.unsaved')).toBeNull();
  });

  it('has what was written down of a song that was left, though another was saved since', async () => {
    const { device, app, original } = await withSong();
    const save = device.saveSong.bind(device);
    device.saveSong = (song) =>
      song.id === original ? Promise.reject(new Error('disk')) : save(song);
    app.tracks().addTrack();
    const { length } = app.tracks().song.tracks;
    window.dispatchEvent(new Event('pagehide'));
    await app.settle();
    await finished(app.tracks().newSong());
    await finished(app.tracks().newSong());
    expect(app.tracks().song.name).toBe('New song');
    await app.settle();
    device.saveSong = save;
    const again = await visit(device);
    await finished(again.tracks().openSong(original));
    expect(again.tracks().song.tracks).toHaveLength(length);
  });
});
