import { IndexedStore } from './indexed-store';
import { MemoryStore } from './memory-store';
import { OldCopyError, type SongStore } from './song-store-types';

/**
 * The songs on this device. When it will not keep any, a store that lasts until
 * the app is closed. Rejects with OldCopyError when they are there, but another
 * tab would have to be closed first: that has to be said.
 */
export async function openSongStore(): Promise<SongStore> {
  try {
    // Only touching `indexedDB` can throw, where the browser is set to block all storage.
    if (globalThis.indexedDB) return await IndexedStore.open();
  } catch (error) {
    if (error instanceof OldCopyError) throw error;
    console.warn('Songs cannot be kept on this device:', error);
  }
  return new MemoryStore();
}
