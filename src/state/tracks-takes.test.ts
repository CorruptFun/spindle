import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MelodyNote } from '@/analysis/melody';
import type { AudioEngine } from '@/engine/AudioEngine';
import { LIMITER_DELAY_SEC } from '@/engine/mixer/mix-law';
import type { CaptureChunk, MicrophoneControl } from '@/engine/recorder/types';
import type { PlayOptions, SongCycle, SongScore } from '@/engine/tracks/types';
import { MemoryStore } from '@/library/memory-store';
import type { TakePlace, UnfinishedTake } from '@/library/song-store-types';
import { defaultProject, serializeProject } from '@/studio';
import { layersOf, MAX_LAYERS, type AudioClip, type SongDoc, type Take } from '@/studio/tracks';

const RATE = 1000;
const ROUND_TRIP = 0.1;
/** Seconds between the player letting a sound go and it coming back in. */
const WAY_ROUND = LIMITER_DELAY_SEC + ROUND_TRIP;

/** What the listening finds, and a way to hold it up until the test says so. */
const voice = vi.hoisted(() => ({
  heard: [] as unknown[],
  listenedTo: [] as { samples: Float32Array; sampleRate: number }[],
  wait: null as Promise<void> | null,
  fails: false,
}));
vi.mock('@/analysis/voice-work', () => ({
  listenForPitch: async (samples: Float32Array, sampleRate: number) => {
    voice.listenedTo.push({ samples, sampleRate });
    await voice.wait;
    if (voice.fails) throw new Error('no memory');
    return {};
  },
  makeInBackground: () => new Promise(() => {}),
}));
vi.mock('@/analysis/melody', () => ({ melodyNotes: () => voice.heard as MelodyNote[] }));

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

/** The app with a player that goes round, and a microphone that hears the audio clock. */
async function start(store: MemoryStore = new MemoryStore()) {
  vi.resetModules();
  const { useTracks, attachTracks, loadSongs } = await import('./tracks');
  const { useStudio } = await import('./studio');
  const { useBooth } = await import('./booth');

  const context = Object.assign(new EventTarget(), {
    currentTime: 100,
    sampleRate: RATE,
    state: 'running',
  });
  let onChunk: ((chunk: CaptureChunk) => void) | null = null;
  const song = {
    score: null as SongScore | null,
    cycle: null as SongCycle | null,
    round: null as SongCycle | null,
    played: null as PlayOptions | null,
    playing: false,
    startedAt: 0,
    onEnded: null,
    setScore: (score: SongScore) => void (song.score = score),
    setStrips() {},
    setBuffer() {},
    setKit() {},
    clear() {},
    setSpace() {},
    setMaster() {},
    setCycle: (cycle: SongCycle | null) => void (song.cycle = cycle),
    setClick() {},
    noteOn() {},
    noteOff() {},
    play: (options: PlayOptions) => {
      song.playing = true;
      song.played = options;
      song.round = options.round ? song.cycle : null;
      song.startedAt = context.currentTime + (options.countInBeats ?? 0) * song.score!.secPerBeat;
      return song.startedAt;
    },
    stop: () => void (song.playing = false),
    positionSec: () => {
      const { round, played, startedAt } = song;
      const at = played!.fromSec + context.currentTime - startedAt;
      if (!round || at < round.endSec) return at;
      const length = round.endSec - round.startSec;
      return round.startSec + ((at - round.startSec) % length);
    },
    stripLevel: () => 0,
    stripSqueeze: () => 0,
  };
  const microphone = {
    isOpen: false,
    deviceId: 'mic',
    onLost: null,
    onOutputsChange: null,
    open: async () => void (microphone.isOpen = true),
    close: () => void (microphone.isOpen = false),
    startCapture: (handler: (chunk: CaptureChunk) => void) => void (onChunk = handler),
    stopCapture: async () => void (onChunk = null),
    level: () => 0,
    setMonitor() {},
    devices: async () => [],
    reportedRoundTripSec: () => ROUND_TRIP,
    measureRoundTripSec: async () => 0.05,
    dispose() {},
  };
  const engine = {
    context,
    mixer: { setPadsLevel() {}, songInput: {} },
    pads: { setSound() {}, trigger() {} },
    sequencer: {
      bpm: 120,
      swing: 0,
      setTempo() {},
      setSwing() {},
      setPattern() {},
      setClick() {},
      start() {},
      stop() {},
    },
    song,
    resume: async () => {},
  };
  useStudio.getState().attach(engine as unknown as AudioEngine);
  attachTracks(engine as unknown as AudioEngine, microphone as unknown as MicrophoneControl);
  await loadSongs(store);

  const tracks = () => useTracks.getState();
  const settle = () => vi.advanceTimersByTimeAsync(1000);
  /** Let time pass, with a microphone in which every sample is the audio clock's time. */
  const pass = async (seconds: number) => {
    let left = Math.round(seconds * RATE);
    while (left > 0) {
      const frames = Math.min(left, 400);
      const startFrame = Math.round(context.currentTime * RATE);
      const samples = Float32Array.from({ length: frames }, (_, i) => (startFrame + i) / RATE);
      context.currentTime = (startFrame + frames) / RATE;
      onChunk?.({ startFrame, samples });
      left -= frames;
      await vi.advanceTimersByTimeAsync((frames / RATE) * 1000);
    }
  };
  /** Press Record and wait until the count-in (two seconds at 120) is over. */
  const begin = async () => {
    tracks().toggleRecord();
    await vi.advanceTimersByTimeAsync(0);
    await pass(2);
  };
  const stop = async () => {
    tracks().toggleRecord();
    await settle();
  };
  const clips = () => tracks().song.tracks.flatMap((t) => (t.kind === 'audio' ? t.clips : []));
  /** When what each take of a clip has at the clip's start came in, in seconds after the song began. */
  const rounds = async (clip: AudioClip) => {
    const found = await Promise.all(
      layersOf(clip).map(async ({ takeId, shiftSec }) => {
        const audio = await store.loadTake(takeId);
        const at = Math.round((clip.offsetSec + shiftSec) * RATE);
        return (audio?.channels[0]?.[at] ?? NaN) - song.startedAt - WAY_ROUND;
      }),
    );
    return found.map((sec) => Number(sec.toFixed(2)));
  };
  return {
    tracks,
    clips,
    rounds,
    store,
    song,
    microphone,
    context,
    settle,
    pass,
    begin,
    stop,
    notice: () => useBooth.getState().notice,
    /** Bars two and three: beats four to twelve, four seconds. */
    goRound: (on = true) => tracks().setCycle({ on, start: 4, end: 12 }),
  };
}
type App = Awaited<ReturnType<typeof start>>;

