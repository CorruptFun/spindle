import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore } from './memory-store';
import { openSongStore } from './open-store';
import { OldCopyError } from './song-store-types';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('openSongStore', () => {
  it('falls back to memory where there is no IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await openSongStore()).toBeInstanceOf(MemoryStore);
  });

  it('falls back to memory when the database will not open', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('indexedDB', {
      open() {
        const request = { error: new DOMException('no', 'InvalidStateError'), onerror: () => {} };
        queueMicrotask(() => request.onerror());
        return request;
      },
    });
    expect(await openSongStore()).toBeInstanceOf(MemoryStore);
  });

  it('says so when an older copy of the app will not let go of the songs', async () => {
    vi.useFakeTimers();
    const request = { onblocked: () => {} };
    vi.stubGlobal('indexedDB', { open: () => request });
    const opening = openSongStore();
    const refused = expect(opening).rejects.toBeInstanceOf(OldCopyError);
    await vi.advanceTimersByTimeAsync(1000);
    request.onblocked();
    // Well before a database that does not answer at all is given up.
    await vi.advanceTimersByTimeAsync(3000);
    await refused;
    vi.useRealTimers();
  });

  it('falls back to memory when opening never answers', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers();
    vi.stubGlobal('indexedDB', { open: () => ({}) });
    const opening = openSongStore();
    await vi.runAllTimersAsync();
    expect(await opening).toBeInstanceOf(MemoryStore);
    vi.useRealTimers();
  });
});
