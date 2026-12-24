/** Where things are in the piano roll: rows and pitches, the grid, and what a drag asks for. Pure, so it can be tested. */
import { clamp } from '@/lib/audio-math';
import { HIGHEST_NOTE, LOWEST_NOTE, type NoteChange } from '@/studio/tracks/notes';
import { MIN_NOTE_BEATS, type Note, type NoteClip, type NoteTrack } from '@/studio/tracks/types';
import { snapTo } from '../geometry';

/** One pitch, top to bottom. */
export const PITCH_HEIGHT = 22;
export const ROLL_HEIGHT = (HIGHEST_NOTE - LOWEST_NOTE + 1) * PITCH_HEIGHT;

export function pitchAt(y: number): number {
  return clamp(HIGHEST_NOTE - Math.floor(y / PITCH_HEIGHT), LOWEST_NOTE, HIGHEST_NOTE);
}

export function pitchTop(midi: number): number {
  return (HIGHEST_NOTE - midi) * PITCH_HEIGHT;
}

/*
 * How far the rows are scrolled, in px from the top of them. `room` is the height
 * they are seen in, without the ruler that stands over them. The page keeps a
 * place past either end from being reached.
 */

/** With this pitch in the lowest row, and what is above it in the rest. */
export function upFrom(midi: number, room: number): number {
  return pitchTop(midi) + PITCH_HEIGHT - room;
}

/** With these in the middle. */
export function middleOf(pitches: readonly number[], room: number): number {
  const middle = (Math.min(...pitches) + Math.max(...pitches)) / 2;
  return pitchTop(middle) + (PITCH_HEIGHT - room) / 2;
}

/** As it is at `top` where a pitch is in view, and otherwise just so much further that it is, `above` px from the edge. */
export function seeing(midi: number, top: number, room: number, above = 0): number {
  return Math.min(pitchTop(midi) - above, Math.max(top, upFrom(midi, room)));
}

const EDGE_ROWS_PER_SEC = 3;
const EDGE_MOST_ROWS_PER_SEC = 8;

/**
 * How far the rows go on in `ms` under a pointer that has dragged a note to height
 * `y`, past the `top` or the `bottom` of what is seen of them: slowly enough to
 * let go on the one that is meant, and faster the further out the pointer is.
 */
export function edgeStep(y: number, top: number, bottom: number, ms: number): number {
  const past = Math.min(0, y - top) + Math.max(0, y - bottom);
  if (past === 0) return 0;
  const rows = Math.min(
    EDGE_MOST_ROWS_PER_SEC,
    EDGE_ROWS_PER_SEC + Math.abs(past) / (2 * PITCH_HEIGHT),
  );
  return (Math.sign(past) * rows * PITCH_HEIGHT * ms) / 1000;
}

/** The grid notes land on, by its name on screen, in beats. */
export const GRIDS = [
  { value: '1/4', name: '1/4', beats: 1 },
  { value: '1/8', name: '1/8', beats: 1 / 2 },
  { value: '1/8T', name: '1/8 triplet', beats: 1 / 3 },
  { value: '1/16', name: '1/16', beats: 1 / 4 },
  { value: '1/16T', name: '1/16 triplet', beats: 1 / 6 },
  { value: '1/32', name: '1/32', beats: 1 / 8 },
  { value: 'off', name: 'Off', beats: 0 },
] as const;
export type GridName = (typeof GRIDS)[number]['value'];

export function gridBeats(name: GridName): number {
  return GRIDS.find((grid) => grid.value === name)!.beats;
}

/** Where a tapped note begins, in beats from the clip's start: the line of the song's grid before the finger. */
export function startAt(beat: number, clip: NoteClip, grid: number): number {
  if (grid <= 0) return clamp(beat, 0, clip.length - MIN_NOTE_BEATS);
  const line = Math.floor((clip.start + beat) / grid + 1e-6) * grid - clip.start;
  return clamp(line, 0, clip.length - MIN_NOTE_BEATS);
}

export type NotePart = 'body' | 'end';

/** What dragging a note, or its right edge, asks of all the chosen ones: the one that is held lands on the grid. */
export function changeForDrag(
  note: Note,
  part: NotePart,
  clip: NoteClip,
  delta: { readonly beats: number; readonly semitones: number },
  grid: number,
): NoteChange {
  const toSong = clip.start - clip.offset;
  // It is seen, and heard, no further than the end of its clip.
  const seen = Math.min(note.length, clip.offset + clip.length - note.start);
  const edge = toSong + note.start + (part === 'end' ? seen : 0);
  let to = snapTo(edge + delta.beats, grid);
  if (part === 'body') {
    // A press that has not gone anywhere leaves a loosely played note where it was played.
    if (Math.abs(delta.beats) < grid / 2) to = edge;
    return { type: 'move', beats: to - edge, semitones: delta.semitones };
  }
  const start = toSong + note.start;
  if (to < start + MIN_NOTE_BEATS) {
    to = grid > 0 ? (Math.floor(start / grid + 1e-6) + 1) * grid : start + MIN_NOTE_BEATS;
  }
  return { type: 'length', beats: Math.max(to - start, MIN_NOTE_BEATS) - note.length };
}

/**
 * The C at the left of the keyboard for a sound: low for the basses, the middle
 * for the rest. For a sound of one's own it is the C below the key it is at.
 */
export function homeKey({ voice, sample }: Pick<NoteTrack, 'voice' | 'sample'>): number {
  if (sample) return clamp(Math.floor(Math.round(sample.rootMidi) / 12) * 12, 24, 84);
  return voice === 'bass' || voice === 'synth-bass' ? 36 : 48;
}
