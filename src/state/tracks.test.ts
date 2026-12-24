import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import { madeSong } from '@/engine/master/test-signals';
import { NO_MASTER, type Master } from '@/engine/master/types';
import { LIMITER_DELAY_SEC } from '@/engine/mixer/mix-law';
import type { CaptureChunk, MicrophoneControl } from '@/engine/recorder/types';
import type { SongRender } from '@/engine/tracks/render';
import type { SongScore } from '@/engine/tracks/types';
import { MemoryStore } from '@/library/memory-store';
import { defaultProject, serializeProject } from '@/studio';
import {
  addAudioTrack,
  addBacking,
  newSong,
  placeClip,
  type AudioClip,
  type AudioTrack,
  type SongDoc,
  type Take,
} from '@/studio/tracks';
import { unpackProject } from '@/studio/tracks/project-file';

const RATE = 1000;
const ROUND_TRIP = 0.1;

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

/** Modules are loaded afresh for each app, so an error must be made by the class that app knows. */
const refusal = async () =>
  new (await import('@/engine/recorder/types')).MicrophoneError('refused');
const full = async () => new (await import('@/library/song-store-types')).StoreFullError();
const notThere = async () =>
  new (await import('@/engine/recorder/types')).MicrophoneError('missing');

/** A store that is still there at the next visit, as far as the app can tell. */
const lastingStore = () => Object.assign(new MemoryStore(), { lasting: true });

/** A fresh app on the same device: new stores, whatever was in storage still there. */
async function start(store: MemoryStore = new MemoryStore()) {
  vi.resetModules();
  const { useTracks, attachTracks, loadSongs, restSongs } = await import('./tracks');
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
    playing: false,
    from: 0,
    onEnded: null,
    setScore: (score: SongScore) => void (song.score = score),
    setStrips() {},
    setBuffer() {},
    setKit() {},
    clear() {},
    setSpace() {},
    master: null as Master | null,
    setMaster: (master: Master) => void (song.master = master),
    setCycle() {},
    setClick() {},
    noteOn: vi.fn(),
    noteOff: vi.fn(),
    /** Sound begins at once; the song `countInBeats` later. */
    play: ({ fromSec, countInBeats = 0 }: { fromSec: number; countInBeats?: number }) => {
      song.playing = true;
      song.from = fromSec;
      song.startedAt = context.currentTime + countInBeats * song.score!.secPerBeat;
      return song.startedAt;
    },
    stop: () => void (song.playing = false),
    startedAt: 0,
    positionSec: () => song.from + context.currentTime - song.startedAt,
    stripLevel: () => 0,
    stripSqueeze: () => 0,
  };
  const microphone = {
    isOpen: false,
    deviceId: 'mic',
    problem: null as Error | null,
    onLost: null as (() => void) | null,
    onOutputsChange: null as (() => void) | null,
    /** Inputs that have been unplugged. */
    gone: [] as string[],
    open: async (deviceId = '') => {
      if (microphone.problem) throw microphone.problem;
      if (microphone.gone.includes(deviceId)) throw await notThere();
      microphone.isOpen = true;
    },
    close: () => void (microphone.isOpen = false),
    startCapture: (handler: (chunk: CaptureChunk) => void) => void (onChunk = handler),
    stopCapture: async () => void (onChunk = null),
    level: () => 0,
    setMonitor: vi.fn(),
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
      setTempo(bpm: number) {
        engine.sequencer.bpm = bpm;
      },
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

  /** Let `seconds` of sound arrive from the microphone. */
  const hear = (seconds: number) => {
    const frames = Math.round(seconds * RATE);
    const startFrame = Math.round(context.currentTime * RATE);
    context.currentTime += seconds;
    onChunk?.({ startFrame, samples: new Float32Array(frames).fill(0.5) });
  };
  const settle = () => vi.advanceTimersByTimeAsync(1000);
  /** Press Record, wait out the count-in (two seconds at 120), and sing for a while. */
  const record = async (seconds: number) => {
    tracks().toggleRecord();
    await settle();
    hear(2);
    await vi.advanceTimersByTimeAsync(2000);
    hear(seconds);
  };
  const tracks = () => useTracks.getState();
  const clips = () => tracks().song.tracks.flatMap((t) => (t.kind === 'audio' ? t.clips : []));
  const notice = () => useBooth.getState().notice;
  return {
    tracks,
    clips,
    notice,
    studio: () => useStudio.getState(),
    store,
    song,
    microphone,
    restSongs,
    hear,
    settle,
    record,
    context,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('AudioBuffer', FakeBuffer);
  vi.stubGlobal('localStorage', fakeStorage());
  localStorage.setItem(
    'spindle.studio.v1',
    serializeProject({ ...defaultProject(), bpm: 120, song: [1, 4] }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the first visit', () => {
  it('turns the beat and its chain into a song and leaves the old copy alone', async () => {
    const old = localStorage.getItem('spindle.studio.v1');
    const app = await start();
    await app.settle();
    expect(app.tracks().songs).toMatchObject([{ name: 'My song' }]);
    expect(app.tracks().song.tracks[0]!.clips).toMatchObject([{ slot: 1 }, { slot: 4 }]);
    expect(app.studio().project).toMatchObject({ bpm: 120, song: [] });
    expect(localStorage.getItem('spindle.studio.v1')).toBe(old);
  });

  it('keeps a newer edit of the beat that never reached the song', async () => {
    const app = await start();
    // A store that lasts is what makes the song be remembered as the open one.
    localStorage.setItem('spindle.studio.song', app.tracks().song.id);
    localStorage.setItem('spindle.studio.v2.song', app.tracks().song.id);
    await app.settle();
    localStorage.setItem('spindle.studio.v2', serializeProject({ ...defaultProject(), bpm: 77 }));
    const again = await start(app.store);
    expect(again.tracks().song.id).toBe(app.tracks().song.id);
    expect(again.studio().project.bpm).toBe(77);
  });

  it('does not give a song the beat of a visit when the songs could not be reached', async () => {
    const app = await start();
    const id = app.tracks().song.id;
    app.studio().setTempo(77);
    await app.settle();
    localStorage.setItem('spindle.studio.song', id);
    // The database would not open, so this visit has a store of its own.
    const without = await start();
    await without.tracks().newSong();
    await without.settle();
    expect(without.studio().project.bpm).not.toBe(77);
    const again = await start(app.store);
    expect(again.tracks().song.id).toBe(id);
    expect(again.studio().project.bpm).toBe(77);
  });

  it('does not overwrite a song it cannot read', async () => {
    const store = new MemoryStore();
    const app = await start(store);
    const future = { ...app.tracks().song, id: 'future', version: 99 } as unknown as SongDoc;
    await store.saveSong(future);
    localStorage.setItem('spindle.studio.song', 'future');
    const again = await start(store);
    await again.settle();
    expect(again.tracks().song.id).not.toBe('future');
    expect(await store.loadSong('future')).toEqual(future);
  });
});

describe('recording', () => {
  it('puts the take where it was sung, corrected for the way out and back', async () => {
    const app = await start();
    app.tracks().setCursor(8);
    await app.record(3);
    expect(app.tracks().recording).toBe('on');
    app.tracks().toggleRecord();
    await app.settle();

    const [clip] = app.clips();
    const correction = ROUND_TRIP + LIMITER_DELAY_SEC;
    expect(clip).toMatchObject({ start: 8, takeId: app.tracks().song.takes[0]!.id });
    expect(clip!.offsetSec).toBeCloseTo(2 + correction, 5);
    expect(clip!.lengthSec).toBeCloseTo(3 - correction, 5);
    expect(app.tracks().recording).toBe('off');
    expect((await app.store.loadTake(clip!.takeId))!.channels[0]).toHaveLength(5000);

    app.tracks().undo();
    expect(app.clips()).toHaveLength(0);
    expect(app.tracks().song.takes).toHaveLength(1);
  });

  it('goes to the chosen track, not to the one recorded on last', async () => {
    const app = await start();
    app.tracks().addTrack();
    app.tracks().addTrack('bass');
    const [, voice, bass] = app.tracks().song.tracks.map((track) => track.id);
    app.tracks().toggleRecord();
    await app.settle();
    app.tracks().toggleRecord();
    expect(app.tracks().armedTrackId).toBe(bass);

    app.tracks().selectTrack(voice!);
    // The lit key never points at another track, and choosing one does not switch the microphone on.
    expect(app.tracks()).toMatchObject({ armedTrackId: null, microphone: 'closed' });
    await app.record(3);
    expect(app.tracks()).toMatchObject({ recordingTrackId: voice, armedTrackId: voice });
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.clips()).toHaveLength(1);

    // A second voice: the key goes along to the new track, and the microphone stays on.
    app.tracks().addTrack();
    const second = app.tracks().song.tracks[3]!.id;
    expect(app.tracks()).toMatchObject({ armedTrackId: second, microphone: 'open' });
    await app.record(3);
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.tracks().song.tracks.map((track) => track.clips.length)).toEqual([2, 1, 0, 1]);

    app.tracks().selectTrack(bass!);
    expect(app.tracks()).toMatchObject({ armedTrackId: bass, microphone: 'closed' });
    expect(app.microphone.isOpen).toBe(false);
  });

  it('goes to the armed track when the drums are chosen', async () => {
    const app = await start();
    app.tracks().addTrack('bass');
    const [drums, bass] = app.tracks().song.tracks.map((track) => track.id);
    app.tracks().toggleArm(bass!);
    app.tracks().selectTrack(drums!);
    expect(app.tracks().armedTrackId).toBe(bass);
    app.tracks().toggleRecord();
    expect(app.tracks().recordingTrackId).toBe(bass);
  });

  it('stays where it began when another track is chosen in the middle of it', async () => {
    const app = await start();
    app.tracks().addTrack();
    app.tracks().addTrack('bass');
    const [, voice, bass] = app.tracks().song.tracks.map((track) => track.id);
    app.tracks().selectTrack(bass!);
    app.tracks().toggleRecord();
    app.tracks().selectTrack(voice!);
    expect(app.tracks()).toMatchObject({ recordingTrackId: bass, armedTrackId: bass });
    app.tracks().toggleRecord();
    // Over, with nothing played: the key is where the next one goes, or nowhere.
    expect(app.tracks()).toMatchObject({ selectedTrackId: voice, armedTrackId: null });
  });

  it('uses the browser’s own input when the chosen one is not plugged in, and says so', async () => {
    const app = await start();
    app.microphone.gone = ['usb'];
    app.tracks().chooseInput('usb');
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.tracks()).toMatchObject({ recording: 'count-in', inputId: '', microphone: 'open' });
    expect(app.notice()).toMatch(/not connected/);
  });

  it('says that the take is kept when a call interrupts it', async () => {
    const app = await start();
    await app.record(2);
    app.context.state = 'interrupted';
    app.context.dispatchEvent(new Event('statechange'));
    // The microphone goes a moment later, when the take is already being finished.
    await vi.advanceTimersByTimeAsync(0);
    app.microphone.onLost!();
    await app.settle();
    expect(app.clips()).toHaveLength(1);
    expect(app.notice()).toMatch(/disconnected.*kept/);
  });

  it('switches Hear yourself off when the headphones are pulled out', async () => {
    const app = await start();
    app.microphone.onOutputsChange!();
    expect(app.notice()).toBeNull();
    app.tracks().setMonitor(true);
    app.microphone.onOutputsChange!();
    expect(app.tracks().monitor).toBe(false);
    expect(app.microphone.setMonitor).toHaveBeenLastCalledWith(0);
    expect(app.notice()).toMatch(/Hear yourself” is off/);
  });

  it('uses a measured timing instead of the browser’s figure', async () => {
    const app = await start();
    app.tracks().addTrack();
    app.tracks().toggleArm(app.tracks().song.tracks[1]!.id);
    await app.settle();
    await app.tracks().checkTiming();
    expect(app.tracks().timingMs).toBe(50);
    await app.record(1);
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.clips()[0]!.offsetSec).toBeCloseTo(2 + 0.05 + LIMITER_DELAY_SEC, 5);
  });

  it('leaves nothing behind when stopped in the count-in', async () => {
    const app = await start();
    app.tracks().toggleRecord();
    await app.settle();
    app.hear(0.5);
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.clips()).toHaveLength(0);
    expect(app.tracks().song.takes).toHaveLength(0);
    expect(app.tracks().recording).toBe('off');
  });

  it('says why, and goes back to normal, when the microphone is refused', async () => {
    const app = await start();
    app.microphone.problem = await refusal();
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.notice()).toMatch(/not allowed/);
    expect(app.tracks()).toMatchObject({
      recording: 'off',
      microphone: 'closed',
      armedTrackId: null,
    });
    expect(app.song.playing).toBe(false);
  });

  it('keeps the take, in its own song, when another is opened in the middle of it', async () => {
    const app = await start();
    const first = app.tracks().song.id;
    await app.record(2);
    const opened = app.tracks().newSong();
    await app.settle();
    await opened;
    expect(app.tracks().song.id).not.toBe(first);
    expect(app.clips()).toHaveLength(0);
    await app.tracks().openSong(first);
    expect(app.clips()).toHaveLength(1);
  });

  it('keeps the take and lets go of the microphone when the room is left', async () => {
    const app = await start();
    await app.record(2);
    app.tracks().leave();
    await app.settle();
    expect(app.clips()).toHaveLength(1);
    expect(app.microphone.isOpen).toBe(false);
  });

  it('keeps the take when the microphone is unplugged', async () => {
    const app = await start();
    await app.record(2);
    app.microphone.onLost!();
    await app.settle();
    expect(app.clips()).toHaveLength(1);
    expect(app.notice()).toMatch(/disconnected.*kept/);
  });

  it('stops at ten minutes and keeps them', async () => {
    const app = await start();
    await app.record(300);
    app.hear(301);
    await app.settle();
    expect(app.tracks().recording).toBe('off');
    expect(app.clips()).toHaveLength(1);
  });

  it('stops when the device is full, and keeps what fitted', async () => {
    const app = await start();
    await app.record(2);
    await app.settle();
    vi.spyOn(app.store, 'appendTake').mockRejectedValue(await full());
    app.hear(1);
    await app.settle();
    expect(app.tracks().recording).toBe('off');
    expect(app.clips()[0]!.lengthSec).toBeCloseTo(2 - ROUND_TRIP - LIMITER_DELAY_SEC, 5);
    expect(app.notice()).toMatch(/no room/);
  });

  it('stops at once, and says why, when nothing can be kept', async () => {
    const app = await start();
    vi.spyOn(app.store, 'beginTake').mockRejectedValue(await full());
    app.tracks().toggleRecord();
    await app.settle();
    app.hear(0.1);
    await app.settle();
    expect(app.tracks().recording).toBe('off');
    expect(app.notice()).toMatch(/no room/);
  });

  it('is not restarted by a tempo change made just before it', async () => {
    const app = await start();
    app.tracks().togglePlay();
    app.tracks().addTrack();
    app.tracks().toggleArm(app.tracks().song.tracks[1]!.id);
    await app.settle();
    const play = vi.spyOn(app.song, 'play');
    app.tracks().setTempo(121);
    app.tracks().toggleRecord();
    await app.settle();
    expect(play.mock.calls).toEqual([[expect.objectContaining({ recording: true })]]);
  });

  it('leaves the playhead where it is when an edit comes right after a tempo change', async () => {
    const app = await start();
    app.tracks().togglePlay();
    app.context.currentTime += 4;
    expect(app.tracks().readPosition()).toBe(8);
    app.tracks().setTempo(60);
    app.tracks().addTrack();
    expect(app.tracks().readPosition()).toBe(8);
    await app.settle();
    expect(app.tracks().readPosition()).toBe(8);
    app.context.currentTime += 1;
    expect(app.tracks().readPosition()).toBe(9);
  });

  it('warns that nothing is kept after a recording that is only in memory', async () => {
    const app = await start();
    await app.record(2);
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.notice()).toMatch(/not keeping songs/);
  });

  it('does not let clips or the tempo change underneath it', async () => {
    const app = await start();
    await app.record(1);
    const before = app.tracks().song.tracks;
    const loop = before[0]!.clips[0]!.id;
    app.tracks().editClip(loop, { type: 'move', start: 20, trackId: '' });
    app.tracks().undo();
    app.tracks().setTempo(90);
    app.tracks().setCursor(3);
    expect(app.tracks().song.tracks).toBe(before);
    expect(app.studio().project.bpm).toBe(120);
    expect(app.tracks().cursor).toBe(0);
  });
});