const heardFrom = (app: App, trackId: string) =>
  app.song.score!.events.filter(({ stripId }) => stripId === trackId);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  vi.stubGlobal('localStorage', fakeStorage());
  localStorage.setItem('spindle.studio.v1', serializeProject({ ...defaultProject(), bpm: 120 }));
  Object.assign(voice, { heard: [], listenedTo: [], wait: null, fails: false });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('recording round and round', () => {
  it('starts with the marked bars wherever the cursor is, after a count-in', async () => {
    const app = await start();
    app.goRound();
    app.tracks().setCursor(20);
    await app.begin();
    expect(app.song.played).toEqual({
      fromSec: 2,
      countInBeats: 4,
      recording: true,
      round: true,
    });
    expect(app.tracks()).toMatchObject({
      recording: 'on',
      recordingStart: 4,
      cursor: 4,
      recordingRound: { start: 4, end: 12, before: 0 },
    });
    expect(app.tracks().readRound()).toBe(1);
    await app.pass(4.5);
    expect(app.tracks().readRound()).toBe(2);
    await app.pass(4);
    expect(app.tracks().readRound()).toBe(3);
    await app.stop();
    expect(app.tracks()).toMatchObject({ recording: 'off', recordingRound: null });
  });

  it('goes straight on from the cursor when it is off', async () => {
    const app = await start();
    app.goRound(false);
    app.tracks().setCursor(2);
    await app.begin();
    expect(app.song.played).toMatchObject({ fromSec: 1, round: false });
    expect(app.tracks().recordingRound).toBeNull();
    await app.pass(6);
    await app.stop();
    expect(app.clips()).toHaveLength(1);
    expect(app.clips()[0]).not.toHaveProperty('layers');
    expect(app.clips()[0]!.start).toBe(2);
  });

  it('makes one clip with a take for each time round, each beginning exactly at the turn', async () => {
    const app = await start();
    app.goRound();
    await app.begin();
    await app.pass(4 * 4 + 0.2);
    await app.stop();
    const [clip] = app.clips();
    expect(app.clips()).toHaveLength(1);
    expect(clip).toMatchObject({ start: 4, lengthSec: 4 });
    expect(await app.rounds(clip!)).toEqual([0, 4, 8, 12]);
    // The last whole one is heard.
    expect(clip!.offsetSec).toBeCloseTo(2 + WAY_ROUND + 12, 3);
    expect(app.tracks().selectedClipId).toBe(clip!.id);
    expect(app.tracks().song.takes).toHaveLength(1);

    app.tracks().undo();
    expect(app.clips()).toHaveLength(0);
    expect(app.tracks().song.takes).toHaveLength(1);
  });

  it('keeps to the bars it began with', async () => {
    const app = await start();
    app.goRound();
    await app.begin();
    app.tracks().setCycle({ on: true, start: 0, end: 4 });
    app.goRound(false);
    expect(app.tracks().song.cycle).toEqual({ on: true, start: 4, end: 12 });
    await app.pass(9);
    await app.stop();
    expect(await app.rounds(app.clips()[0]!)).toEqual([0, 4, 8]);
    app.goRound(false);
    expect(app.tracks().song.cycle.on).toBe(false);
  });

  it('stops by itself when the part is full, and keeps every take', async () => {
    const app = await start();
    app.tracks().setCycle({ on: true, start: 0, end: 2 });
    await app.begin();
    await app.pass(MAX_LAYERS + 3);
    await app.settle();
    expect(app.tracks().recording).toBe('off');
    expect(app.notice()).toMatch(/16 takes, the most one part can hold/);
    const rounds = await app.rounds(app.clips()[0]!);
    expect(rounds).toEqual(Array.from({ length: MAX_LAYERS }, (_, n) => n));

    // And does not begin again before there is room.
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.tracks().recording).toBe('off');
    expect(app.notice()).toMatch(/^There are 16 takes here already/);
    expect(app.clips()).toHaveLength(1);
  });

  it('counts the takes that are there already', async () => {
    const app = await start();
    app.goRound();
    await app.begin();
    await app.pass(8.1);
    await app.stop();
    await app.begin();
    expect(app.tracks().recordingRound).toMatchObject({ before: 2 });
    await app.pass(4.1);
    await app.stop();
    const [clip] = app.clips();
    expect(app.clips()).toHaveLength(1);
    const takes = app.tracks().song.takes.map(({ id }) => id);
    expect(layersOf(clip!).map(({ takeId }) => takes.indexOf(takeId))).toEqual([0, 0, 1]);
    expect(clip!.takeId).toBe(takes[1]);
  });

  it('leaves nothing behind when it is stopped in the count-in', async () => {
    const app = await start();
    app.goRound();
    app.tracks().toggleRecord();
    await vi.advanceTimersByTimeAsync(0);
    await app.pass(1);
    await app.stop();
    expect(app.clips()).toHaveLength(0);
    expect(app.tracks()).toMatchObject({ recording: 'off', recordingRound: null });
    expect(await app.store.unfinishedTakes()).toHaveLength(0);
  });
});

