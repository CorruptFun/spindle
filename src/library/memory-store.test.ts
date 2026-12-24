import { describe, expect, it } from 'vitest';
import type { SongDoc, Take } from '@/studio/tracks/types';
import { PLAIN_PAD } from '@/studio/types';
import { MemoryStore } from './memory-store';
import type { KeptSound } from './song-store-types';

const take = (id: string, channels: 1 | 2 = 1): Take => ({
  id,
  name: id,
  kind: 'recording',
  sampleRate: 48000,
  frames: 0,
  channels,
  createdAt: 1,
});

/** Only what a store looks at. */
const song = (id: string, takes: string[], updatedAt = 1) =>
  ({
    version: 1,
    id,
    name: `Song ${id}`,
    updatedAt,
    takes: takes.map((t) => take(t)),
  }) as unknown as SongDoc;

const sound = (id: string, createdAt: number, channels: 1 | 2 = 1): KeptSound => {
  const { semitones, level, mode, reverse, fitBeats, group } = PLAIN_PAD;
  return {
    id,
    name: id,
    kind: 'recording',
    sampleRate: 48000,
    frames: 3,
    channels,
    createdAt,
    startSec: 0,
    lengthSec: 3 / 48000,
    settings: { semitones, level, mode, reverse, fitBeats, group },
  };
};

async function record(store: MemoryStore, id: string): Promise<void> {
  await store.beginTake(take(id));
  await store.appendTake(id, [Float32Array.of(1, 2)]);
}

describe('MemoryStore', () => {
  it('says that it does not last', () => {
    expect(new MemoryStore().lasting).toBe(false);
  });

  it('lists songs newest first, and gives them back', async () => {
    const store = new MemoryStore();
    await store.saveSong(song('a', [], 1));
    await store.saveSong(song('b', [], 3));
    await store.saveSong(song('c', [], 2));
    expect((await store.songs()).map((s) => s.id)).toEqual(['b', 'c', 'a']);
    expect(await store.loadSong('a')).toEqual(song('a', [], 1));
    expect(await store.loadSong('x')).toBeNull();
  });

  it('joins a take from its pieces, and keeps its own copy of them', async () => {
    const store = new MemoryStore();
    await store.beginTake(take('t', 2));
    const left = Float32Array.of(1, 2);
    await store.appendTake('t', [left, Float32Array.of(5, 6)]);
    left.fill(0);
    await store.appendTake('t', [Float32Array.of(3), Float32Array.of(7)]);
    expect(await store.loadTake('t')).toEqual({
      sampleRate: 48000,
      channels: [Float32Array.of(1, 2, 3), Float32Array.of(5, 6, 7)],
    });
    expect(await store.loadTake('x')).toBeNull();
  });

  it('refuses pieces that do not fit, takes it does not know, and a second take by the same name', async () => {
    const store = new MemoryStore();
    await store.beginTake(take('t', 2));
    await expect(store.appendTake('t', [Float32Array.of(1)])).rejects.toThrow(RangeError);
    await expect(
      store.appendTake('t', [Float32Array.of(1), Float32Array.of(1, 2)]),
    ).rejects.toThrow(RangeError);
    await expect(store.appendTake('x', [Float32Array.of(1)])).rejects.toThrow();
    await expect(store.beginTake(take('t'))).rejects.toThrow();
  });

  it('erases audio only when no song lists it', async () => {
    const store = new MemoryStore();
    await record(store, 't');
    await store.saveSong(song('a', ['t']));
    await store.finishTake('t');
    await store.saveSong(song('b', ['t']));

    await store.saveSong(song('a', []));
    expect(await store.loadTake('t')).not.toBeNull();
    await store.discardTake('t');
    expect(await store.loadTake('t')).not.toBeNull();
    await store.deleteSong('b');
    expect(await store.loadTake('t')).toBeNull();
  });

  it('never erases an unfinished take because of a song', async () => {
    const store = new MemoryStore();
    await record(store, 't');
    await store.saveSong(song('a', ['t']));
    await store.deleteSong('a');
    expect(await store.loadTake('t')).not.toBeNull();
    await store.discardTake('t');
    expect(await store.loadTake('t')).toBeNull();
  });

  it('keeps sounds apart from songs, newest first', async () => {
    const store = new MemoryStore();
    const left = Float32Array.of(1, 2, 3);
    await store.keepSound(sound('old', 1), [left]);
    left.fill(0);
    await store.keepSound(sound('new', 2, 2), [Float32Array.of(4, 5, 6), Float32Array.of(7, 8, 9)]);
    expect((await store.sounds()).map(({ id }) => id)).toEqual(['new', 'old']);
    expect(await store.loadSound('old')).toEqual({
      sampleRate: 48000,
      channels: [Float32Array.of(1, 2, 3)],
    });
    expect((await store.loadSound('new'))!.channels).toHaveLength(2);
    expect(await store.loadSound('x')).toBeNull();
    // They are neither songs nor takes.
    expect(await store.songs()).toEqual([]);
    expect(await store.loadTake('old')).toBeNull();
    await store.discardTake('old');
    expect(await store.loadSound('old')).not.toBeNull();
  });

  it('renames and deletes a sound, and does not mind one that is gone', async () => {
    const store = new MemoryStore();
    await store.keepSound(sound('s', 1), [Float32Array.of(1, 2, 3)]);
    await store.renameSound('s', 'Door');
    expect(await store.sounds()).toEqual([{ ...sound('s', 1), name: 'Door' }]);
    await store.deleteSound('s');
    expect(await store.sounds()).toEqual([]);
    expect(await store.loadSound('s')).toBeNull();
    await store.deleteSound('s');
    await store.renameSound('s', 'Again');
    expect(await store.sounds()).toEqual([]);
  });

  it('refuses a sound whose audio is not what it says, or that is there already', async () => {
    const store = new MemoryStore();
    const kept = sound('s', 1);
    await expect(store.keepSound(kept, [Float32Array.of(1)])).rejects.toThrow(RangeError);
    await expect(store.keepSound(sound('s', 1, 2), [Float32Array.of(1, 2, 3)])).rejects.toThrow(
      RangeError,
    );
    expect(await store.sounds()).toEqual([]);
    await store.keepSound(kept, [Float32Array.of(1, 2, 3)]);
    await expect(store.keepSound(kept, [Float32Array.of(1, 2, 3)])).rejects.toThrow();
  });

  it('has nothing to recover', async () => {
    const store = new MemoryStore();
    await store.beginTake(take('t'), { songId: 'a', trackId: 'x', startBeat: 0, offsetSec: 0 });
    expect(await store.unfinishedTakes()).toEqual([]);
  });
});
