import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import { madeSong } from '@/engine/master/test-signals';
import { NO_MASTER, type Loudness, type Master } from '@/engine/master/types';
import type { SongRender } from '@/engine/tracks/render';
import type { SongScore } from '@/engine/tracks/types';
import type { StudioProject } from '@/studio';
import { addNoteTrack, addNoteClip, newSong, type SongDoc } from '@/studio/tracks';
import type { Job, SoundForRender } from './song-files';

// Whole songs are worked on here, which takes a slow machine a while.
vi.setConfig({ testTimeout: 30_000 });

const RATE = 48000;
/** What the song comes out as, before its master. */
let sounding: Float32Array<ArrayBuffer>[] = [];
const renders: SongRender[] = [];
/** Called while the song is being rendered. */
let meanwhile = () => {};

vi.mock('./pad-sounds', () => ({ renderPadsAt: () => [] }));
vi.mock('@/engine/tracks/render', () => ({
  renderSong: (song: SongRender) => {
    renders.push(song);
    return {
      done: Promise.resolve().then(() => {
        meanwhile();
        return sounding.map((side) => side.slice());
      }),
      progress: () => 0,
      cancel() {},
    };
  },
}));

const { songMaster } = await import('./master');

beforeEach(() => {
  sounding = madeSong(8).map((side) => side.slice());
  renders.length = 0;
  meanwhile = () => {};
});

function song(master: Master = NO_MASTER): SongDoc {
  const tracks = addNoteTrack(newSong('A song').tracks);
  const context = { bpm: 120, takes: [] } as never;
  const track = tracks.at(-1)!;
  return {
    ...newSong('A song'),
    tracks: addNoteClip(tracks, track.id, 0, 4, context, 'c'),
    master,
  };
}

function studio(master?: Master) {
  let project = { bpm: 120 } as StudioProject;
  const now = {
    song: song(master),
    loudness: null as Loudness | null,
    exporting: false,
    recording: false,
  };
  const notices: string[] = [];
  const steps: (string | null)[] = [];
  let token = 0;
  let job: Job<unknown> | null = null;
  const it = songMaster({
    engine: () => ({ context: { sampleRate: RATE }, song: {} }) as unknown as AudioEngine,
    song: () => now.song,
    beat: () => project,
    notify: (message) => void notices.push(message),
    recording: () => now.recording,
    free: () => !now.exporting && !now.recording,
    change: (to, run) => {
      steps.push(run);
      now.song = { ...now.song, master: to };
      it.songChanged();
    },
    show: (loudness) => void (now.loudness = loudness),
    begin: () => {
      const mine = (token += 1);
      now.exporting = true;
      return () => mine === token;
    },
    end: (wanted) => {
      if (wanted()) now.exporting = false;
    },
    follow: (next) => {
      job = next;
      return next.done;
    },
    soundForRender: () =>
      Promise.resolve({
        song: now.song,
        project,
        score: {} as SongScore,
        strips: new Map(),
        buffers: new Map(),
      } satisfies SoundForRender),
  });
  return {
    it,
    now,
    notices,
    steps,
    edit: (change: Partial<SongDoc>) => {
      now.song = { ...now.song, ...change };
      it.songChanged();
    },
    changeBeat: () => {
      project = { ...project };
      it.songChanged();
    },
    cancel: () => {
      token += 1;
      job?.cancel();
      now.exporting = false;
    },
  };
}

describe('turning the master', () => {
  it('makes one step of a knob that is dragged, and one of every switch', () => {
    const { it: master, steps, now } = studio();
    for (const gainDb of [1, 2, 3]) master.setMaster({ gainDb });
    master.setMaster({ eq: { lowDb: 2 } });
    master.setMaster({ on: true });
    master.setMaster({ gainDb: 3 });
    expect(now.song.master).toMatchObject({ on: true, gainDb: 3, eq: { lowDb: 2 } });
    // The last one changed nothing.
    expect(steps).toHaveLength(5);
    expect(new Set(steps.slice(0, 3)).size).toBe(1);
    expect(steps[3]).not.toBe(steps[0]);
    expect(steps[4]).toBeNull();
  });

  it('chooses a style in one step', () => {
    const { it: master, steps, now } = studio({ ...NO_MASTER, gainDb: 4 });
    master.chooseMasterStyle('warm');
    expect(now.song.master).toMatchObject({ on: true, gainDb: 4, eq: { on: true } });
    expect(steps).toEqual([null]);
    master.chooseMasterStyle('no such style');
    expect(steps).toHaveLength(1);
  });

  it('says that a switch waits for the recording to be over', () => {
    const { it: master, notices, now } = studio();
    now.recording = true;
    master.setMaster({ gainDb: 2 });
    expect(notices).toEqual([]);
    master.setMaster({ on: true });
    expect(notices).toEqual(['The master is switched on as soon as the recording is over.']);
  });
});