/** A store that is there at the next visit, with what was being recorded when the app was cut off. */
function lastingStore() {
  const store = new MemoryStore();
  const begun = new Map<string, UnfinishedTake>();
  const beginTake = store.beginTake.bind(store);
  return Object.assign(store, {
    lasting: true,
    async beginTake(take: Take, place: TakePlace) {
      begun.set(take.id, { take, place });
      await beginTake(take, place);
    },
    async unfinishedTakes() {
      const songs = await Promise.all((await store.songs()).map(({ id }) => store.loadSong(id)));
      const listed = new Set(songs.flatMap((song) => (song as SongDoc).takes.map(({ id }) => id)));
      return [...begun.values()].filter(({ take }) => !listed.has(take.id));
    },
  });
}

describe('when the app is cut off going round', () => {
  /** Reload in the third round, and bring back what there was. */
  async function cutOff(prepare?: (app: App) => Promise<void>) {
    const store = lastingStore();
    const app = await start(store);
    await prepare?.(app);
    app.goRound();
    await app.settle();
    await app.begin();
    await app.pass(4 * 2 + 1.5);
    const next = await start(store);
    expect(next.tracks().unfinished).toHaveLength(1);
    return { app, next };
  }

  it('comes back as the same clip with the same takes', async () => {
    const { app, next } = await cutOff();
    expect(next.clips()).toHaveLength(0);
    await next.tracks().keepUnfinished();
    await next.settle();
    await app.stop();
    const [clip] = next.clips();
    const [same] = app.clips();
    expect(next.clips()).toHaveLength(1);
    expect(clip).toMatchObject({ start: 4, lengthSec: 4, takeId: same!.takeId });
    const places = (each: AudioClip) =>
      layersOf(each).map(({ shiftSec }) => Number((each.offsetSec + shiftSec).toFixed(3)));
    expect(places(clip!)).toEqual(places(same!));
    expect(places(clip!)).toHaveLength(3);
    expect(next.tracks().unfinished).toHaveLength(0);
  });

  it('comes back over the older takes, not on a track of its own', async () => {
    const { next } = await cutOff(async (app) => {
      app.goRound(false);
      app.tracks().setCursor(4);
      await app.begin();
      await app.pass(4);
      await app.stop();
    });
    await next.tracks().keepUnfinished();
    await next.settle();
    expect(next.tracks().song.tracks).toHaveLength(2);
    expect(next.clips()).toHaveLength(1);
    expect(layersOf(next.clips()[0]!)).toHaveLength(4);
  });

  it('comes back as one long clip from before there were rounds', async () => {
    const store = lastingStore();
    const app = await start(store);
    app.tracks().addTrack();
    await app.settle();
    const { song } = app.tracks();
    const take: Take = {
      id: 'old',
      name: 'Old',
      kind: 'recording',
      sampleRate: RATE,
      frames: 0,
      channels: 1,
      createdAt: Date.now(),
    };
    const place = { songId: song.id, trackId: song.tracks[1]!.id, startBeat: 4, offsetSec: 1 };
    await store.beginTake(take, place);
    await store.appendTake('old', [new Float32Array(9 * RATE)]);
    const next = await start(store);
    await next.tracks().keepUnfinished();
    await next.settle();
    expect(next.clips()).toMatchObject([{ start: 4, offsetSec: 1, lengthSec: 8, takeId: 'old' }]);
    expect(next.clips()[0]).not.toHaveProperty('layers');
  });
});

