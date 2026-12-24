import { describe, expect, it, vi } from 'vitest';
import { Finisher, GainFinder } from './finish';
import { finishSong, matchSong } from './finish-work';
import { measure } from './loudness';
import { MasterChain, masterDelayFrames } from './MasterChain';
import { differing, join, madeSong, noise, sine } from './test-signals';
import { MASTER_RANGE, NO_MASTER, type Master } from './types';

// Whole songs are worked on here, which takes a slow machine a while.
vi.setConfig({ testTimeout: 30_000 });

const RATE = 48000;
const ON: Master = { ...NO_MASTER, on: true };
const BUSY: Master = {
  ...ON,
  bands: { ...ON.bands, on: true },
  compressor: { ...ON.compressor, on: true },
  gainDb: 8,
};

/** What is heard live: the chain in the browser's blocks, its delay taken off. */
function live([left, right]: readonly [Float32Array, Float32Array], settings: Master) {
  const chain = new MasterChain(RATE, settings);
  const delay = masterDelayFrames(RATE);
  const out = [left, right].map((side) => join(side, new Float32Array(delay)));
  for (let at = 0; at < out[0]!.length; at += 128) {
    const [l, r] = out.map((side) => side.subarray(at, at + 128));
    chain.run(l!, r!, l!.length);
  }
  return out.map((side) => side.slice(delay));
}

const copies = (channels: readonly Float32Array[]) => channels.map((side) => side.slice());

describe('finishing a song', () => {
  it('gives what is heard, sample for sample, as long as it was and with no delay', async () => {
    const song = madeSong(7);
    const { channels, loudness } = await finishSong(copies(song), RATE, BUSY).done;
    const heard = live(song, BUSY);
    expect(channels.map((side) => side.length)).toEqual([song[0].length, song[0].length]);
    expect(differing(channels[0]!, heard[0]!)).toBe(0);
    expect(differing(channels[1]!, heard[1]!)).toBe(0);
    const measured = measure(channels, RATE);
    expect(loudness.integrated).toBeCloseTo(measured.integrated, 6);
    expect(loudness.range).toBeCloseTo(measured.range, 6);
    expect(loudness.truePeakDb).toBeCloseTo(measured.truePeakDb, 6);
  });

  it('only measures when there is no master', async () => {
    const song = madeSong(3);
    for (const master of [null, NO_MASTER]) {
      const { channels, loudness } = await finishSong(copies(song), RATE, master).done;
      expect(differing(channels[0]!, song[0])).toBe(0);
      expect(loudness.integrated).toBeCloseTo(measure(song, RATE).integrated, 6);
    }
  });

  it('works on a song that is no longer than its delay, or not there at all', async () => {
    for (const frames of [0, 1, 100, 192, 193]) {
      const song = [noise(0.2, frames), noise(0.2, frames, 2)] as const;
      const { channels } = await finishSong(copies(song), RATE, ON).done;
      expect(differing(channels[0]!, song[0])).toBe(0);
      expect(differing(channels[1]!, song[1])).toBe(0);
    }
  });

  it('says how far it is, and can be called off', async () => {
    const job = finishSong(copies(madeSong(20)), RATE, BUSY);
    expect(job.progress()).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const then = job.progress();
    expect(then).toBeGreaterThan(0);
    job.cancel();
    await job.done;
    expect(job.progress()).toBeLessThan(1);
    const whole = finishSong(copies(madeSong(1)), RATE, BUSY);
    await whole.done;
    expect(whole.progress()).toBe(1);
  });

  it('does not depend on where the song is cut for the work', () => {
    const [left, right] = madeSong(2);
    const make = (size: number) => {
      const finisher = new Finisher(RATE, BUSY);
      const parts: Float32Array[] = [];
      for (let at = 0; at < left.length; at += size) {
        parts.push(finisher.push(left.slice(at, at + size), right.slice(at, at + size))[0]);
      }
      return join(...parts, finisher.end().left);
    };
    expect(differing(make(48000), make(256))).toBe(0);
  });
});

describe('matching a loudness', () => {
  const songs = {
    'a song': [madeSong(8), -9],
    'a soft one': [madeSong(8, RATE, 0.15), -12],
    'a tone': [[sine(300, -20, 6), sine(300, -20, 6)], -9],
  } as const;
  it.each(Object.entries(songs))(
    'finds the gain for %s, within 0.3 LU',
    async (_, [song, most]) => {
      for (const [master, lufs] of [
        [ON, most],
        [{ ...BUSY, gainDb: -3 }, -14],
      ] as const) {
        const found = await matchSong(copies(song), RATE, master, lufs).done;
        expect(found).not.toBeNull();
        expect(Math.abs(found!.loudness.integrated - lufs)).toBeLessThan(0.3);
        expect(found!.gainDb).toBeCloseTo(Number(found!.gainDb.toFixed(1)), 9);
        // And that is what the file then is.
        const settings = { ...master, gainDb: found!.gainDb };
        const { loudness } = await finishSong(copies(song), RATE, settings).done;
        expect(loudness.integrated).toBeCloseTo(found!.loudness.integrated, 1);
        expect(loudness.truePeakDb).toBeLessThan(-0.95);
      }
    },
  );

  it('gets as close as it can', async () => {
    const { min, max } = MASTER_RANGE.gainDb;
    const faint = madeSong(6, RATE, 0.01);
    const most = await matchSong(copies(faint), RATE, ON, -14).done;
    expect(most!.gainDb).toBe(max);
    expect(most!.loudness.integrated).toBeCloseTo(measure(faint, RATE).integrated + max, 1);
    const roar = [noise(0.99, RATE * 3), noise(0.99, RATE * 3, 2)];
    expect((await matchSong(copies(roar), RATE, ON, -30).done)!.gainDb).toBe(min);
  });

  it('stops where more would only crush the song', async () => {
    // Its peaks at the ceiling, a tone can be no louder than this.
    const tone = [sine(300, -20, 5), sine(300, -20, 5)];
    const found = await matchSong(tone, RATE, ON, 0).done;
    expect(found!.loudness.integrated).toBeGreaterThan(-3);
    expect(found!.gainDb).toBeLessThan(22);
  });

  it('has no answer for silence', async () => {
    const nothing = new Float32Array(RATE);
    expect(await matchSong([nothing, nothing.slice()], RATE, ON, -14).done).toBeNull();
  });

  it('needs only a few goes', () => {
    const finder = new GainFinder(RATE, BUSY, -9);
    const [left, right] = madeSong(8);
    for (let at = 0; at < left.length; at += 48000) {
      finder.push(left.slice(at, at + 48000), right.slice(at, at + 48000));
    }
    let share = 0;
    for (const next of finder.find()) {
      expect(next).toBeGreaterThanOrEqual(share);
      expect(next).toBeLessThanOrEqual(1);
      share = next;
    }
    expect(finder.goes).toBeLessThanOrEqual(6);
    expect(Math.abs(finder.found!.loudness.integrated + 9)).toBeLessThan(0.3);
  });
});
