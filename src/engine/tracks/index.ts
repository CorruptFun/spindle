/**
 * engine/tracks: plays a song made of recordings and drum hits on a timeline,
 * live or into a file. What a song is, and how it is edited, is in studio/tracks.
 */
export * from './types';
export { SongPlayer } from './SongPlayer';
export { renderSong, type RenderingSong, type SongRender } from './render';
export { songTailSec } from './tail';
export { playTone } from './tone';