describe('recording over what is there', () => {
  async function sungTwice() {
    const app = await start();
    await app.begin();
    await app.pass(4);
    await app.stop();
    const trackId = app.tracks().selectedTrackId!;
    app.tracks().setCursor(0);
    return { app, trackId };
  }

  it('does not play the clips of that track, and plays the others', async () => {
    const { app, trackId } = await sungTwice();
    const first = app.clips()[0]!;
    app.tracks().addTrack();
    const other = app.tracks().song.tracks.at(-1)!.id;
    app.tracks().selectTrack(trackId);
    app.tracks().selectClip(first.id);
    app.tracks().duplicateSelected();
    const copy = app.tracks().selectedClipId!;
    app.tracks().editClip(copy, { type: 'move', start: 0, trackId: other });
    app.tracks().selectTrack(trackId);
    app.tracks().setCursor(0);
    expect(heardFrom(app, trackId)).toHaveLength(1);
    expect(heardFrom(app, other)).toHaveLength(1);

    app.tracks().toggleRecord();
    await vi.advanceTimersByTimeAsync(0);
    expect(heardFrom(app, trackId)).toHaveLength(0);
    expect(heardFrom(app, other)).toHaveLength(1);
    await app.pass(3);
    // Nor when something else hands the player the song again.
    app.tracks().setVolume(other, 0.4);
    expect(heardFrom(app, trackId)).toHaveLength(0);
    await app.stop();
    expect(heardFrom(app, trackId).length).toBeGreaterThan(0);
  });

  it('is heard again after a recording that came to nothing', async () => {
    const { app, trackId } = await sungTwice();
    app.tracks().toggleRecord();
    await vi.advanceTimersByTimeAsync(0);
    await app.pass(1);
    expect(heardFrom(app, trackId)).toHaveLength(0);
    await app.stop();
    expect(heardFrom(app, trackId)).toHaveLength(1);
  });

  it('keeps the old one as a take that can be gone back to', async () => {
    const { app } = await sungTwice();
    const old = app.clips()[0]!;
    await app.begin();
    await app.pass(4);
    await app.stop();
    const [clip] = app.clips();
    expect(app.clips()).toHaveLength(1);
    expect(clip!.takeId).not.toBe(old.takeId);
    app.tracks().openTakes(clip!.id);
    const layer = layersOf(clip!).find(({ takeId }) => takeId === old.takeId)!;
    app.tracks().chooseLayer(layer.id, -Infinity, Infinity);
    expect(app.clips()).toHaveLength(1);
    expect(app.clips()[0]).toMatchObject({ takeId: old.takeId });
    expect(app.clips()[0]!.offsetSec).toBeCloseTo(old.offsetSec);
    app.tracks().undo();
    expect(app.clips()[0]!.takeId).toBe(clip!.takeId);
  });
});