describe('notes', () => {
  async function withInstrument() {
    const app = await start();
    app.tracks().addTrack('bass');
    const trackId = app.tracks().song.tracks[1]!.id;
    const noteClips = () => {
      const track = app.tracks().song.tracks[1]!;
      return track.kind === 'notes' ? track.clips : [];
    };
    /** Let time pass on the audio clock, at two beats a second. */
    const beats = async (count: number) => {
      app.context.currentTime += count / 2;
      await vi.advanceTimersByTimeAsync(count * 500);
    };
    return { ...app, trackId, noteClips, beats };
  }

  it('records what is played where it was heard, without asking for the microphone', async () => {
    const app = await withInstrument();
    app.tracks().setCursor(8);
    app.tracks().toggleRecord();
    expect(app.tracks().recording).toBe('count-in');
    await app.beats(1);
    app.tracks().playNote(40); // Trying a key in the count-in is not part of the song.
    app.tracks().releaseNote(40);
    await app.beats(2.8);
    app.tracks().playNote(48, 0.6); // A little ahead of the first beat.
    await app.beats(1.2);
    app.tracks().releaseNote(48);
    expect(app.tracks().recording).toBe('on');
    await app.beats(1);
    app.tracks().playNote(50, 0.9);
    await app.beats(2);
    app.tracks().toggleRecord(); // Still held down.

    expect(app.microphone.isOpen).toBe(false);
    expect(app.tracks()).toMatchObject({ recording: 'off', playing: false });
    const [clip] = app.noteClips();
    expect(clip).toMatchObject({ start: 8, length: 4 });
    expect(clip!.notes.map((n) => [n.midi, n.start, n.velocity])).toEqual([
      [48, 0, 0.6],
      [50, expect.closeTo(2), 0.9],
    ]);
    expect(clip!.notes[0]!.length).toBeCloseTo(1);
    expect(clip!.notes[1]!.length).toBeCloseTo(2);
    app.tracks().undo();
    expect(app.noteClips()).toHaveLength(0);
  });

  it('adds a second pass to the first', async () => {
    const app = await withInstrument();
    for (const midi of [48, 60]) {
      app.tracks().toggleRecord();
      await app.beats(5);
      app.tracks().playNote(midi);
      await app.beats(1);
      app.tracks().releaseNote(midi);
      app.tracks().toggleRecord();
    }
    expect(app.noteClips()).toHaveLength(1);
    expect(app.noteClips()[0]!.notes.map((note) => note.midi)).toEqual([48, 60]);
  });

  it('keeps what was played, and leaves no key ringing, when the room is left', async () => {
    const app = await withInstrument();
    app.tracks().toggleRecord();
    await app.beats(5);
    app.tracks().playNote(48);
    await app.beats(1);
    app.tracks().leave();
    expect(app.noteClips()[0]!.notes).toHaveLength(1);
    expect(app.song.noteOff).toHaveBeenCalledWith(app.trackId, 48);
    expect(app.tracks()).toMatchObject({ recording: 'off', armedTrackId: null, openClipId: null });
  });

  it('keeps the notes open when a recording joins their clip to the one before', async () => {
    const app = await withInstrument();
    app.tracks().newNoteClip(app.trackId, 0);
    app.tracks().newNoteClip(app.trackId, 16);
    app.tracks().setCursor(12);
    app.tracks().toggleRecord();
    await app.beats(5);
    app.tracks().playNote(48);
    await app.beats(6);
    app.tracks().toggleRecord();
    expect(app.noteClips()).toHaveLength(1);
    expect(app.tracks().openClipId).toBe(app.noteClips()[0]!.id);
  });

  it('shows the notes of a recording while they are played, held ones as long as they are so far', async () => {
    const app = await withInstrument();
    app.tracks().setCursor(8);
    expect(app.tracks().readNewNotes(app.trackId)).toEqual([]);
    app.tracks().toggleRecord();
    await app.beats(4);
    app.tracks().playNote(48, 0.6);
    await app.beats(1);
    app.tracks().releaseNote(48);
    app.tracks().playNote(50, 0.9);
    await app.beats(2);
    expect(app.tracks().readNewNotes(app.trackId)).toEqual([
      { midi: 48, start: expect.closeTo(8), length: expect.closeTo(1), velocity: 0.6 },
      { midi: 50, start: expect.closeTo(9), length: expect.closeTo(2), velocity: 0.9 },
    ]);
    // Looking does not end the note, and only its own track has it.
    expect(app.tracks().readNewNotes('another')).toEqual([]);
    await app.beats(1);
    app.tracks().toggleRecord();
    expect(app.tracks().readNewNotes(app.trackId)).toEqual([]);
    expect(app.noteClips()[0]!.notes[1]!.length).toBeCloseTo(3);
    expect(app.tracks().recorded).toEqual({
      trackId: app.trackId,
      midi: 48,
      start: expect.closeTo(8),
    });
  });

  it('adds nothing when there is no room for a clip', async () => {
    const app = await start();
    const { tracks } = app.tracks().song;
    app.tracks().setCursor(900 / app.song.score!.secPerBeat);
    app.tracks().openNotes();
    expect(app.tracks().song.tracks).toBe(tracks);
    expect(app.tracks().openClipId).toBeNull();
  });

  it('makes nothing when nothing was played', async () => {
    const app = await withInstrument();
    const before = app.tracks().song.tracks;
    app.tracks().toggleRecord();
    await app.beats(8);
    app.tracks().toggleRecord();
    expect(app.tracks().song.tracks).toBe(before);
  });

  it('opens the clip under the playhead, or makes a track and a clip to write in', async () => {
    const app = await start();
    app.tracks().setCursor(5);
    app.tracks().openNotes();
    const made = app.tracks().openClipId;
    expect(app.tracks().song.tracks[1]).toMatchObject({
      kind: 'notes',
      clips: [{ id: made, start: 4, length: 16 }],
    });
    app.tracks().closeNotes();
    app.tracks().selectClip(null);
    app.tracks().setCursor(12);
    app.tracks().openNotes();
    expect(app.tracks().openClipId).toBe(made);
    // One step takes both the track and the clip away, and the roll with them.
    app.tracks().undo();
    expect(app.tracks().song.tracks).toHaveLength(1);
    expect(app.tracks().openClipId).toBeNull();
  });

  it('writes, changes and removes the chosen notes, and saves them', async () => {
    const app = await start();
    app.tracks().openNotes();
    app.tracks().addNote({ midi: 60, start: 1, length: 1, velocity: 0.8 });
    app.tracks().changeNotes({ type: 'move', beats: 1, semitones: 2 });
    await app.settle();
    const saved = (await app.store.loadSong(app.tracks().song.id)) as SongDoc;
    expect(saved.tracks[1]!.clips[0]).toMatchObject({ notes: [{ midi: 62, start: 2 }] });
    app.tracks().removeNotes();
    expect(app.tracks().song.tracks[1]!.clips[0]).toMatchObject({ notes: [] });
    expect(app.tracks().noteIds.size).toBe(0);
  });
});

