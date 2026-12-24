import { describe, expect, it } from 'vitest';
import type { SongRender } from '@/engine/tracks/render';
import type { SongScore, StripSettings } from '@/engine/tracks/types';
import { readZip } from '@/lib/zip';
import { decodeWav } from '@/lib/wav';
import { addAudioTrack, newSong, type Tracks } from '@/studio/tracks';
import { fileName, renderStems, stemTracks } from './song-files';

const score = (over: Partial<SongScore> = {}): SongScore => ({
  events: [],
  hits: [],
  drumStripId: '',
  instruments: new Map(),
  notes: [],
  rides: new Map(),
  secPerBeat: 0.5,
  endSec: 1,
  beatsPerBar: 4,
  ...over,
});

/** Three tracks, with sound in the first two. */
function three(): { tracks: Tracks; score: SongScore } {
  let tracks = newSong('s').tracks;
  while (tracks.length < 3) tracks = addAudioTrack(tracks);
  const [drums, other] = tracks;
  const event = { stripId: other!.id } as SongScore['events'][number];
  const hit = {} as SongScore['hits'][number];
  return { tracks, score: score({ drumStripId: drums!.id, hits: [hit], events: [event] }) };
}

describe('file names', () => {
  it('replaces what file systems refuse', () => {
    expect(fileName('a/b\\c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j');
    expect(fileName('  ..hidden. ')).toBe('hidden');
    expect(fileName('\u0001')).toBe('-');
    expect(fileName('...')).toBe('Song');
    expect(fileName('CON')).toBe('CON_');
    expect(fileName('x'.repeat(300)).length).toBe(80);
  });
});

describe('tracks that get a file', () => {
  it('are the heard ones with something in them', () => {
    const { tracks, score } = three();
    expect(stemTracks(tracks, score).map((t) => t.id)).toEqual([tracks[0]!.id, tracks[1]!.id]);
    const muted = tracks.map((t, i) => (i === 0 ? { ...t, muted: true } : t));
    expect(stemTracks(muted, score).map((t) => t.id)).toEqual([tracks[1]!.id]);
    const soloed = tracks.map((t, i) => (i === 2 ? { ...t, soloed: true } : t));
    expect(stemTracks(soloed, score)).toEqual([]);
  });
});

function renderer(fail = false) {
  const asked: SongRender[] = [];
  let cancelled = 0;
  const render = (song: SongRender) => {
    asked.push(song);
    const level = asked.length / 4;
    return {
      done: fail
        ? Promise.reject(new Error('no memory'))
        : Promise.resolve([new Float32Array(10).fill(level), new Float32Array(10).fill(-level)]),
      progress: () => 0.5,
      cancel: () => void (cancelled += 1),
    };
  };
  return { render, asked, cancelled: () => cancelled };
}

const stemsOf = (render: ReturnType<typeof renderer>['render']) => {
  const { tracks, score: all } = three();
  const rides = new Map([[tracks[1]!.id, { reverb: [{ atSec: 0, value: 1 }] }]]);
  const strips = new Map<string, StripSettings>();
  return {
    tracks,
    job: renderStems(
      {
        tracks: stemTracks(tracks, all),
        score: { ...all, rides },
        strips,
        space: newSong('s').space,
        buffers: new Map(),
        kit: [],
        sampleRate: 48000,
      },
      render,
    ),
    rides,
    strips,
  };
};

describe('each track on its own', () => {
  it('makes a float WAV for each, without the limiter, all with the same length of tail', async () => {
    const fake = renderer();
    const { job, tracks, rides, strips } = stemsOf(fake.render);
    const zip = readZip(new Uint8Array(await (await job.done).arrayBuffer()))!;
    expect([...zip.keys()]).toEqual([`01 ${tracks[0]!.name}.wav`, `02 ${tracks[1]!.name}.wav`]);
    const second = decodeWav(zip.get(`02 ${tracks[1]!.name}.wav`)!)!;
    expect(second.channels[0]![0]).toBe(0.5);
    expect(second.sampleRate).toBe(48000);
    for (const song of fake.asked) {
      expect(song.limiter).toBe(false);
      // Every strip and every line, so that each file is as long as the others.
      expect(song.strips).toBe(strips);
      expect(song.score.rides).toBe(rides);
    }
    expect(fake.asked.map((song) => song.score.hits.length)).toEqual([1, 0]);
    expect(fake.asked.map((song) => song.score.events.length)).toEqual([0, 1]);
    expect(job.progress()).toBe(1);
  });

  it('stops when cancelled, and renders nothing further', async () => {
    const fake = renderer();
    const { job } = stemsOf(fake.render);
    job.cancel();
    await job.done.catch(() => undefined);
    expect(fake.asked).toHaveLength(1);
    expect(fake.cancelled()).toBe(1);
  });

  it('passes a failure on', async () => {
    const { job } = stemsOf(renderer(true).render);
    await expect(job.done).rejects.toThrow('no memory');
  });
});
