import { describe, expect, it } from 'vitest';
import { finishSong } from '../master/finish-work';
import { measure } from '../master/loudness';
import { differing, madeSong } from '../master/test-signals';
import { NO_MASTER, type Master } from '../master/types';
import type { RenderingSong, SongRender } from './render';
import { renderFinished } from './render-finished';

const RATE = 48000;
const ON: Master = { ...NO_MASTER, on: true, gainDb: 6 };
const SONG = { sampleRate: RATE } as Omit<SongRender, 'limiter'>;

/** A render that is over when the test says so. */
function fakeRender(channels: Float32Array<ArrayBuffer>[] = madeSong(3).map((s) => s.slice())) {
  const seen: SongRender[] = [];
  let share = 0;
  let cancelled = false;
  let finish = () => {};
  const done = new Promise<Float32Array<ArrayBuffer>[]>((resolve) => {
    finish = () => resolve(cancelled ? [new Float32Array(0), new Float32Array(0)] : channels);
  });
  const render = (song: SongRender): RenderingSong => {
    seen.push(song);
    return { done, progress: () => share, cancel: () => void (cancelled = true) };
  };
  return {
    render,
    seen,
    finish: () => finish(),
    at: (to: number) => void (share = to),
    cancelled: () => cancelled,
  };
}

describe('the song as a finished file', () => {
  it('goes through its master in place of the limiter of the mixer', async () => {
    const plain = madeSong(3);
    const fake = fakeRender();
    const job = renderFinished({ ...SONG, master: ON }, fake.render);
    fake.finish();
    const { channels, loudness } = await job.done;
    expect(fake.seen[0]!.limiter).toBe(false);
    const wanted = await finishSong(
      plain.map((s) => s.slice()),
      RATE,
      ON,
    ).done;
    expect(differing(channels[0]!, wanted.channels[0]!)).toBe(0);
    expect(loudness).toEqual(wanted.loudness);
  });

  it('is as it always was with the master off, and measured', async () => {
    const plain = madeSong(3);
    const fake = fakeRender();
    const job = renderFinished({ ...SONG, master: { ...ON, on: false } }, fake.render);
    fake.finish();
    const { channels, loudness } = await job.done;
    expect(fake.seen[0]!.limiter).toBe(true);
    expect(differing(channels[0]!, plain[0])).toBe(0);
    expect(loudness.integrated).toBeCloseTo(measure(plain, RATE).integrated, 6);
  });

  it('counts both halves of the work in how far it is', async () => {
    const fake = fakeRender(madeSong(12).map((s) => s.slice()));
    const job = renderFinished({ ...SONG, master: ON }, fake.render);
    const seen = [job.progress()];
    fake.at(0.5);
    seen.push(job.progress());
    fake.at(1);
    seen.push(job.progress());
    expect(seen[2]).toBeLessThan(1);
    fake.finish();
    const timer = setInterval(() => seen.push(job.progress()), 5);
    await job.done;
    clearInterval(timer);
    seen.push(job.progress());
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect([seen[0], seen.at(-1)]).toEqual([0, 1]);
    expect(seen.length).toBeGreaterThan(5);
  });

  it('can be called off in either half', async () => {
    const early = fakeRender();
    const job = renderFinished({ ...SONG, master: ON }, early.render);
    job.cancel();
    expect(early.cancelled()).toBe(true);
    early.finish();
    await job.done;

    const late = fakeRender(madeSong(30).map((s) => s.slice()));
    const other = renderFinished({ ...SONG, master: ON }, late.render);
    late.finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    other.cancel();
    await other.done;
    expect(other.progress()).toBeLessThan(1);
  });
});