describe('takes', () => {
  async function withTake() {
    const app = await start();
    await app.record(2);
    app.tracks().toggleRecord();
    await app.settle();
    return { ...app, take: app.tracks().song.takes[0]!.id };
  }

  it('will not delete one that a clip uses, or that Undo could bring back', async () => {
    const app = await withTake();
    app.tracks().deleteTake(app.take);
    expect(app.notice()).toMatch(/uses that recording/);
    app.tracks().deleteSelected();
    app.tracks().deleteTake(app.take);
    expect(app.notice()).toMatch(/Undo/);
    expect(app.tracks().song.takes).toHaveLength(1);
  });

  it('is put back where the song began in it, not at the count-in', async () => {
    const app = await start();
    app.tracks().setCursor(8);
    await app.record(3);
    app.tracks().toggleRecord();
    await app.settle();
    const [first] = app.clips();
    app.tracks().deleteSelected();
    app.tracks().placeTake(first!.takeId);
    expect(app.clips()).toEqual([{ ...first, id: expect.any(String) }]);
    // Still known at the next visit, and unknown for takes made before it was written down.
    await app.settle();
    localStorage.setItem('spindle.studio.song', app.tracks().song.id);
    const again = await start(app.store);
    const { startSec, ...older } = again.tracks().song.takes[0]!;
    expect(startSec).toBeCloseTo(first!.offsetSec, 5);
    await app.store.saveSong({ ...again.tracks().song, takes: [older], tracks: [] });
    const third = await start(app.store);
    third.tracks().placeTake(older.id);
    expect(third.clips()).toMatchObject([{ offsetSec: 0, lengthSec: 5 }]);
  });

  it('is finished by the next good save when the first one failed', async () => {
    const app = await start();
    const finish = vi.spyOn(app.store, 'finishTake');
    const save = vi.spyOn(app.store, 'saveSong').mockRejectedValue(new Error('disk'));
    await app.record(2);
    app.tracks().toggleRecord();
    await app.settle();
    expect(finish).not.toHaveBeenCalled();
    save.mockRestore();
    app.tracks().addTrack();
    await app.settle();
    expect(finish.mock.calls).toEqual([[app.clips()[0]!.takeId]]);
    // So its audio goes with the song.
    const { takeId } = app.clips()[0]!;
    await app.tracks().deleteSong(app.tracks().song.id);
    expect(await app.store.loadTake(takeId)).toBeNull();
  });

  it('erases one for good once no song lists it', async () => {
    const app = await withTake();
    app.tracks().deleteSelected();
    const copied = app.tracks().duplicateSong();
    await app.settle();
    await copied;
    // The copy has no undo of its own, so the take can go from there; the first song still has it.
    app.tracks().deleteTake(app.take);
    await app.settle();
    expect(await app.store.loadTake(app.take)).not.toBeNull();
    const first = app.tracks().songs.find((song) => song.id !== app.tracks().song.id)!;
    await app.tracks().deleteSong(first.id);
    expect(await app.store.loadTake(app.take)).toBeNull();
  });

  it('goes back where it was being made after the app was cut off', async () => {
    const app = await start();
    await app.record(2);
    await app.settle();
    const songId = app.tracks().song.id;
    const unfinished = [
      {
        take: {
          ...app.tracks().song.takes[0],
          id: 'lost',
          name: 'Lost',
          kind: 'recording' as const,
          sampleRate: RATE,
          frames: 0,
          channels: 1 as const,
          createdAt: 0,
        },
        place: { songId, trackId: 'gone', startBeat: 4, offsetSec: 1 },
      },
    ];
    app.tracks().toggleRecord();
    await app.settle();
    await app.store.beginTake(unfinished[0]!.take, unfinished[0]!.place);
    await app.store.appendTake('lost', [new Float32Array(3000)]);
    vi.spyOn(app.store, 'unfinishedTakes').mockResolvedValue(unfinished);
    localStorage.setItem('spindle.studio.song', songId);
    const again = await start(app.store);
    expect(again.tracks().unfinished).toHaveLength(1);
    await again.tracks().keepUnfinished();
    const clip = again.clips().find((each) => each.takeId === 'lost') as AudioClip;
    expect(clip).toMatchObject({ start: 4, offsetSec: 1, lengthSec: 2 });
    expect(again.tracks().song.takes.find((take) => take.id === 'lost')?.startSec).toBe(1);
    expect(again.tracks().unfinished).toHaveLength(0);
  });

  it('gets a track of its own after a crash when something newer is where it was', async () => {
    const app = await withTake();
    const [good] = app.clips();
    const trackId = app.tracks().song.tracks[1]!.id;
    const songId = app.tracks().song.id;
    const take = { ...app.tracks().song.takes[0]!, id: 'lost', name: 'Lost', frames: 3000 };
    const place = { songId, trackId, startBeat: 1, offsetSec: 1 };
    await app.store.beginTake(take, place);
    await app.store.appendTake('lost', [new Float32Array(3000)]);
    vi.spyOn(app.store, 'unfinishedTakes').mockResolvedValue([{ take, place }]);
    localStorage.setItem('spindle.studio.song', songId);
    const again = await start(app.store);
    await again.tracks().keepUnfinished();
    expect(again.tracks().song.tracks).toHaveLength(3);
    expect(again.clips()).toMatchObject([good, { start: 1, takeId: 'lost' }]);
  });
});