describe('choosing between takes', () => {
  async function threeRounds() {
    const app = await start();
    app.goRound();
    await app.begin();
    await app.pass(12.3);
    await app.stop();
    const clip = app.clips()[0]!;
    const layers = layersOf(clip);
    return { app, clip, layers };
  }

  it('opens only for a clip that has some, in the place of the notes', async () => {
    const { app, clip } = await threeRounds();
    app.tracks().selectClip(null);
    app.tracks().openTakes();
    expect(app.tracks().takesClipId).toBeNull();
    app.tracks().openTakes(clip.id);
    expect(app.tracks()).toMatchObject({ takesClipId: clip.id, selectedClipId: clip.id });

    app.tracks().addTrack('piano');
    const noteTrack = app.tracks().song.tracks.at(-1)!;
    app.tracks().newNoteClip(noteTrack.id, 0);
    const notes = app.tracks().song.tracks.at(-1)!.clips[0]!;
    app.tracks().openNotes(notes.id);
    expect(app.tracks()).toMatchObject({ takesClipId: null, openClipId: notes.id });
    app.tracks().openTakes(clip.id);
    expect(app.tracks()).toMatchObject({ takesClipId: clip.id, openClipId: null });

    app.tracks().closeTakes();
    app.tracks().deleteSelected();
    app.tracks().openTakes(clip.id);
    expect(app.tracks().takesClipId).toBeNull();
  });

  it('is one step to undo for each choice, and stays open', async () => {
    const { app, clip, layers } = await threeRounds();
    app.tracks().openTakes(clip.id);
    app.tracks().chooseLayer(layers[0]!.id, 4, 6);
    expect(app.clips()).toHaveLength(2);
    app.tracks().chooseLayer(layers[1]!.id, 6, 8);
    expect(app.clips()).toHaveLength(3);
    expect(app.tracks().takesClipId).not.toBeNull();
    app.tracks().undo();
    expect(app.clips()).toHaveLength(2);
    app.tracks().undo();
    expect(app.clips()).toEqual([clip]);
    expect(app.tracks().takesClipId).toBe(clip.id);
    app.tracks().undo();
    expect(app.clips()).toHaveLength(0);
    expect(app.tracks().takesClipId).toBeNull();
  });

  it('removes one that is not heard, and says why not otherwise', async () => {
    const { app, clip, layers } = await threeRounds();
    app.tracks().openTakes(clip.id);
    app.tracks().removeLayer(layers[0]!.id);
    expect(layersOf(app.clips()[0]!)).toHaveLength(2);
    app.tracks().removeLayer(layers[2]!.id);
    expect(layersOf(app.clips()[0]!)).toHaveLength(2);
    expect(app.notice()).toMatch(/being heard/);
  });

  it('keeps only what is chosen, and closes', async () => {
    const { app, clip, layers } = await threeRounds();
    app.tracks().openTakes(clip.id);
    app.tracks().chooseLayer(layers[0]!.id, 4, 6);
    app.tracks().keepChosen();
    expect(app.tracks().takesClipId).toBeNull();
    expect(app.clips().map((each) => each.layers)).toEqual([undefined, undefined]);
    app.tracks().undo();
    expect(app.clips()[0]!.layers).toHaveLength(3);
  });

  it('keeps the recording of a take that is not heard from being deleted', async () => {
    const { app, clip } = await threeRounds();
    app.tracks().setCursor(4);
    app.goRound(false);
    await app.begin();
    await app.pass(4.1);
    await app.stop();
    const [first] = app.tracks().song.takes;
    expect(app.clips()[0]!.takeId).not.toBe(first!.id);
    expect(clip.takeId).toBe(first!.id);
    app.tracks().deleteTake(first!.id);
    expect(app.tracks().song.takes).toHaveLength(2);
    expect(app.notice()).toMatch(/keeps it among its takes/);
  });

  it('lets go when another song is opened or the timeline is left', async () => {
    const { app, clip } = await threeRounds();
    app.tracks().openTakes(clip.id);
    app.tracks().leave();
    expect(app.tracks().takesClipId).toBeNull();
    app.tracks().openTakes(clip.id);
    await app.tracks().newSong();
    expect(app.tracks().takesClipId).toBeNull();
  });
});

