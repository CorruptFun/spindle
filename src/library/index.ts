/**
 * library: the listener's collection, kept on the device.
 *
 * Today: the Studio's songs and their recordings, and the sounds kept for all
 * of them, in IndexedDB (`openSongStore`).
 *
 * Milestone 3: track records, analysis results, cue points and beat grids in
 * IndexedDB; audio in the origin-private file system; crates, search, sorting,
 * play history, and "what goes well next" suggestions from BPM and key.
 *
 * Nothing here talks to a server. The library works offline.
 */
export * from './song-store-types';
export { openSongStore } from './open-store';