describe('a recording that cannot be read', () => {
  it('is shown as having no sound rather than as loading for ever', async () => {
    const app = await start();
    await app.record(2);
    app.tracks().toggleRecord();
    await app.settle();
    const { takeId } = app.clips()[0]!;
    localStorage.setItem('spindle.studio.song', app.tracks().song.id);
    vi.spyOn(app.store, 'loadTake').mockResolvedValue(null);
    const again = await start(app.store);
    await again.settle();
    expect(again.tracks().peaks.get(takeId)?.peaks).toHaveLength(0);
    expect(again.notice()).toMatch(/could not be read/);
  });
});

describe('importing', () => {
  const file = () => new File(['x'], 'Voice.wav', { type: 'audio/wav' });
  const decoded = {
    audio: { sampleRate: RATE, channels: [new Float32Array(2000).fill(0.1)] },
    meta: { title: 'Voice' },
  };

  it('never replaces a clip because there was no room for another track', async () => {
    const app = await start();
    await app.record(2);
    app.tracks().toggleRecord();
    await app.settle();
    while (app.tracks().song.tracks.length < 16) app.tracks().addTrack();
    const last = app.tracks().song.tracks.at(-1)!.id;
    app.tracks().editClip(app.clips()[0]!.id, { type: 'move', start: 0, trackId: last });
    const before = app.clips();
    const local = await import('@/sources/local');
    vi.spyOn(local, 'decodeAudioFile').mockResolvedValue(decoded as never);
    await app.tracks().importFiles([file()], undefined, 0);
    expect(app.clips()).toEqual(before);
    expect(app.tracks().song.takes.map((take) => take.name)).toContain('Voice');
    expect(app.notice()).toMatch(/Recordings/);
  });

  it('keeps a file that finished reading after a recording had begun', async () => {
    const app = await start();
    const local = await import('@/sources/local');
    let finish: (value: never) => void = () => undefined;
    vi.spyOn(local, 'decodeAudioFile').mockReturnValue(
      new Promise((resolve) => (finish = resolve)),
    );
    const importing = app.tracks().importFiles([file()]);
    await app.record(2);
    finish(decoded as never);
    await importing;
    expect(app.tracks().song.takes.map((take) => take.name)).toContain('Voice');
    expect(app.notice()).toMatch(/Recordings/);
    app.tracks().toggleRecord();
    await app.settle();
    expect(app.tracks().song.takes).toHaveLength(2);
  });
});

describe('songs', () => {
  it('lets go of the microphone when another song is opened', async () => {
    const app = await start();
    app.tracks().addTrack();
    app.tracks().toggleArm(app.tracks().song.tracks[1]!.id);
    await app.settle();
    expect(app.microphone.isOpen).toBe(true);
    await app.tracks().newSong();
    expect(app.microphone.isOpen).toBe(false);
    expect(app.tracks()).toMatchObject({ armedTrackId: null, microphone: 'closed' });
  });

  it('does not leave unsaved work behind without being told to', async () => {
    const app = await start();
    const id = app.tracks().song.id;
    vi.spyOn(app.store, 'saveSong').mockRejectedValue(await full());
    app.tracks().addTrack();
    await app.tracks().newSong();
    expect(app.tracks().song.id).toBe(id);
    expect(app.notice()).toMatch(/Export it/);
    await app.tracks().newSong();
    expect(app.tracks().song.id).not.toBe(id);
  });

  it('does not complain about recordings it stopped reading because another song was opened', async () => {
    const app = await start();
    await app.record(2);
    app.tracks().toggleRecord();
    await app.settle();
    const first = app.tracks().song.id;
    await app.tracks().newSong();
    const second = app.tracks().song.id;
    await app.tracks().openSong(first);
    await app.tracks().openSong(second);
    await app.settle();
    expect(app.notice()).not.toMatch(/could not be read/);
  });

  it('swaps the beat with the song and never leaves the app without one', async () => {
    const app = await start();
    const first = app.tracks().song.id;
    await app.tracks().newSong();
    app.studio().setTempo(140);
    await app.tracks().openSong(first);
    expect(app.studio().project.bpm).toBe(120);
    const other = app.tracks().songs.find((song) => song.id !== first)!;
    await app.tracks().openSong(other.id);
    expect(app.studio().project.bpm).toBe(140);
    await app.tracks().deleteSong(other.id);
    expect(app.tracks().song.id).toBe(first);
    await app.tracks().deleteSong(first);
    expect(app.tracks().songs).toHaveLength(1);
    expect(app.tracks().song.id).not.toBe(first);
  });

  it('can be left when a take in it could not be kept, once that has been said', async () => {
    const app = await start();
    const id = app.tracks().song.id;
    vi.spyOn(app.store, 'appendTake').mockRejectedValue(await full());
    app.tracks().toggleRecord();
    await app.settle();
    app.hear(5);
    await app.settle();
    expect(app.clips()).toHaveLength(1);
    await app.tracks().newSong();
    expect(app.tracks().song.id).toBe(id);
    await app.tracks().newSong();
    expect(app.tracks().song.id).not.toBe(id);
  });

  it('is not copied without a take that is only in memory, however often that is asked', async () => {
    const app = await start();
    const id = app.tracks().song.id;
    const append = vi.spyOn(app.store, 'appendTake').mockRejectedValue(await full());
    app.tracks().toggleRecord();
    await app.settle();
    app.hear(5);
    await app.settle();
    append.mockRestore();
    for (let i = 0; i < 2; i += 1) {
      await app.tracks().duplicateSong();
      expect(app.tracks().song.id).toBe(id);
      expect(app.tracks().songs).toHaveLength(1);
      expect(app.notice()).toMatch(/“My song” was not duplicated: .*not all saved.*as a file/);
    }
    // To be asked for a copy is not to be asked to leave it.
    await app.tracks().newSong();
    expect(app.tracks().song.id).toBe(id);
  });

  it('keeps an edit made while the next song is on its way', async () => {
    const app = await start();
    const first = app.tracks().song.id;
    await app.tracks().newSong();
    const second = app.tracks().song.id;
    // A library that takes its time.
    const slowly = () => new Promise((resolve) => setTimeout(resolve, 10));
    const { saveSong, loadSong } = app.store;
    vi.spyOn(app.store, 'saveSong').mockImplementation((song) =>
      slowly().then(() => saveSong.call(app.store, song)),
    );
    vi.spyOn(app.store, 'loadSong').mockImplementation((id) =>
      slowly().then(() => loadSong.call(app.store, id)),
    );
    const opening = app.tracks().openSong(first);
    for (let i = 0; i < 4 && app.tracks().song.id === second; i += 1) {
      app.tracks().addTrack();
      await vi.advanceTimersByTimeAsync(8);
    }
    await app.settle();
    await opening;
    expect(app.tracks().song.id).toBe(first);
    const back = app.tracks().openSong(second);
    await app.settle();
    await back;
    expect(app.tracks().song.tracks).toHaveLength(5);
  });

  it('are written with the banks of pads that are in use, and no more', async () => {
    const app = await start();
    const lanes = async () =>
      ((await app.store.loadSong(app.tracks().song.id)) as SongDoc).beat.slots.map(({ layers }) =>
        Math.max(...layers.map(({ pattern }) => pattern.lanes.length)),
      );
    app.tracks().addTrack();
    await app.settle();
    expect(new Set(await lanes())).toEqual(new Set([8]));
    app.studio().toggleStepAt(17, 0);
    await app.settle();
    expect((await lanes())[app.studio().project.activeSlot]).toBe(24);
    // The beat that is played has every lane, now and when the song is opened again.
    const id = app.tracks().song.id;
    const all = () => app.studio().project.slots[0]!.layers[0]!.pattern.lanes.length;
    expect(all()).toBe(32);
    await app.tracks().newSong();
    await app.tracks().openSong(id);
    expect(all()).toBe(32);
    const { slots, activeSlot } = app.studio().project;
    expect(slots[activeSlot]!.layers[0]!.pattern.lanes[17]![0]).toBeGreaterThan(0);
  });

  it('says once that a song cannot be saved, not at every edit', async () => {
    const app = await start();
    vi.spyOn(app.store, 'saveSong').mockRejectedValue(await full());
    app.tracks().addTrack();
    await app.settle();
    expect(app.notice()).toMatch(/no room/);
    const { useBooth } = await import('./booth');
    useBooth.getState().dismissNotice();
    app.tracks().addTrack();
    await app.settle();
    expect(app.notice()).toBeNull();
  });
});

