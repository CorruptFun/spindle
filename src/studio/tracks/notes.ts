/** Editing the notes of a clip. Pure, like edit.ts: the very same tracks come back when nothing changed. */
import { clamp } from '@/lib/audio-math';
import { findClip, mapTrack, placeClip, withClips, type EditContext } from './edit';
import { newId } from './ids';
import { clipEnd, isNoteClip, maxBeat } from './time';
import {
  BEATS_PER_BAR,
  MAX_CLIP_NOTES,
  MIN_NOTE_BEATS,
  type Note,
  type NoteClip,
  type Scale,
  type Tracks,
} from './types';

/** The ends of a piano, which are the ends of the instruments as well. */
export const LOWEST_NOTE = 21;
export const HIGHEST_NOTE = 108;
/** How long a clip made with nothing in it is. */
export const NEW_CLIP_BARS = 4;
const EPSILON = 1e-6;

export function sortNotes(notes: readonly Note[]): Note[] {
  return [...notes].sort((a, b) => a.start - b.start || a.midi - b.midi);
}

/** The notes that begin inside the clip. The others are kept in case it is made longer again. */
export function heardNotes(clip: NoteClip): readonly Note[] {
  const to = clip.offset + clip.length;
  return clip.notes.filter(
    (note) => note.start >= clip.offset - EPSILON && note.start < to - EPSILON,
  );
}

const STEPS_IN = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] } as const;

export function inScale(midi: number, scale: Scale | null): boolean {
  if (!scale) return true;
  const step = (((midi - scale.root) % 12) + 12) % 12;
  return (STEPS_IN[scale.mode] as readonly number[]).includes(step);
}

/** The nearest note of the scale, the lower of two as near. */
export function toScale(midi: number, scale: Scale | null): number {
  const at = clamp(Math.round(midi), LOWEST_NOTE, HIGHEST_NOTE);
  for (let away = 0; away < 12; away += 1) {
    for (const near of [at - away, at + away]) {
      if (near >= LOWEST_NOTE && near <= HIGHEST_NOTE && inScale(near, scale)) return near;
    }
  }
  return at;
}

function withNotes(tracks: Tracks, clipId: string, change: (clip: NoteClip) => NoteClip): Tracks {
  const found = findClip(tracks, clipId);
  if (!found || !isNoteClip(found.clip)) return tracks;
  const next = change(found.clip);
  if (next === found.clip) return tracks;
  return mapTrack(tracks, found.track.id, (track) =>
    withClips(
      track,
      track.clips.map((clip) => (clip.id === clipId ? next : clip)),
    ),
  );
}

/** Put a clip with no notes, or these, on an instrument track. */
export function addNoteClip(
  tracks: Tracks,
  trackId: string,
  start: number,
  length: number,
  context: EditContext,
  id = newId(),
  notes: readonly Note[] = [],
): Tracks {
  if (!(start >= 0) || !(length > 0) || start + length > maxBeat(context.bpm)) return tracks;
  return placeClip(
    tracks,
    trackId,
    { id, start, length, offset: 0, notes: sortNotes(notes) },
    context,
  );
}

/** Add a note to a clip. `start` is in beats from the clip's own start. */
export function addNote(
  tracks: Tracks,
  clipId: string,
  note: Omit<Note, 'id'>,
  id = newId(),
): Tracks {
  return withNotes(tracks, clipId, (clip) => {
    if (clip.notes.length >= MAX_CLIP_NOTES) return clip;
    if (!(note.start >= 0) || note.start > clip.length - MIN_NOTE_BEATS + EPSILON) return clip;
    const added: Note = {
      id,
      midi: clamp(Math.round(note.midi), LOWEST_NOTE, HIGHEST_NOTE),
      start: clip.offset + note.start,
      length: Math.max(MIN_NOTE_BEATS, note.length),
      velocity: clamp(note.velocity, 0.01, 1),
    };
    return { ...clip, notes: sortNotes([...clip.notes, added]) };
  });
}

export function removeNotes(tracks: Tracks, clipId: string, ids: ReadonlySet<string>): Tracks {
  return withNotes(tracks, clipId, (clip) => {
    const notes = clip.notes.filter((note) => !ids.has(note.id));
    return notes.length === clip.notes.length ? clip : { ...clip, notes };
  });
}

/** What can be done to several notes at once. Together they keep their shape: the first to reach an edge stops them all. */
export type NoteChange =
  | { readonly type: 'move'; readonly beats: number; readonly semitones: number }
  | { readonly type: 'length'; readonly beats: number }
  | { readonly type: 'velocity'; readonly velocity: number };

export function changeNotes(
  tracks: Tracks,
  clipId: string,
  ids: ReadonlySet<string>,
  change: NoteChange,
  scale: Scale | null = null,
): Tracks {
  return withNotes(tracks, clipId, (clip) => {
    const chosen = clip.notes.filter((note) => ids.has(note.id));
    if (chosen.length === 0) return clip;
    const each = changeOne(clip, chosen, change, scale);
    let changed = false;
    const notes = clip.notes.map((note) => {
      if (!ids.has(note.id)) return note;
      const next = each(note);
      const same =
        next.midi === note.midi &&
        Math.abs(next.start - note.start) < EPSILON &&
        Math.abs(next.length - note.length) < EPSILON &&
        next.velocity === note.velocity;
      if (same) return note;
      changed = true;
      return next;
    });
    return changed ? { ...clip, notes: sortNotes(notes) } : clip;
  });
}

