/** Editing the notes of a clip. Pure, like edit.ts: the very same tracks come back when nothing changed. */
import { clamp } from '@/lib/audio-math';
import { findClip, mapTrack, placeClip, withClips, type EditContext } from './edit';
import { newId } from './ids';
import { clipEnd, isNoteClip, maxBeat } from './time';
import {
  BEATS_PER_BAR,
  MAX_CLIP_NOTES,
  MIN_NOTE_BEATS,
  SCALE_STEPS,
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

export function inScale(midi: number, scale: Scale | null): boolean {
  if (!scale) return true;
  const step = (((midi - scale.root) % 12) + 12) % 12;
  return (SCALE_STEPS[scale.mode] as readonly number[]).includes(step);
}

/** The notes of a scale within the octave, 0 (C) to 11 (B), in order. Null for all twelve. */
export function scaleNotes(scale: Scale | null): readonly number[] | null {
  return (
    scale && SCALE_STEPS[scale.mode].map((step) => (scale.root + step) % 12).sort((a, b) => a - b)
  );
}

/** The nearest note of the scale, the lower of two as near. With a `way` to go, the first one that way. */
export function toScale(midi: number, scale: Scale | null, way = 0): number {
  const at = clamp(Math.round(midi), LOWEST_NOTE, HIGHEST_NOTE);
  for (let away = 0; way !== 0 && away < 12; away += 1) {
    const next = at + Math.sign(way) * away;
    if (next >= LOWEST_NOTE && next <= HIGHEST_NOTE && inScale(next, scale)) return next;
  }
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
    midi: semitones === 0 ? note.midi : toScale(note.midi + semitones, scale, semitones),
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
  const first = Math.min(from, ...played.map((note) => Math.max(0, note.start)));
  const last = Math.max(...played.map((note) => note.start + note.length));
  const endOf = (clip: NoteClip) => clipEnd(clip, context.bpm);
  // Whole bars, but a clip that is there already only grows if it has to.
  const opening = track.clips.find(
    (clip) => clip.start <= first + EPSILON && endOf(clip) > first + EPSILON,
  );
  const closing = track.clips.find(
    (clip) => clip.start < last - EPSILON && endOf(clip) >= last - EPSILON,
  );
  let start = opening?.start ?? barStart(first);
  let end = closing
    ? endOf(closing)
    : Math.min(Math.max(barEnd(last), start + BEATS_PER_BAR), maxBeat(context.bpm));

  const under = track.clips.filter(
    (clip) => clip.start < end - EPSILON && endOf(clip) > start + EPSILON,
  );
  for (const clip of under) {
    start = Math.min(start, clip.start);
    end = Math.max(end, endOf(clip));
  }

  // Everything by its place in the song. What a trim has hidden stays, as long as it stays hidden.
  const used = new Set<string>();
  const old = under.flatMap((clip) => {
    const toSong = clip.start - clip.offset;
    const heard = new Set(heardNotes(clip));
    return clip.notes.flatMap((note): Note[] => {
      const at = toSong + note.start;
      if (!heard.has(note) && at > start - EPSILON && at < end - EPSILON) return [];
      // A duplicated clip has notes by the same names.
      const id = used.has(note.id) ? newId() : note.id;
      used.add(id);
      const cutShort = heard.has(note) && endOf(clip) < end - EPSILON;
      const length = cutShort ? Math.min(note.length, endOf(clip) - at) : note.length;
      return [{ ...note, id, start: at, length }];
    });
  });
  const fresh = played.map((note) => ({
    ...note,
    id: newId(),
    start: Math.max(0, note.start),
    length: Math.max(MIN_NOTE_BEATS, note.length),
  }));
  const notes = [...old, ...fresh].slice(0, MAX_CLIP_NOTES);
  const origin = Math.min(start, ...notes.map((note) => note.start));
  const joined: NoteClip = {
    id: under[0]?.id ?? id,
    start,
    length: end - start,
    offset: start - origin,
    notes: sortNotes(notes.map((note) => ({ ...note, start: note.start - origin }))),
  };
  const without = mapTrack(tracks, trackId, (each) =>
    withClips(
      each,
      each.clips.filter((clip) => !under.some((gone) => gone.id === clip.id)),
    ),
  );
  return placeClip(without, trackId, joined, context);
}