describe('closing the app', () => {
  /** A page that can be hidden and left. Nothing it starts then gets to finish. */
  function page() {
    const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', new EventTarget());
    return {
      hide() {
        document.visibilityState = 'hidden';
        document.dispatchEvent(new Event('visibilitychange'));
      },
      leave: () => void window.dispatchEvent(new Event('pagehide')),
    };
  }
  const lastingApp = async () => {
    const app = await start(lastingStore());
    await app.settle();
    return app;
  };

  it('keeps an edit made just before a reload', async () => {
    const { leave } = page();
    const app = await lastingApp();
    app.tracks().addTrack('bass');
    app.tracks().renameSong('Late');
    vi.spyOn(app.store, 'saveSong').mockReturnValue(new Promise(() => undefined));
    app.tracks().addTrack();
    leave();
    vi.restoreAllMocks();
    const again = await start(app.store);
    expect(again.tracks().song.name).toBe('Late');
    expect(again.tracks().song.tracks.map((track) => track.kind)).toEqual([
      'drums',
      'notes',
      'audio',
    ]);
    // It is in the library now, and nowhere else.
    expect(await app.store.loadSong(again.tracks().song.id)).toMatchObject({ name: 'Late' });
    expect(localStorage.getItem('spindle.studio.unsaved')).toBeNull();
  });

  it('writes nothing twice when there is nothing new, or while the app is in use', async () => {
    const { hide, leave } = page();
    const app = await lastingApp();
    const write = vi.spyOn(localStorage, 'setItem');
    const wrote = () => write.mock.calls.filter(([key]) => key === 'spindle.studio.unsaved').length;
    app.tracks().addTrack();
    await app.settle();
    hide();
    leave();
    expect(wrote()).toBe(0);
    app.tracks().addTrack();
    hide();
    leave();
    expect(wrote()).toBe(1);
    // Only put away for a moment: the library has it, so the copy goes.
    await app.settle();
    expect(localStorage.getItem('spindle.studio.unsaved')).toBeNull();
  });

  it('never puts an older copy, or a deleted song, back', async () => {
    const { leave } = page();
    const app = await lastingApp();
    app.tracks().addTrack();
    leave();
    const copy = localStorage.getItem('spindle.studio.unsaved')!;
    await app.settle();
    app.tracks().addTrack();
    await app.settle();
    localStorage.setItem('spindle.studio.unsaved', copy);
    const again = await start(app.store);
    expect(again.tracks().song.tracks).toHaveLength(3);

    again.tracks().addTrack();
    leave();
    vi.spyOn(app.store, 'saveSong').mockRejectedValue(new Error('disk'));
    await again.tracks().deleteSong(again.tracks().song.id);
    expect(localStorage.getItem('spindle.studio.unsaved')).toBeNull();
  });

  it('leaves alone what belongs to the copy of the app in the other tab', async () => {
    const { leave } = page();
    const app = await start();
    await app.settle();
    app.tracks().addTrack();
    leave();
    expect(localStorage.getItem('spindle.studio.unsaved')).toBeNull();
  });

  it('keeps the notes of a recording that was still going on', async () => {
    const { leave } = page();
    const app = await lastingApp();
    app.tracks().addTrack('bass');
    app.tracks().toggleRecord();
    app.context.currentTime += 3;
    await vi.advanceTimersByTimeAsync(3000);
    app.tracks().playNote(48);
    app.context.currentTime += 1;
    leave();
    const again = await start(app.store);
    expect(again.tracks().song.tracks[1]!.clips).toMatchObject([{ notes: [{ midi: 48 }] }]);
  });

  it('for a new version waits until the recording is over and saved', async () => {
    const app = await start();
    await app.record(2);
    let rested: boolean | null = null;
    void app.restSongs().then((saved) => (rested = saved));
    await app.settle();
    expect(rested).toBeNull();
    app.tracks().toggleRecord();
    await app.settle();
    expect(rested).toBe(true);
    expect(await app.store.loadSong(app.tracks().song.id)).toMatchObject({
      takes: [{ id: app.clips()[0]!.takeId }],
    });
    vi.spyOn(app.store, 'saveSong').mockRejectedValue(await full());
    app.tracks().addTrack();
    expect(await app.restSongs()).toBe(false);
  });
});

describe('lasting storage', () => {
  it('is asked for once, when there is something to keep', async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal('navigator', { storage: { persist } });
    const app = await start(lastingStore());
    await app.settle();
    app.tracks().addTrack('bass');
    await app.settle();
    expect(persist).not.toHaveBeenCalled();
    app.tracks().openNotes();
    app.tracks().addNote({ midi: 48, start: 0, length: 1, velocity: 0.8 });
    await app.settle();
    expect(persist).toHaveBeenCalledTimes(1);
    app.tracks().addNote({ midi: 50, start: 1, length: 1, velocity: 0.8 });
    await app.settle();
    await app.record(1);
    expect(persist).toHaveBeenCalledTimes(1);
  });
});

describe('mixing', () => {
  it('drags a knob as one step to undo, and each knob as its own', async () => {
    const app = await start();
    const id = app.tracks().song.tracks[0]!.id;
    const eq = () => app.tracks().song.tracks[0]!.effects;
    for (const lowDb of [1, 2, 3]) app.tracks().changeEffects(id, { eq: { on: true, lowDb } });
    app.tracks().changeEffects(id, { reverb: 0.5 });
    expect(eq()).toMatchObject({ eq: { on: true, lowDb: 3 }, reverb: 0.5 });
    app.tracks().undo();
    expect(eq()).toMatchObject({ eq: { lowDb: 3 }, reverb: 0 });
    app.tracks().undo();
    expect(eq().eq).toMatchObject({ on: false, lowDb: 0 });
  });

  it('knows the knobs of one effect from each other, and from those of the next', async () => {
    const app = await start();
    const id = app.tracks().song.tracks[0]!.id;
    const effects = () => app.tracks().song.tracks[0]!.effects;
    const { changeEffects, undo } = app.tracks();
    changeEffects(id, { gate: { thresholdDb: -30 } });
    changeEffects(id, { gate: { releaseMs: 200 } });
    changeEffects(id, { gate: { releaseMs: 300 } });
    changeEffects(id, { deEsser: { amount: 0.2 } });
    changeEffects(id, { drive: { amount: 0.9 } });
    undo();
    expect(effects()).toMatchObject({ deEsser: { amount: 0.2 }, drive: { amount: 0.3 } });
    undo();
    expect(effects()).toMatchObject({ gate: { releaseMs: 300 }, deEsser: { amount: 0.5 } });
    undo();
    expect(effects().gate).toMatchObject({ thresholdDb: -30, releaseMs: 150 });
  });

  it('chooses a sound for a voice, how it is cleaned included, in one step', async () => {
    const app = await start();
    app.tracks().addTrack();
    const voice = () => app.tracks().song.tracks.find((track) => track.kind === 'audio')!;
    app.tracks().choosePreset(voice().id, 'clean-vocal');
    expect(voice()).toMatchObject({ clean: { on: true }, effects: { deEsser: { on: true } } });
    app.tracks().undo();
    expect(voice()).toMatchObject({ clean: { on: false }, effects: { deEsser: { on: false } } });
  });

  it('keeps the reverb and delay of the song with it', async () => {
    const app = await start();
    app.tracks().setSpace({ reverb: 'hall' });
    await app.settle();
    const saved = (await app.store.loadSong(app.tracks().song.id)) as SongDoc;
    expect(saved.space.reverb).toBe('hall');
  });
});

describe('the master', () => {
  it('is heard, kept with the song, and undone a whole drag at a time', async () => {
    const app = await start();
    const { setMaster, undo, redo } = app.tracks();
    expect(app.song.master).toEqual(NO_MASTER);
    setMaster({ on: true });
    for (const gainDb of [1, 2, 3]) setMaster({ gainDb });
    expect(app.song.master).toMatchObject({ on: true, gainDb: 3 });
    await app.settle();
    const saved = (await app.store.loadSong(app.tracks().song.id)) as SongDoc;
    expect(saved.master).toEqual(app.song.master);
    undo();
    expect(app.song.master).toMatchObject({ on: true, gainDb: 0 });
    undo();
    expect(app.song.master).toEqual(NO_MASTER);
    redo();
    redo();
    expect(app.song.master).toMatchObject({ on: true, gainDb: 3 });
  });
});

