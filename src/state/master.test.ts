import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioEngine } from '@/engine/AudioEngine';
import { madeSong } from '@/engine/master/test-signals';
import { NO_MASTER, type Loudness, type Master } from '@/engine/master/types';
import type { PadSound } from '@/engine/sampler/types';
import type { SongRender } from '@/engine/tracks/render';
import type { FinishedRender } from '@/engine/tracks/render-finished';
import type { SongScore, StripSettings } from '@/engine/tracks/types';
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

/** The pads of a file are being made: how many, how far that is, and what to do about it. */
const pads = {
  toMake: 0,
  progress: 0,
  asked: [] as { rate: number; struck: number[] }[],
  cancelled: 0,
  finish: () => {},
  fail: () => {},
};
const PADS: (PadSound | null)[] = [null];

vi.mock('./pad-sounds', () => ({
  renderPadsAt: (_: unknown, rate: number, struck: ReadonlySet<number>) => {
    pads.asked.push({ rate, struck: [...struck] });
    return {
      toMake: pads.toMake,
      done: new Promise((resolve, reject) => {
        pads.finish = () => resolve(PADS);
        pads.fail = () => reject(new Error('no memory'));
        if (pads.toMake === 0) resolve(PADS);
      }),
      progress: () => pads.progress,
      cancel: () => void (pads.cancelled += 1),
    };
  },
}));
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

const { renderWith, songMaster } = await import('./master');

beforeEach(() => {
  sounding = madeSong(8).map((side) => side.slice());
  renders.length = 0;
  meanwhile = () => {};
  Object.assign(pads, { toMake: 0, progress: 0, asked: [], cancelled: 0 });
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

/** The same song with its last track turned down. */
const quieter = ({ tracks }: SongDoc): SongDoc['tracks'] =>
  tracks.map((track, at) =>
    at === tracks.length - 1 ? { ...track, volume: track.volume / 2 } : track,
  );

function studio(master?: Master) {
  let project: StudioProject = newSong('A song').beat;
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
        score: { hits: [], drumStripId: '' } as unknown as SongScore,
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
      project = { ...project, swing: project.swing + 0.1 };
      it.songChanged();
    },
    cancel: () => {
      token += 1;
      job?.cancel();
      now.exporting = false;
    },
  };
}

describe('the pads of a file', () => {
  const sound = (audible = true): SoundForRender => ({
    song: song(),
    project: {} as StudioProject,
    score: {
      hits: [{ pad: 3 }, { pad: 9 }, { pad: 3 }],
      drumStripId: 'drums',
    } as unknown as SongScore,
    strips: new Map([['drums', { audible } as StripSettings]]),
    buffers: new Map(),
  });
  /** The song itself, half way. */
  const after = () => {
    const asked: FinishedRender[] = [];
    const work = (whole: FinishedRender) => {
      asked.push(whole);
      return { done: Promise.resolve('a file'), progress: () => 0.5, cancel() {} };
    };
    return { asked, work };
  };

  it('are made first, as part of what is shown and what Cancel calls off', async () => {
    const { asked, work } = after();
    pads.toMake = 10;
    const job = renderWith(sound(), 44100, work);
    pads.progress = 0.5;
    const half = job.progress();
    pads.progress = 1;
    const share = job.progress();
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThanOrEqual(0.5);
    expect(half).toBeCloseTo(share / 2);
    expect(asked).toHaveLength(0);
    job.cancel();
    expect(pads.cancelled).toBe(1);
    pads.finish();
    expect(await job.done).toBe('a file');
    expect(asked[0]).toMatchObject({ kit: PADS, sampleRate: 44100 });
    expect(job.progress()).toBeCloseTo(share + (1 - share) / 2);
  });

  it('are only the ones that are heard', async () => {
    const { work } = after();
    await renderWith(sound(), RATE, work).done;
    await renderWith(sound(false), RATE, work).done;
    expect(pads.asked).toEqual([
      { rate: RATE, struck: [3, 9] },
      { rate: RATE, struck: [] },
    ]);
  });

  it('take no part of what is shown when they are there', async () => {
    const { work } = after();
    const job = renderWith(sound(), RATE, work);
    expect(job.progress()).toBe(0);
    await job.done;
    expect(job.progress()).toBe(0.5);
  });

  it('can be called off while the song is measured, and say so when they cannot be made', async () => {
    const { it: master, cancel, notices, now } = studio();
    pads.toMake = 4;
    const measuring = master.measureLoudness();
    await Promise.resolve();
    await Promise.resolve();
    cancel();
    pads.fail();
    expect(await measuring).toBeNull();
    expect(notices).toEqual([]);
    expect(now.exporting).toBe(false);
    const again = master.measureLoudness();
    await new Promise((resolve) => setTimeout(resolve, 0));
    pads.fail();
    expect(await again).toBeNull();
    expect(notices[0]).toMatch(/could not be measured/);
    expect(renders).toHaveLength(0);
  });
});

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
    edit({ tracks: quieter(now.song) });
    expect(now.loudness).toBeNull();

    await master.measureLoudness();
    changeBeat();
    expect(now.loudness).toBeNull();
  });

  it('knows it again once the song is what it was', async () => {
    const { it: master, now, edit } = studio();
    const loudness = await master.matchLoudness(-14);
    const { master: matched, tracks } = now.song;
    edit({ tracks: quieter(now.song) });
    master.chooseMasterStyle('punchy');
    expect(now.loudness).toBeNull();
    // One of the two undone, and then the other.
    edit({ master: matched });
    expect(now.loudness).toBeNull();
    edit({ tracks });
    expect(now.loudness).toBe(loudness);
    // Read again from the device it is another object, and the same song.
    edit(JSON.parse(JSON.stringify(now.song)) as SongDoc);
    expect(now.loudness).toBe(loudness);
  });

  it('goes back from one match to the one before it', async () => {
    const { it: master, now, edit } = studio();
    const soft = await master.matchLoudness(-20);
    const { master: before } = now.song;
    const loud = await master.matchLoudness(-14);
    const { master: after } = now.song;
    edit({ master: before });
    expect(now.loudness).toBe(soft);
    edit({ master: after });
    expect(now.loudness).toBe(loud);
  });

  it('keeps the reading a match came to when the same song is exported', async () => {
    const { it: master, now } = studio();
    const loudness = await master.matchLoudness(-14);
    const sound = { song: now.song, project: newSong('A song').beat } as SoundForRender;
    expect(master.measuredAs({ ...loudness! }, sound)).toBe(loudness);
    expect(now.loudness).toBe(loudness);
  });

  it('does not say how loud a song is that is not this one any more', async () => {
    const { it: master, now, edit, notices } = studio();
    meanwhile = () => edit({ tracks: quieter(now.song) });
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
