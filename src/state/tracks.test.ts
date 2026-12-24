import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import { LIMITER_DELAY_SEC } from '@/engine/mixer/mix-law';
import type { CaptureChunk, MicrophoneControl } from '@/engine/recorder/types';
import type { SongScore } from '@/engine/tracks/types';
import { MemoryStore } from '@/library/memory-store';
import { defaultProject, serializeProject } from '@/studio';
import type { AudioClip, SongDoc } from '@/studio/tracks';

const RATE = 1000;
const ROUND_TRIP = 0.1;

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

/** A fresh app on the same device: new stores, whatever was in storage still there. */
async function start(store: MemoryStore = new MemoryStore()) {
  vi.resetModules();
  const { useTracks, attachTracks, loadSongs } = await import('./tracks');
  const { useStudio } = await import('./studio');
  const { useBooth } = await import('./booth');

  const context = {
    currentTime: 100,
    sampleRate: RATE,
    state: 'running',
    addEventListener() {},
  };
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
  };
  const microphone = {
    isOpen: false,
    deviceId: 'mic',
    problem: null as Error | null,
    onLost: null as (() => void) | null,
    open: async () => {
      if (microphone.problem) throw microphone.problem;
      microphone.isOpen = true;
    },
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
    const future = { ...app.tracks().song, id: 'future', version: 4 } as unknown as SongDoc;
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
    expect(again.tracks().unfinished).toHaveLength(0);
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