describe('tuning', () => {
  afterEach(() => {
    vi.doUnmock('@/analysis/voice-work');
    vi.doUnmock('@/engine/tracks/render');
  });

  /**
   * A song with a recording on a track, and a tuner and an export whose work is over when the test
   * says so. What is sung: a quarter of a second of each, or without any half a second of an A.
   * None of it is heard before `quiet` is over.
   */
  async function sung(tune: readonly number[] = [], quiet = Promise.resolve()) {
    const held = { finish: () => {}, fail: () => {}, listened: 0, deaf: false };
    const renders: SongRender[] = [];
    vi.doMock('@/analysis/voice-work', () => ({
      listenForPitch: () => {
        held.listened += 1;
        // The tune begins after the count-in, which is in the take but not in the clip.
        const hz = new Float32Array(tune.length === 0 ? 200 : 440 + tune.length * 50);
        if (tune.length === 0) hz.fill(220, 50, 150);
        tune.forEach((midi, n) => {
          hz.fill(440 * 2 ** ((midi - 69) / 12), 440 + n * 50 + 4, 440 + n * 50 + 50);
        });
        const level = hz.map((there) => (there > 0 ? 0.1 : 0));
        return quiet.then(() => {
          if (held.deaf) throw new Error('no memory');
          return { hopSec: 0.005, hz, level };
        });
      },
      makeInBackground: (
        channels: readonly Float32Array[],
        _rate: number,
        _recipe: unknown,
        { signal }: { signal: AbortSignal },
      ) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('not wanted')));
          held.finish = () => resolve(channels.map((samples) => samples.map((x) => -x)));
          held.fail = () => reject(new Error('no memory'));
        }),
    }));
    vi.doMock('@/engine/tracks/render', () => ({
      renderSong: (render: SongRender) => {
        renders.push(render);
        return { done: Promise.reject(new Error('not here')), progress: () => 0, cancel() {} };
      },
    }));
    const app = await start();
    vi.spyOn(app.song, 'setBuffer');
    await app.record(Math.max(2, tune.length / 4 + 0.5));
    app.tracks().toggleRecord();
    await app.settle();
    const track = app.tracks().song.tracks[1]!.id;
    const take = app.clips()[0]!.takeId;
    app.tracks().setTuning(track, { on: true });
    await app.settle();
    const played = () => app.song.score!.events.map((event) => event.bufferId);
    return { ...app, held, renders, track, take, played };
  }

  it('is heard as soon as it is made, and made again for another scale', async () => {
    const app = await sung();
    expect(app.tracks().tuningTracks).toEqual(new Set([app.track]));
    expect(app.played()).toEqual([app.take]);
    app.held.finish();
    await app.settle();
    const [tuned] = app.played();
    expect(tuned).not.toBe(app.take);
    expect(app.song.setBuffer).toHaveBeenLastCalledWith(tuned, expect.anything());
    expect(app.tracks().tuningTracks.size).toBe(0);

    app.tracks().setScale({ root: 0, mode: 'major' });
    expect(app.tracks().tuningTracks.size).toBe(1);
    expect(app.played()).toEqual([tuned]);
    await app.settle();
    app.held.finish();
    await app.settle();
    expect(app.played()).toEqual([expect.stringContaining('~0-2-4-5-7-9-11')]);
    expect(app.song.setBuffer).toHaveBeenCalledWith(tuned, null);

    // The scale, and then the tuning.
    app.tracks().undo();
    expect(app.tracks().song.scale).toBeNull();
    app.tracks().undo();
    expect(app.played()).toEqual([app.take]);
  });

  it('is given up when another song is opened', async () => {
    const app = await sung();
    await app.tracks().newSong();
    app.held.finish();
    await app.settle();
    expect(app.tracks().tuningTracks.size).toBe(0);
    expect(app.song.setBuffer).not.toHaveBeenCalledWith(
      expect.stringContaining('tuned'),
      expect.objectContaining({ sampleRate: RATE }),
    );
  });

  it('is waited for by an export', async () => {
    const app = await sung();
    void app.tracks().exportSong({ sampleRate: 48000, bits: 16 });
    await app.settle();
    expect(app.renders).toHaveLength(0);
    expect(app.tracks().exporting).toBe('song');
    app.held.finish();
    await app.settle();
    const [render] = app.renders;
    const [event] = render!.score.events;
    expect(event!.bufferId).toContain('tuned');
    expect([...render!.buffers.keys()]).toEqual([event!.bufferId]);
  });

  it('stops an export when it cannot be done, unless its track is not heard', async () => {
    const app = await sung();
    const exporting = app.tracks().exportSong({ sampleRate: 48000, bits: 16 });
    await app.settle();
    app.held.fail();
    await app.settle();
    expect(await exporting).toBe(false);
    expect(app.renders).toHaveLength(0);
    expect(app.notice()).toMatch(/could not be tuned.*mute it/);
    app.tracks().toggleMute(app.track);
    void app.tracks().exportSong({ sampleRate: 48000, bits: 16 });
    await app.settle();
    expect(app.renders).toHaveLength(1);
  });

  const voiceTrack = (app: { tracks: () => { song: SongDoc } }) =>
    app.tracks().song.tracks[1] as AudioTrack;

  it('goes with cleaning, moved notes and voices beside it, each of which undoes', async () => {
    const app = await sung();
    const { track, take } = app;
    const state = app.tracks;
    state().setTuning(track, { on: false });
    await app.settle();
    expect(app.played()).toEqual([take]);
    const heardAs = async (what: string) => {
      await app.settle();
      app.held.finish();
      await app.settle();
      expect(app.played()).toEqual([expect.stringContaining(what)]);
    };

    state().setClean(track, { on: true, amount: 0.4 });
    await heardAs('~clean~0.4');
    const adding = state().addBacking(track, 'double');
    // At once: there is nothing to find out first.
    expect(voiceTrack(app).backing).toHaveLength(1);
    expect(await adding).toBe(true);
    await heardAs('~with~');
    const [double] = voiceTrack(app).backing;
    state().changeBacking(track, double!.id, { level: 0.2 });
    expect(voiceTrack(app).backing).toMatchObject([{ level: 0.2 }]);
    state().pinNote(track, take, { startSec: 0.25, lengthSec: 0.5 }, 58);
    await heardAs('~pins~');
    expect(voiceTrack(app).pins[take]).toMatchObject([{ midi: 58 }]);

    state().undo();
    expect(voiceTrack(app).pins).toEqual({});
    state().undo();
    expect(voiceTrack(app).backing).toEqual([double]);
    state().undo();
    state().undo();
    expect(voiceTrack(app).clean.on).toBe(false);
    expect(app.played()).toEqual([take]);

    for (let n = 0; n < 4; n += 1) state().redo();
    const [pin] = voiceTrack(app).pins[take]!;
    state().unpin(track, take, pin!.id);
    expect(voiceTrack(app).pins).toEqual({});
    state().undo();
    state().clearPins(track, take);
    expect(voiceTrack(app).pins).toEqual({});
    state().undo();
    state().pinNote(track, take, { startSec: 1.2, lengthSec: 0.3 }, 60);
    state().pinNote(track, take, { startSec: 1.6, lengthSec: 0.3 }, 62);
    const ids = voiceTrack(app).pins[take]!.map(({ id }) => id);
    state().unpinAll(track, ids.slice(1));
    expect(voiceTrack(app).pins[take]!.map(({ id }) => id)).toEqual(ids.slice(0, 1));
    state().undo();
    expect(voiceTrack(app).pins[take]).toHaveLength(3);
    state().unpinAll(track, ids);
    expect(voiceTrack(app).pins).toEqual({});
    state().removeBacking(track, double!.id);
    expect(voiceTrack(app).backing).toEqual([]);
  });

  it('takes back a note or a slider that was dragged in one step', async () => {
    const app = await sung();
    const { track, take } = app;
    const state = app.tracks;
    for (let midi = 57; midi <= 60; midi += 0.5) {
      state().pinNote(track, take, { startSec: 0.25, lengthSec: 0.5 }, midi);
    }
    expect(voiceTrack(app).pins[take]).toMatchObject([{ midi: 60 }]);
    // Another note is another step.
    state().pinNote(track, take, { startSec: 1, lengthSec: 0.5 }, 62);
    state().undo();
    expect(voiceTrack(app).pins[take]).toHaveLength(1);
    state().undo();
    expect(voiceTrack(app).pins).toEqual({});
    for (const amount of [0.2, 0.4, 0.9]) state().setClean(track, { amount });
    state().undo();
    expect(voiceTrack(app).clean.amount).toBe(0.6);
  });

  it('takes the moved notes along when a clip goes to another track', async () => {
    const app = await sung();
    const { track, take } = app;
    const state = app.tracks;
    state().pinNote(track, take, { startSec: 0.25, lengthSec: 0.5 }, 58);
    state().addTrack();
    const other = state().song.tracks[2]!.id;
    const [clip] = app.clips();
    state().editClip(clip!.id, { type: 'move', start: 0, trackId: other });
    const now = state().song.tracks as AudioTrack[];
    expect(now[2]!.pins[take]).toMatchObject([{ midi: 58 }]);
    expect(now[1]!.pins).toEqual({});
    state().undo();
    expect(voiceTrack(app).pins[take]).toMatchObject([{ midi: 58 }]);
  });

  it('says when there can be no more voices, or what they sing is not known', async () => {
    const app = await sung();
    const { track } = app;
    const state = app.tracks;
    // One note says nothing about a key.
    state().setTuning(track, { on: false });
    const [there] = await Promise.all([state().addBacking(track, 'third-above'), app.settle()]);
    expect(there).toBe(false);
    expect(app.notice()).toMatch(/scale.*Choose the scale/);
    expect(state().song.scale).toBeNull();
    state().setScale({ root: 0, mode: 'major' });
    expect(await state().addBacking(track, 'choir')).toBe(true);
    expect(await state().addBacking(track, -2)).toBe(false);
    expect(app.notice()).toMatch(/can have 4 others/);
    expect(voiceTrack(app).backing).toHaveLength(4);
    expect(await state().addBacking(state().song.tracks[0]!.id, 'double')).toBe(false);
    // Taken away together, they come back together.
    const all = voiceTrack(app).backing;
    state().removeBacking(
      track,
      all.slice(0, 3).map(({ id }) => id),
    );
    expect(voiceTrack(app).backing).toEqual(all.slice(3));
    state().undo();
    expect(voiceTrack(app).backing).toEqual(all);
  });

  /** A song with a tune sung in A minor, a third of a semitone flat, as nobody is at 440. */
  async function sungTune() {
    const app = await sung([57, 59, 60, 62, 64, 62, 60, 57].map((midi) => midi - 0.3));
    app.tracks().setTuning(app.track, { on: false });
    await app.settle();
    return app;
  }

  it('works the scale out from what was sung, for voices that need one', async () => {
    const app = await sungTune();
    const state = app.tracks;
    const adding = state().addBacking(app.track, 'third-above');
    expect(state().findingScale).toBe(true);
    expect(voiceTrack(app).backing).toEqual([]);
    // A second tap while it is being worked out is one too many.
    expect(await state().addBacking(app.track, 'third-above')).toBe(false);
    const [there] = await Promise.all([adding, app.settle()]);
    expect(there).toBe(true);
    expect(state().findingScale).toBe(false);
    expect(state().song.scale).toEqual({ root: 9, mode: 'minor' });
    expect(voiceTrack(app).backing).toMatchObject([{ steps: 2 }]);
    expect(app.notice()).toMatch(/in A minor now, from what you sang\. You can change it under/);
    // Both in one step.
    state().undo();
    expect(state().song.scale).toBeNull();
    expect(voiceTrack(app).backing).toEqual([]);
    state().redo();
    expect(state().song.scale).toEqual({ root: 9, mode: 'minor' });
    expect(voiceTrack(app).backing).toHaveLength(1);
  });

  it('leaves a scale alone that was chosen in the meantime', async () => {
    const app = await sungTune();
    const state = app.tracks;
    const adding = state().addBacking(app.track, 'third-above');
    state().setScale({ root: 4, mode: 'blues' });
    const [there] = await Promise.all([adding, app.settle()]);
    expect(there).toBe(true);
    expect(state().song.scale).toEqual({ root: 4, mode: 'blues' });
    expect(voiceTrack(app).backing).toHaveLength(1);
  });

  it('adds nothing to a song that was put away meanwhile', async () => {
    let sound = () => {};
    const quiet = new Promise<void>((resolve) => (sound = resolve));
    const app = await sung([57, 59, 60, 62, 64, 62, 60, 57], quiet);
    const state = app.tracks;
    const adding = state().addBacking(app.track, 'third-above');
    const [there] = await Promise.all([adding, state().newSong(), app.settle()]);
    sound();
    await app.settle();
    expect(there).toBe(false);
    expect(state().findingScale).toBe(false);
    expect(state().song.scale).toBeNull();
  });

  it('finds the scale when it is asked to, and says when it cannot', async () => {
    const app = await sungTune();
    const state = app.tracks;
    state().setScale({ root: 0, mode: 'blues' });
    const [found] = await Promise.all([state().findScale(), app.settle()]);
    expect(found).toBe(true);
    expect(state().song.scale).toEqual({ root: 9, mode: 'minor' });
    expect(app.notice()).toMatch(/in A minor now/);
    state().undo();
    expect(state().song.scale).toEqual({ root: 0, mode: 'blues' });

    const alone = await sung();
    alone.tracks().setTuning(alone.track, { on: false });
    const [none] = await Promise.all([alone.tracks().findScale(alone.track), alone.settle()]);
    expect(none).toBe(false);
    expect(alone.notice()).toMatch(/could not be told.*choose the scale/i);
    const empty = await start();
    expect(await empty.tracks().findScale()).toBe(false);
    expect(empty.notice()).toMatch(/Nothing has been sung/);
  });

  it('opens the notes of a voice, and only of a voice', async () => {
    const app = await sung();
    const state = app.tracks;
    const [clip] = app.clips();
    state().selectClip(null);
    state().selectTrack(null);
    state().openVoice();
    expect(state().voiceClipId).toBeNull();
    expect(app.notice()).toMatch(/Choose a recording/);
    state().openVoice(clip!.id);
    expect(state().voiceClipId).toBe(clip!.id);
    expect(state().selectedClipId).toBe(clip!.id);

    // One thing at a time in that place.
    state().showAutomation('volume');
    expect(state().voiceClipId).toBeNull();
    state().openVoice(clip!.id);
    expect(state().automation).toBeNull();
    state().addTrack('bass');
    state().openNotes();
    const { openClipId } = state();
    expect(openClipId).not.toBeNull();
    expect(state().voiceClipId).toBeNull();
    state().openVoice(openClipId!);
    expect(app.notice()).toMatch(/no voice in it/);
    expect(state().openClipId).toBe(openClipId);
    state().openVoice(clip!.id);
    expect(state().openClipId).toBeNull();

    // It goes with its clip, and with a visit to another room.
    state().selectClip(clip!.id);
    state().deleteSelected();
    expect(state().voiceClipId).toBeNull();
    state().undo();
    state().openVoice(clip!.id);
    state().leave();
    expect(state().voiceClipId).toBeNull();
  });

  it('gives the notes that were sung, and listens once', async () => {
    const app = await sung();
    const { take, track } = app;
    const state = app.tracks;
    state().setTuning(track, { on: false });
    const before = app.held.listened;
    const [first, again] = await Promise.all([
      state().sungNotes(take),
      state().sungNotes(take),
      app.settle(),
    ]);
    expect(first!.notes).toMatchObject([{ startSec: 0.25, lengthSec: 0.5 }]);
    expect(first!.notes[0]!.midi).toBeCloseTo(57);
    expect(first!.pitch.hz).toHaveLength(200);
    expect(again).toBe(first);
    expect(await state().sungNotes(take)).toBe(first);
    expect(app.held.listened).toBe(before + 1);
    expect(await state().sungNotes('nowhere')).toBeNull();
  });

  it('says when a take cannot be listened to', async () => {
    const app = await sung();
    app.tracks().setTuning(app.track, { on: false });
    app.held.deaf = true;
    const [notes] = await Promise.all([app.tracks().sungNotes(app.take), app.settle()]);
    expect(notes).toBeNull();
    expect(app.notice()).toMatch(/could not be listened to.*try again/);
  });
});

