/**
 * The chain of loops that was a beat's song before songs had a timeline. It is
 * only read now, to turn it into clips (studio/tracks/document).
 */
import { SLOT_COUNT, SONG_MAX } from './types';

function isSlot(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < SLOT_COUNT;
}

/** A song as read back from storage: real slot numbers only, at most SONG_MAX. Anything else is dropped. */
export function normalizeSong(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const song: number[] = [];
  for (const entry of value as unknown[]) {
    if (song.length >= SONG_MAX) break;
    if (isSlot(entry)) song.push(entry);
  }
  return song;
}