describe('playing notes round and round', () => {
  async function instrument() {
    const app = await start();
    app.tracks().addTrack('piano');
    const trackId = app.tracks().song.tracks.at(-1)!.id;
    app.goRound();
    await app.begin();
    const played = () => app.song.score!.notes.map(({ midi, atSec }) => [midi, atSec]);
    const laid = () => {
      const track = app.tracks().song.tracks.at(-1)!;
      return track.kind === 'notes'
        ? track.clips.flatMap((clip) =>
            clip.notes.map(({ midi, start: at, length }) => [
              midi,
              Number((clip.start + at - clip.offset).toFixed(2)),
              Number(length.toFixed(2)),
            ]),
          )
        : [];
    };
    const press = async (midi: number, seconds: number) => {
      app.tracks().playNote(midi);
      await app.pass(seconds);
      app.tracks().releaseNote(midi);
    };
    return { app, trackId, played, laid, press };
  }

  it('hears each round in the next ones, and lays everything down as one step', async () => {
    const { app, played, laid, press } = await instrument();
    expect(app.song.played).toMatchObject({ fromSec: 2, round: true });
    await app.pass(1);
    await press(60, 0.5);
    expect(played()).toEqual([[60, expect.closeTo(3)]]);
    expect(laid()).toEqual([]);
    await app.pass(3.5);
    await press(64, 0.5);
    expect(played()).toEqual([
      [60, expect.closeTo(3)],
      [64, expect.closeTo(3)],
    ]);
    await app.stop();
    expect(laid()).toEqual([
      [60, 6, 1],
      [64, 6, 1],
    ]);
    app.tracks().undo();
    expect(laid()).toEqual([]);
    expect(app.tracks().song.tracks.at(-1)!.clips).toHaveLength(0);
  });

  it('ends a note that is held over the turn at the turn', async () => {
    const { app, laid, press } = await instrument();
    await app.pass(3);
    await press(60, 2.5);
    // Held for longer than a whole round it is no longer than what was left of it.
    await app.pass(1);
    await press(62, 9);
    await app.stop();
    expect(laid()).toEqual([
      [62, 9, 3],
      [60, 10, 2],
    ]);
  });

  it('takes a note struck just before the turn as the first of the next round', async () => {
    const { app, laid, press } = await instrument();
    await app.pass(3.96);
    await press(60, 0.54);
    await app.stop();
    expect(laid()).toEqual([[60, 4, 1]]);
  });

  it('keeps what is still held when it is stopped', async () => {
    const { app, laid } = await instrument();
    await app.pass(5);
    app.tracks().playNote(60);
    await app.pass(0.5);
    await app.stop();
    expect(laid()).toEqual([[60, 6, 1]]);
    expect(app.tracks().recordingRound).toBeNull();
  });
});