describe('automation', () => {
  it('draws on the line being shown, and only then', async () => {
    const app = await start();
    const id = app.tracks().song.tracks[0]!.id;
    const line = () =>
      app.tracks().song.tracks[0]!.automation.volume?.map((p) => [p.beat, p.value]);
    expect(app.tracks().addPoint(id, 4, 0.5)).toBe(false);
    app.tracks().showAutomation('volume');
    expect(app.tracks().addPoint(id, 4, 0.5)).toBe(true);
    const { selectedPoint } = app.tracks();
    app.tracks().movePoint(id, selectedPoint!.pointId, { beat: 6, value: 0.25 });
    expect(line()).toEqual([[6, 0.25]]);
    app.tracks().removePoint();
    expect(line()).toBeUndefined();
    expect(app.tracks().selectedPoint).toBeNull();
    app.tracks().undo();
    expect(line()).toEqual([[6, 0.25]]);
    app.tracks().clearLine(id);
    expect(line()).toBeUndefined();
  });

  it('gives way to the notes of a clip, and closes them', async () => {
    const app = await start();
    app.tracks().addTrack('bass');
    app.tracks().showAutomation('pan');
    app.tracks().openNotes();
    const { openClipId } = app.tracks();
    expect(openClipId).not.toBeNull();
    expect(app.tracks().automation).toBeNull();
    app.tracks().showAutomation('pan');
    expect(app.tracks().openClipId).toBeNull();
    expect(app.tracks().automation).toBe('pan');
    app.tracks().openNotes(openClipId!);
    expect(app.tracks().automation).toBeNull();
  });

  it('does not outlast its song, or a visit to another room', async () => {
    const app = await start();
    const draw = () => {
      app.tracks().showAutomation('volume');
      app.tracks().addPoint(app.tracks().song.tracks[0]!.id, 4, 0.5);
      expect(app.tracks().selectedPoint).not.toBeNull();
    };
    draw();
    await app.tracks().newSong();
    expect(app.tracks()).toMatchObject({ automation: null, selectedPoint: null });
    draw();
    app.tracks().leave();
    expect(app.tracks()).toMatchObject({ automation: null, selectedPoint: null });
  });
});

