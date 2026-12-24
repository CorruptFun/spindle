/** Which part of what was sung a clip lets be heard, and which clips make one piece of singing. Pure, like edit.ts. */
import type { SungNote } from '@/analysis/sung-notes';
import { findClip } from './edit';
import { clipEnd, isAudioClip } from './time';
import type { AudioClip, AudioTrack, Track, Tracks } from './types';

/** Less than this between two clips, in beats, is not a gap: they were one, or are meant to be. */
const TOUCHING = 0.02;

/** The clip and the track of a recorded voice. Null for a clip of anything else. */
export function findVoice(
  tracks: Tracks,
  clipId: string | null,
): { track: AudioTrack; clip: AudioClip } | null {
  const found = findClip(tracks, clipId);
  if (!found || found.track.kind !== 'audio' || !isAudioClip(found.clip)) return null;
  return { track: found.track, clip: found.clip };
}

/** The notes of a clip's take that are heard in it: those with their middle between its two ends. */
export function notesHeard(
  { offsetSec, lengthSec }: Pick<AudioClip, 'offsetSec' | 'lengthSec'>,
  notes: readonly SungNote[],
): readonly SungNote[] {
  return notes.filter((note) => {
    const middle = note.startSec + note.lengthSec / 2;
    return middle >= offsetSec && middle < offsetSec + lengthSec;
  });
}

/**
 * The clips in a row around one, each beginning where the last one ends: a part
 * that was split, or put together from takes, is still one piece of singing.
 */
export function clipsInARow(track: Track, clipId: string, bpm: number): readonly AudioClip[] {
  if (track.kind !== 'audio') return [];
  const { clips } = track;
  let from = clips.findIndex(({ id }) => id === clipId);
  if (from < 0) return [];
  let to = from + 1;
  const touch = (a: AudioClip, b: AudioClip) => b.start - clipEnd(a, bpm) < TOUCHING;
  while (from > 0 && touch(clips[from - 1]!, clips[from]!)) from -= 1;
  while (to < clips.length && touch(clips[to - 1]!, clips[to]!)) to += 1;
  return clips.slice(from, to);
}

/**
 * What a clip whose voice is being worked on has become after an edit or an
 * undo. When it is gone, a clip in its place that plays the same take, or null.
 */
export function followVoice(
  before: Tracks,
  after: Tracks,
  clipId: string | null,
  bpm: number,
): string | null {
  if (clipId === null || findVoice(after, clipId)) return clipId;
  const was = findVoice(before, clipId);
  const track = after.find(({ id }) => id === was?.track.id);
  if (!was || track?.kind !== 'audio') return null;
  const same = track.clips.find(
    (clip) =>
      clip.takeId === was.clip.takeId &&
      clip.start < clipEnd(was.clip, bpm) &&
      clipEnd(clip, bpm) > was.clip.start,
  );
  return same?.id ?? null;
}