describe('a tune into notes', () => {
  const TUNE: MelodyNote[] = [
    { midi: 60, startSec: 0, lengthSec: 0.5, velocity: 0.8 },
    { midi: 61, startSec: 1, lengthSec: 0.5, velocity: 0.8 },
  ];

  async function hummed() {
    const app = await start();
    app.tracks().setCursor(4);
    await app.begin();
    await app.pass(4);
    await app.stop();
    voice.heard = TUNE;
    const clip = app.clips()[0]!;
    const notes = () =>
      app
        .tracks()
        .song.tracks.flatMap((track) =>
          track.kind === 'notes'
            ? track.clips.flatMap((each) =>
                each.notes.map((note) => [note.midi, each.start + note.start - each.offset]),
              )
            : [],
        );
    return { app, clip, notes };
  }

  /** Listening that lasts until the test lets it go on. */
  function hold() {
    let go = () => {};
    voice.wait = new Promise((resolve) => (go = resolve));
    return () => go();
  }

  it('is written out where it was hummed, and opened', async () => {
    const { app, clip, notes } = await hummed();
    const go = hold();
    const done = app.tracks().clipToNotes();
    await app.settle();
    expect(app.tracks().listening).toBe(true);
    // Only what the clip plays is listened to.
    expect(voice.listenedTo[0]!.samples.length / RATE).toBeCloseTo(clip.lengthSec, 2);
    go();
    await done;
    expect(notes()).toEqual([
      [60, 4],
      [61, 6],
    ]);
    const track = app.tracks().song.tracks.at(-1)!;
    expect(track).toMatchObject({ name: 'Audio 1 notes', voice: 'lead' });
    expect(app.tracks()).toMatchObject({ listening: false, openClipId: track.clips[0]!.id });
    app.tracks().undo();
    expect(app.tracks().song.tracks).toHaveLength(2);
  });

  it('keeps to the scale of the song only when asked', async () => {
    const { app, clip, notes } = await hummed();
    app.tracks().setScale({ root: 0, mode: 'major' });
    await app.tracks().clipToNotes(clip.id);
    expect(notes().map(([midi]) => midi)).toEqual([60, 61]);
    app.tracks().undo();
    await app.tracks().clipToNotes(clip.id, true);
    expect(notes().map(([midi]) => midi)).toEqual([60, 60]);
  });

  it('says how to do better when there is none', async () => {
    const { app } = await hummed();
    voice.heard = [];
    await app.tracks().clipToNotes();
    expect(app.notice()).toMatch(/one note at a time/);
    expect(app.tracks().song.tracks).toHaveLength(2);
    expect(app.tracks().listening).toBe(false);
  });

  it('says so when there is no room for a track, before listening', async () => {
    const { app, clip } = await hummed();
    for (;;) {
      const { length } = app.tracks().song.tracks;
      app.tracks().addTrack('bass');
      if (app.tracks().song.tracks.length === length) break;
    }
    const { song } = app.tracks();
    await app.tracks().clipToNotes(clip.id);
    expect(voice.listenedTo).toHaveLength(0);
    expect(app.notice()).toMatch(/need a track of their own/);
    expect(app.tracks().song).toBe(song);
  });

  it('says so when listening goes wrong, and can be asked again', async () => {
    const { app, notes } = await hummed();
    voice.fails = true;
    await app.tracks().clipToNotes();
    expect(app.notice()).toMatch(/went wrong listening/);
    expect(app.tracks().listening).toBe(false);
    voice.fails = false;
    await app.tracks().clipToNotes();
    expect(notes()).toHaveLength(2);
  });

  it('follows the clip when that is moved meanwhile', async () => {
    const { app, clip, notes } = await hummed();
    const go = hold();
    const done = app.tracks().clipToNotes();
    await app.settle();
    app.tracks().editClip(clip.id, {
      type: 'move',
      start: 16,
      trackId: app.tracks().selectedTrackId!,
    });
    go();
    await done;
    expect(notes().map(([, at]) => at)).toEqual([16, 18]);
  });

  it('adds nothing when the recording has gone meanwhile', async () => {
    const { app } = await hummed();
    const go = hold();
    const done = app.tracks().clipToNotes();
    await app.settle();
    app.tracks().undo();
    go();
    await done;
    expect(app.tracks().song.tracks.every(({ kind }) => kind !== 'notes')).toBe(true);
    expect(app.notice()).toMatch(/recording has gone/);
    expect(app.tracks().listening).toBe(false);
  });

  it('adds nothing to another song', async () => {
    const { app } = await hummed();
    const go = hold();
    const done = app.tracks().clipToNotes();
    await app.settle();
    await app.tracks().newSong();
    expect(app.tracks().listening).toBe(false);
    go();
    await done;
    expect(app.tracks().song.tracks).toHaveLength(1);
    expect(app.notice()).toMatch(/another song was opened/);
  });

  it('says where the notes are when the timeline has been left', async () => {
    const { app, notes } = await hummed();
    app.tracks().setView('tracks');
    const go = hold();
    const done = app.tracks().clipToNotes();
    await app.settle();
    app.tracks().setView('beat');
    app.tracks().setView('tracks');
    go();
    await done;
    expect(notes()).toHaveLength(2);
    expect(app.tracks().openClipId).toBeNull();
    expect(app.notice()).toMatch(/new track, “Audio 1 notes”/);
  });

  it('waits for a recording that was begun meanwhile', async () => {
    const { app, notes } = await hummed();
    const go = hold();
    const done = app.tracks().clipToNotes();
    await app.settle();
    app.tracks().setCursor(16);
    await app.begin();
    go();
    await app.pass(1);
    expect(notes()).toHaveLength(0);
    await app.stop();
    await done;
    expect(notes()).toHaveLength(2);
    expect(app.clips()).toHaveLength(2);
  });
});