describe('the song as a file', () => {
  /** What the browser was handed to save. */
  function downloads() {
    const saved: { name: string; blob: Blob }[] = [];
    let last: Blob;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      last = blob as Blob;
      return 'blob:x';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.stubGlobal('document', {
      createElement: () => {
        const link = {
          href: '',
          download: '',
          click: () => saved.push({ name: link.download, blob: last }),
          remove: () => undefined,
        };
        return link;
      },
      body: { appendChild: () => undefined },
    });
    return saved;
  }

  async function sung() {
    const app = await start();
    app.tracks().addTrack();
    app.tracks().toggleArm(app.tracks().song.tracks.at(-1)!.id);
    await app.record(2);
    app.tracks().toggleRecord();
    await app.settle();
    const saved = downloads();
    expect(await app.tracks().saveProject()).toBe(true);
    expect(saved[0]!.name).toBe('My song.spindle');
    expect(app.tracks().exporting).toBe(false);
    return { app, file: new File([saved[0]!.blob], 'My song.spindle') };
  }

  it('goes through its master, and says how loud it is until the next one', async () => {
    const renders: SongRender[] = [];
    let fails = false;
    vi.doMock('@/engine/tracks/render', () => ({
      renderSong: (render: SongRender) => {
        renders.push(render);
        const sound = madeSong(2).map((side) => side.slice());
        const done = fails ? Promise.reject(new Error('no memory')) : Promise.resolve(sound);
        return { done, progress: () => 0, cancel() {} };
      },
    }));
    const app = await start();
    vi.doUnmock('@/engine/tracks/render');
    const saved = downloads();
    const options = { sampleRate: 48000, bits: 16 } as const;
    app.tracks().addLoop(0);
    app.tracks().setMaster({ on: true, gainDb: 6 });
    const exportSong = async () => {
      const done = app.tracks().exportSong(options);
      await app.settle();
      return done;
    };
    expect(await exportSong()).toBe(true);
    expect(saved.map(({ name }) => name)).toEqual(['My song.wav']);
    expect(renders[0]!.limiter).toBe(false);
    const { exported, loudness } = app.tracks();
    expect(exported!.truePeakDb).toBeLessThan(-0.9);
    // The song is still as it was exported, so this is how loud it is.
    expect(loudness).toBe(exported);
    app.tracks().setMaster({ gainDb: 7 });
    expect(app.tracks()).toMatchObject({ loudness: null, exported });
    fails = true;
    expect(await exportSong()).toBe(false);
    expect(app.tracks().exported).toBeNull();
  });

  it('has every voice that fits, and says which one does not', async () => {
    const renders: SongRender[] = [];
    vi.doMock('@/engine/tracks/render', () => ({
      renderSong: (render: SongRender) => {
        renders.push(render);
        const done = Promise.resolve(madeSong(2).map((side) => side.slice()));
        return { done, progress: () => 0, cancel() {} };
      },
    }));
    vi.doMock('@/analysis/voice-work', () => ({
      makeInBackground: (channels: readonly Float32Array[]) => Promise.resolve(channels),
    }));
    const store = new MemoryStore();
    const app = await start(store);
    vi.doUnmock('@/engine/tracks/render');
    vi.doUnmock('@/analysis/voice-work');
    // Twenty-five minutes, which would need fifty more with a voice on either side of it.
    const takes = [
      { id: 'short', name: 'Hook', frames: 4 * RATE },
      { id: 'long', name: 'Jam', frames: 25 * 60 * RATE },
    ].map((take): Take => ({
      ...take,
      ...{ kind: 'recording', sampleRate: RATE, channels: 1, createdAt: 5 },
    }));
    let { tracks } = newSong('Full');
    for (const { id: takeId } of takes) {
      tracks = addAudioTrack(tracks);
      const trackId = tracks.at(-1)!.id;
      const place = { offsetSec: 0, lengthSec: 3, fadeInSec: 0, fadeOutSec: 0 };
      const clip = { id: `clip ${takeId}`, takeId, start: 0, ...place };
      tracks = placeClip(tracks, trackId, clip, { bpm: 120, takes });
      tracks = addBacking(tracks, trackId, 'wide', null);
    }
    for (const take of takes) {
      await store.beginTake(take);
      await store.appendTake(take.id, [new Float32Array(take.frames).fill(0.1)]);
      await store.finishTake(take.id);
    }
    await store.saveSong({ ...newSong('Full'), id: 'full', takes, tracks });
    await app.tracks().openSong('full');
    await app.settle();
    expect(app.notice()).toMatch(/^“Jam” plays as it was recorded: .* memory .*Switch off/);
    const played = () => app.song.score!.events.map((event) => event.bufferId);
    expect(played()).toEqual([expect.stringContaining('short~with'), 'long']);

    const saved = downloads();
    const done = app.tracks().exportSong({ sampleRate: 48000, bits: 16 });
    await app.settle();
    expect(await done).toBe(true);
    expect(saved).toHaveLength(1);
    expect([...renders[0]!.buffers.keys()].sort()).toEqual(['long', played()[0]!].sort());
    expect(app.notice()).toMatch(/^The file is saved\. In it, “Jam” plays as it was recorded/);

    // There is nothing to say when nobody hears it.
    app.tracks().toggleMute(app.tracks().song.tracks.at(-1)!.id);
    const { useBooth } = await import('./booth');
    useBooth.getState().dismissNotice();
    const again = app.tracks().exportSong({ sampleRate: 48000, bits: 16 });
    await app.settle();
    expect(await again).toBe(true);
    expect(app.notice()).toBeNull();
  });

  it('saves everything and opens as a second song with the same sound', async () => {
    const { app, file } = await sung();
    const before = app.tracks().song;
    expect(await app.tracks().openProject(file)).toBe(true);
    const after = app.tracks().song;
    expect(after.id).not.toBe(before.id);
    expect(after.name).toBe('My song 2');
    expect(
      app
        .tracks()
        .songs.map((s) => s.name)
        .sort(),
    ).toEqual(['My song', 'My song 2']);
    expect(app.clips()).toHaveLength(1);
    const take = app.clips()[0]!.takeId;
    expect(take).not.toBe(before.takes[0]!.id);
    const [a, b] = [await app.store.loadTake(before.takes[0]!.id), await app.store.loadTake(take)];
    expect(b).toEqual(a);
    expect(app.tracks().exporting).toBe(false);
  });

  it('says so and changes nothing for a file that is not a song', async () => {
    const { app, file } = await sung();
    const id = app.tracks().song.id;
    const damaged = new File([(await file.arrayBuffer()).slice(0, 500)], 'x.spindle');
    expect(await app.tracks().openProject(damaged)).toBe(false);
    expect(app.notice()).toMatch(/damaged/);
    expect(app.tracks().song.id).toBe(id);
    expect(app.tracks().songs).toHaveLength(1);
  });

  it.each(['appendTake', 'saveSong'] as const)(
    'leaves nothing behind when %s finds the device full',
    async (method) => {
      const { app, file } = await sung();
      const id = app.tracks().song.id;
      const begun = vi.spyOn(app.store, 'beginTake');
      const error = await full();
      const real = app.store[method].bind(app.store) as (...args: unknown[]) => Promise<void>;
      vi.spyOn(app.store, method).mockImplementation(async (...args: unknown[]) => {
        // The open song can still be saved: only what comes from the file does not fit.
        const [first] = args;
        if (typeof first === 'object' && (first as SongDoc).id === id) return real(...args);
        throw error;
      });
      expect(await app.tracks().openProject(file)).toBe(false);
      expect(app.notice()).toMatch(/not enough room/);
      expect(app.tracks().song.id).toBe(id);
      expect(await app.store.songs()).toHaveLength(1);
      expect(await app.store.loadTake(begun.mock.calls[0]![0].id)).toBeNull();
    },
  );

  it('has the whole of a recording that the device had room for only the start of', async () => {
    const app = await start();
    app.tracks().addTrack();
    app.tracks().toggleArm(app.tracks().song.tracks.at(-1)!.id);
    app.tracks().toggleRecord();
    await app.settle();
    // Two seconds of count-in fit, and then nothing does.
    app.hear(2);
    await app.settle();
    vi.spyOn(app.store, 'appendTake').mockRejectedValue(await full());
    app.hear(3);
    await app.settle();
    const [clip] = app.clips();
    const { frames } = app.tracks().song.takes[0]!;
    expect(frames).toBe(5000);
    const saved = downloads();
    expect(await app.tracks().saveProject()).toBe(true);
    const packed = unpackProject(new Uint8Array(await saved[0]!.blob.arrayBuffer()))!;
    expect([...packed.audio.values()][0]!.channels[0]).toHaveLength(frames);
    expect(packed.song.tracks[1]!.clips).toMatchObject([{ lengthSec: clip!.lengthSec }]);
  });

  it('names a recording that cannot be read and saves no file', async () => {
    const app = await start();
    app.tracks().addTrack();
    app.tracks().toggleArm(app.tracks().song.tracks.at(-1)!.id);
    await app.record(2);
    app.tracks().toggleRecord();
    await app.settle();
    const name = app.tracks().song.takes[0]!.name;
    // Another visit, where the take is not in memory and the device has lost it.
    await app.tracks().newSong();
    vi.spyOn(app.store, 'loadTake').mockResolvedValue(null);
    await app.tracks().openSong(app.tracks().songs.find((s) => s.name === 'My song')!.id);
    await app.settle();
    const saved = downloads();
    expect(await app.tracks().saveProject()).toBe(false);
    expect(app.notice()).toContain(name);
    expect(saved).toHaveLength(0);
  });
});

describe('undo of what the whole song shares', () => {
  it('takes back the scale and the space, a step each, and nothing else', async () => {
    const app = await start();
    app.tracks().addTrack();
    const { tracks, space, scale } = app.tracks().song;
    app.tracks().setSpace({ reverb: 'hall' });
    app.tracks().setScale({ root: 2, mode: 'major' });
    app.tracks().undo();
    expect(app.tracks().song).toMatchObject({ scale, space: { ...space, reverb: 'hall' } });
    app.tracks().undo();
    expect(app.tracks().song).toMatchObject({ scale, space, tracks });
    app.tracks().redo();
    app.tracks().redo();
    expect(app.tracks().song.scale).toEqual({ root: 2, mode: 'major' });
    expect(app.tracks().song.space.reverb).toBe('hall');
    expect(app.tracks().canRedo).toBe(false);
  });

  it('is one step for a drag, and none for choosing what is there', async () => {
    const app = await start();
    const { space } = app.tracks().song;
    app.tracks().setSpace({ reverb: space.reverb });
    app.tracks().setScale(null);
    expect(app.tracks().canUndo).toBe(false);
    for (const delayRepeats of [0.4, 0.5, 0.6]) app.tracks().setSpace({ delayRepeats });
    app.tracks().undo();
    expect(app.tracks().song.space).toEqual(space);
    expect(app.tracks().canUndo).toBe(false);
  });
});