describe('measuring', () => {
  it('knows how loud the song is until it changes', async () => {
    const { it: master, now, edit, changeBeat } = studio();
    const loudness = await master.measureLoudness();
    expect(loudness!.integrated).toBeLessThan(-10);
    expect(renders[0]!.limiter).toBe(true);
    expect(now.exporting).toBe(false);

    edit({ name: 'Another name' });
    expect(now.loudness).toBe(loudness);
    master.setMaster({ width: 1.5 });
    expect(now.loudness).toBeNull();

    await master.measureLoudness();
    expect(now.loudness).not.toBeNull();
    edit({ tracks: [...now.song.tracks] });
    expect(now.loudness).toBeNull();

    await master.measureLoudness();
    changeBeat();
    expect(now.loudness).toBeNull();
  });

  it('does not say how loud a song is that is not this one any more', async () => {
    const { it: master, now, edit, notices } = studio();
    meanwhile = () => edit({ tracks: [...now.song.tracks] });
    expect(await master.measureLoudness()).toBeNull();
    expect(now.loudness).toBeNull();
    expect(notices[0]).toMatch(/changed.*Measure it again/);
  });

  it('is not begun while recording or exporting, nor for an empty song', async () => {
    const { it: master, now, notices, edit } = studio();
    now.recording = true;
    expect(await master.measureLoudness()).toBeNull();
    now.recording = false;
    now.exporting = true;
    expect(await master.matchLoudness(-14)).toBeNull();
    now.exporting = false;
    edit({ tracks: newSong('s').tracks.map((track) => ({ ...track, clips: [] })) as never });
    expect(await master.measureLoudness()).toBeNull();
    expect(renders).toHaveLength(0);
    expect(notices).toEqual(['There is nothing in the song to measure yet.']);
  });

  it('can be called off, and says nothing then', async () => {
    const { it: master, cancel, notices, now } = studio();
    sounding = madeSong(40).map((side) => side.slice());
    const measuring = master.matchLoudness(-9);
    await new Promise((resolve) => setTimeout(resolve, 30));
    cancel();
    expect(await measuring).toBeNull();
    expect(notices).toEqual([]);
    expect(now.song.master).toBe(NO_MASTER);
  });

  it('says so when it cannot be done', async () => {
    const { it: master, notices } = studio();
    meanwhile = () => {
      throw new Error('no memory');
    };
    expect(await master.measureLoudness()).toBeNull();
    expect(notices[0]).toMatch(/could not be measured/);
  });
});

describe('matching', () => {
  it('switches the master on and turns it until the song is as loud as asked', async () => {
    const { it: master, now, notices, steps } = studio();
    const loudness = await master.matchLoudness(-14);
    expect(renders[0]!.limiter).toBe(false);
    expect(Math.abs(loudness!.integrated + 14)).toBeLessThan(0.3);
    expect(now.song.master).toMatchObject({ on: true });
    expect(now.loudness).toBe(loudness);
    expect(steps).toEqual([null]);
    expect(notices).toEqual([]);
    // The same again, as an export would have it.
    const measured = await master.measureLoudness();
    expect(measured!.integrated).toBeCloseTo(loudness!.integrated, 2);
    // It is there already, so there is nothing to undo.
    await master.matchLoudness(-14);
    expect(steps).toHaveLength(1);
    expect(now.loudness).not.toBeNull();
  });

  it('says how close it gets when it does not get there', async () => {
    const faint = studio();
    sounding = madeSong(6, RATE, 0.02).map((side) => side.slice());
    const loudness = await faint.it.matchLoudness(-9);
    expect(faint.now.song.master.gainDb).toBe(24);
    expect(faint.now.loudness).toBe(loudness);
    expect(faint.notices[0]).toMatch(
      /^The song is at −\d+\.\d LUFS now, as loud as .* Turn its tracks up to get it to −9 LUFS\.$/,
    );
    const roaring = studio();
    sounding = madeSong(6, RATE, 1).map((side) => side.map((x) => x * 8));
    await roaring.it.matchLoudness(-20);
    expect(roaring.now.song.master.gainDb).toBe(-12);
    expect(roaring.notices[0]).toMatch(
      /as soft as .* Turn its tracks down to get it to −20 LUFS\.$/,
    );
  });

  it('leaves a song alone that was changed meanwhile', async () => {
    const { it: master, now, notices } = studio();
    meanwhile = () => master.setMaster({ width: 0.5 });
    expect(await master.matchLoudness(-14)).toBeNull();
    expect(now.song.master).toEqual({ ...NO_MASTER, width: 0.5 });
    expect(notices[0]).toMatch(/changed.*Choose the loudness again/);
  });

  it('has nothing to go by in silence', async () => {
    const { it: master, now, notices } = studio();
    sounding = [new Float32Array(RATE), new Float32Array(RATE)];
    expect(await master.matchLoudness(-14)).toBeNull();
    expect(now.song.master).toBe(NO_MASTER);
    expect(await master.measureLoudness()).toBeNull();
    expect(notices[0]).toMatch(/Nothing can be heard/);
    expect(notices).toHaveLength(2);
  });
});