function changeOne(
  clip: NoteClip,
  chosen: readonly Note[],
  change: NoteChange,
  scale: Scale | null,
): (note: Note) => Note {
  if (change.type === 'velocity') {
    const velocity = clamp(change.velocity, 0.01, 1);
    return (note) => ({ ...note, velocity });
  }
  if (change.type === 'length') {
    return (note) => ({ ...note, length: Math.max(MIN_NOTE_BEATS, note.length + change.beats) });
  }
  const first = Math.min(...chosen.map((note) => note.start));
  const last = Math.max(...chosen.map((note) => note.start));
  const low = Math.min(...chosen.map((note) => note.midi));
  const high = Math.max(...chosen.map((note) => note.midi));
  const end = clip.offset + clip.length - MIN_NOTE_BEATS;
  const beats = clamp(change.beats, Math.min(0, clip.offset - first), Math.max(0, end - last));
  const semitones = clamp(Math.round(change.semitones), LOWEST_NOTE - low, HIGHEST_NOTE - high);
  return (note) => ({
    ...note,
    start: note.start + beats,
    // Only a note that changes pitch is held to the scale: moving in time leaves it alone.
    midi: semitones === 0 ? note.midi : toScale(note.midi + semitones, scale),
  });
}

/** Move the starts of notes to the nearest line of a grid, counted from the song's bars. No ids is all of them. */
export function tidyNotes(
  tracks: Tracks,
  clipId: string,
  ids: ReadonlySet<string>,
  grid: number,
): Tracks {
  if (!(grid > 0)) return tracks;
  return withNotes(tracks, clipId, (clip) => {
    let changed = false;
    const toSong = clip.start - clip.offset;
    const notes = clip.notes.map((note) => {
      if (ids.size > 0 && !ids.has(note.id)) return note;
      const heard = note.start >= clip.offset - EPSILON && note.start < clip.offset + clip.length;
      if (!heard) return note;
      let start = Math.round((note.start + toSong) / grid) * grid - toSong;
      if (start < clip.offset - EPSILON) start += grid;
      if (start > clip.offset + clip.length - MIN_NOTE_BEATS) start -= grid;
      if (start < clip.offset - EPSILON || Math.abs(start - note.start) < EPSILON) return note;
      changed = true;
      return { ...note, start };
    });
    return changed ? { ...clip, notes: sortNotes(notes) } : clip;
  });
}

/**
 * Lay played notes on a track. `start`s are beats from the start of the song.
 * Clips they fall on are joined into one with them, so that a second pass adds
 * to the first, under the name of the earliest of them. `id` is for a clip that joins none.
 */
export function layNotes(
  tracks: Tracks,
  trackId: string,
  from: number,
  played: readonly Omit<Note, 'id'>[],
  context: EditContext,
  id = newId(),
): Tracks {
  const track = tracks.find((each) => each.id === trackId);
  if (track?.kind !== 'notes' || played.length === 0) return tracks;
  const barStart = (beat: number) => Math.floor(beat / BEATS_PER_BAR + EPSILON) * BEATS_PER_BAR;
  const barEnd = (beat: number) => Math.ceil(beat / BEATS_PER_BAR - EPSILON) * BEATS_PER_BAR;
  let start = Math.min(barStart(from), ...played.map((note) => barStart(Math.max(0, note.start))));
  let end = Math.max(...played.map((note) => barEnd(note.start + note.length)));
  end = Math.min(Math.max(end, start + BEATS_PER_BAR), maxBeat(context.bpm));

  // Only clips that a note falls on, or that the new clip would lie over, are taken in.
  const under = track.clips.filter(
    (clip) => clip.start < end - EPSILON && clipEnd(clip, context.bpm) > start + EPSILON,
  );
  for (const clip of under) {
    start = Math.min(start, clip.start);
    end = Math.max(end, clipEnd(clip, context.bpm));
  }
  const old = under.flatMap((clip) =>
    heardNotes(clip).map((note) => ({
      ...note,
      start: clip.start + note.start - clip.offset - start,
      length: Math.min(note.length, clip.offset + clip.length - note.start),
    })),
  );
  const fresh = played.map((note) => ({
    ...note,
    id: newId(),
    start: Math.max(0, note.start) - start,
    length: Math.max(MIN_NOTE_BEATS, note.length),
  }));
  const without = mapTrack(tracks, trackId, (each) =>
    withClips(
      each,
      each.clips.filter((clip) => !under.some((gone) => gone.id === clip.id)),
    ),
  );
  return addNoteClip(
    without,
    trackId,
    start,
    end - start,
    context,
    under[0]?.id ?? id,
    [...old, ...fresh].slice(0, MAX_CLIP_NOTES),
  );
}
