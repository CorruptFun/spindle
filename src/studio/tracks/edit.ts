/**
 * Editing the timeline. Every function is pure: it returns new tracks, or the
 * very same ones when the edit changes nothing, so "did anything happen?" is
 * a comparison.
 *
 * Clips on a track never overlap. Whatever is put down wins, and what was
 * underneath is trimmed, split or removed to make room.
 */
import { clamp } from '@/lib/audio-math';
import { NO_EFFECTS } from '@/engine/fx/types';
import type { InstrumentId } from '@/engine/keys/types';
import { newId } from './ids';
import {
  clipBeats,
  clipEnd,
  isAudioClip,
  isDrumClip,
  isNoteClip,
  maxBeat,
  secPerBeat,
  songEnd,
} from './time';
import {
  DEFAULT_VOLUME,
  MAX_ADDED_TRACKS,
  MIN_AUDIO_CLIP_SEC,
  MIN_DRUM_CLIP_BEATS,
  MIN_NOTE_BEATS,
  NO_CLEAN,
  NO_TUNING,
  takeSeconds,
  type AudioClip,
  type AudioTrack,
  type Clip,
  type DrumClip,
  type NoteClip,
  type NoteTrack,
  type Take,
  type Track,
  type Tracks,
} from './types';

/** What an edit has to know besides the tracks. */
export interface EditContext {
  readonly bpm: number;
  readonly takes: readonly Take[];
}

/** Loops are one or two bars, so an offset into one means the same thing every two bars. */
const LOOP_WRAP_BEATS = 8;
/** Smaller than any audible difference; hides rounding from adding up beats and seconds. */
const EPSILON = 1e-6;

function wrapOffset(beats: number): number {
  return ((beats % LOOP_WRAP_BEATS) + LOOP_WRAP_BEATS) % LOOP_WRAP_BEATS;
}

/** Drum hits live on a grid of sixteenths, so their clips do too. */
function toStep(beat: number): number {
  return Math.round(beat / MIN_DRUM_CLIP_BEATS) * MIN_DRUM_CLIP_BEATS;
}

function minBeats(clip: Clip, bpm: number): number {
  return isAudioClip(clip) ? MIN_AUDIO_CLIP_SEC / secPerBeat(bpm) : MIN_DRUM_CLIP_BEATS;
}

/** Fades never cross, however short the clip has become. */
export function fitFades(clip: AudioClip): AudioClip {
  const fadeInSec = clamp(clip.fadeInSec, 0, clip.lengthSec);
  const fadeOutSec = clamp(clip.fadeOutSec, 0, clip.lengthSec - fadeInSec);
  return fadeInSec === clip.fadeInSec && fadeOutSec === clip.fadeOutSec
    ? clip
    : { ...clip, fadeInSec, fadeOutSec };
}

/** The part of a clip between two beats, or null when too little is left to keep. A cut edge has no fade. */
function cut(clip: Clip, from: number, to: number, bpm: number): Clip | null {
  const end = clipEnd(clip, bpm);
  const a = Math.max(from, clip.start);
  const b = Math.min(to, end);
  if (b - a < minBeats(clip, bpm) - EPSILON) return null;
  if (isNoteClip(clip)) {
    return { ...clip, start: a, length: b - a, offset: clip.offset + a - clip.start };
  }
  if (!isAudioClip(clip)) {
    return { ...clip, start: a, length: b - a, offset: wrapOffset(clip.offset + a - clip.start) };
  }
  const beat = secPerBeat(bpm);
  const { blend, ...rest } = clip;
  const atStart = a <= clip.start + EPSILON;
  return fitFades({
    ...rest,
    ...(atStart && blend && { blend }),
    start: a,
    offsetSec: clip.offsetSec + (a - clip.start) * beat,
    lengthSec: (b - a) * beat,
    fadeInSec: atStart ? clip.fadeInSec : 0,
    fadeOutSec: b < end - EPSILON ? 0 : clip.fadeOutSec,
  });
}

/** A track's clips with `clip` among them, and room made for it. Replaces a clip with the same id. */
function withClip(clips: readonly Clip[], clip: Clip, bpm: number): Clip[] {
  const from = clip.start;
  const to = clipEnd(clip, bpm);
  const next: Clip[] = [clip];
  for (const other of clips) {
    if (other.id === clip.id) continue;
    const end = clipEnd(other, bpm);
    if (end <= from + EPSILON || other.start >= to - EPSILON) {
      next.push(other);
      continue;
    }
    const before = other.start < from ? cut(other, other.start, from, bpm) : null;
    const after = end > to ? cut(other, to, end, bpm) : null;
    if (before) next.push(before);
    if (after) next.push(before ? { ...after, id: newId() } : after);
  }
  return next.sort((a, b) => a.start - b.start);
}

/**
 * A clip with one edge moved, making room only on the side of that edge and
 * only if it grew. Clips may already overlap, after a change of tempo, and
 * pulling an edge about must not cut a neighbour it was not pulled over.
 */
function withEdgeMoved(track: Track, was: Clip, next: Clip, bpm: number): Track {
  const left = next.start < was.start;
  const right = clipEnd(next, bpm) > clipEnd(was, bpm) + EPSILON;
  const others = track.clips.filter((clip) => clip.id !== was.id);
  const inTheWay = (clip: Clip) =>
    (left && clip.start < was.start) || (right && clip.start >= was.start);
  const made = withClip(others.filter(inTheWay), next, bpm);
  const clips = [...made, ...others.filter((clip) => !inTheWay(clip))];
  return withClips(
    track,
    clips.sort((a, b) => a.start - b.start),
  );
}

export function mapTrack(tracks: Tracks, id: string, change: (track: Track) => Track): Tracks {
  let changed = false;
  const next = tracks.map((track) => {
    if (track.id !== id) return track;
    const result = change(track);
    if (result !== track) changed = true;
    return result;
  });
  return changed ? next : tracks;
}

export function withClips(track: Track, clips: readonly Clip[]): Track {
  return { ...track, clips } as Track;
}

export function findClip(
  tracks: Tracks,
  clipId: string | null,
): { track: Track; clip: Clip } | null {
  if (clipId === null) return null;
  for (const track of tracks) {
    for (const clip of track.clips) if (clip.id === clipId) return { track, clip };
  }
  return null;
}

function fits(track: Track, clip: Clip): boolean {
  if (track.kind === 'audio') return isAudioClip(clip);
  return track.kind === 'notes' ? isNoteClip(clip) : isDrumClip(clip);
}

/** Put a clip on a track. Nothing happens if it is the wrong kind of track. */
export function placeClip(
  tracks: Tracks,
  trackId: string,
  clip: Clip,
  context: EditContext,
): Tracks {
  return mapTrack(tracks, trackId, (track) =>
    fits(track, clip) ? withClips(track, withClip(track.clips, clip, context.bpm)) : track,
  );
}

export function deleteClip(tracks: Tracks, clipId: string): Tracks {
  const found = findClip(tracks, clipId);
  if (!found) return tracks;
  return mapTrack(tracks, found.track.id, (track) =>
    withClips(
      track,
      track.clips.filter((clip) => clip.id !== clipId),
    ),
  );
}

/** Move a clip in time, and to another track of its kind. A track of the other kind leaves it on its own. */
export function moveClip(
  tracks: Tracks,
  clipId: string,
  start: number,
  trackId: string,
  context: EditContext,
): Tracks {
  const found = findClip(tracks, clipId);
  if (!found || !Number.isFinite(start)) return tracks;
  const wanted = tracks.find((track) => track.id === trackId);
  const target = wanted && fits(wanted, found.clip) ? wanted : found.track;
  const length = clipBeats(found.clip, context.bpm);
  const at = clamp(start, 0, Math.max(0, maxBeat(context.bpm) - length));
  const placed = isDrumClip(found.clip) ? toStep(at) : at;
  if (target === found.track && Math.abs(placed - found.clip.start) < EPSILON) return tracks;
  const lifted = target === found.track ? tracks : deleteClip(tracks, clipId);
  return placeClip(lifted, target.id, { ...found.clip, start: placed }, context);
}

/** Drag a clip's left edge. What it uncovers comes back; a recording has nothing before its start. */
export function trimClipStart(
  tracks: Tracks,
  clipId: string,
  start: number,
  context: EditContext,
): Tracks {
  const found = findClip(tracks, clipId);
  if (!found || !Number.isFinite(start)) return tracks;
  const { clip, track } = found;
  const last = clipEnd(clip, context.bpm) - minBeats(clip, context.bpm);
  if (isNoteClip(clip)) {
    const at = clamp(start, 0, last);
    if (Math.abs(at - clip.start) < EPSILON) return tracks;
    const offset = clip.offset + at - clip.start;
    // Further back than its notes go: there is only silence there, so they all move along.
    const next: NoteClip = {
      ...clip,
      start: at,
      length: clip.length + clip.start - at,
      offset: Math.max(0, offset),
      notes:
        offset < 0
          ? clip.notes.map((note) => ({ ...note, start: note.start - offset }))
          : clip.notes,
    };
    return mapTrack(tracks, track.id, (owner) => withEdgeMoved(owner, clip, next, context.bpm));
  }
  if (!isAudioClip(clip)) {
    const at = clamp(toStep(start), 0, last);
    if (at === clip.start) return tracks;
    const moved = at - clip.start;
    const next: DrumClip = {
      ...clip,
      start: at,
      length: clip.length - moved,
      offset: wrapOffset(clip.offset + moved),
    };
    return mapTrack(tracks, track.id, (owner) => withEdgeMoved(owner, clip, next, context.bpm));
  }
  const beat = secPerBeat(context.bpm);
  const at = clamp(start, Math.max(0, clip.start - clip.offsetSec / beat), last);
  if (Math.abs(at - clip.start) < EPSILON) return tracks;
  const movedSec = (at - clip.start) * beat;
  const next = fitFades({
    ...clip,
    start: at,
    offsetSec: Math.max(0, clip.offsetSec + movedSec),
    lengthSec: clip.lengthSec - movedSec,
  });
  return mapTrack(tracks, track.id, (owner) => withEdgeMoved(owner, clip, next, context.bpm));
}

/** Drag a clip's right edge. A loop goes round again; a recording stops where it stops. */
export function trimClipEnd(
  tracks: Tracks,
  clipId: string,
  end: number,
  context: EditContext,
): Tracks {
  const found = findClip(tracks, clipId);
  if (!found || !Number.isFinite(end)) return tracks;
  const { clip, track } = found;
  const limit = maxBeat(context.bpm);
  const least = clip.start + minBeats(clip, context.bpm);
  if (!isAudioClip(clip)) {
    const to = isDrumClip(clip) ? toStep(end) : end;
    const length = clamp(to, least, Math.max(least, limit)) - clip.start;
    if (length === clip.length) return tracks;
    const next = { ...clip, length };
    return mapTrack(tracks, track.id, (owner) => withEdgeMoved(owner, clip, next, context.bpm));
  }
  const take = context.takes.find((known) => known.id === clip.takeId);
  if (!take) return tracks;
  const beat = secPerBeat(context.bpm);
  const wanted = (clamp(end, least, Math.max(least, limit)) - clip.start) * beat;
  const lengthSec = Math.min(wanted, takeSeconds(take) - clip.offsetSec);
  if (Math.abs(lengthSec - clip.lengthSec) < EPSILON) return tracks;
  const next = fitFades({ ...clip, lengthSec });
  return mapTrack(tracks, track.id, (owner) => withEdgeMoved(owner, clip, next, context.bpm));
}

export function fadeClip(
  tracks: Tracks,
  clipId: string,
  fades: { fadeInSec?: number; fadeOutSec?: number },
): Tracks {
  const found = findClip(tracks, clipId);
  if (!found || !isAudioClip(found.clip)) return tracks;
  const { clip, track } = found;
  // The fade being dragged stops where the other one begins.
  const other = fades.fadeOutSec === undefined ? clip.fadeOutSec : 0;
  const fadeInSec = clamp(fades.fadeInSec ?? clip.fadeInSec, 0, clip.lengthSec - other);
  const fadeOutSec = clamp(fades.fadeOutSec ?? clip.fadeOutSec, 0, clip.lengthSec - fadeInSec);
  const next: AudioClip = { ...clip, fadeInSec, fadeOutSec };
  if (next.fadeInSec === clip.fadeInSec && next.fadeOutSec === clip.fadeOutSec) return tracks;
  return mapTrack(tracks, track.id, (owner) =>
    withClips(
      owner,
      owner.clips.map((other) => (other.id === clipId ? next : other)),
    ),
  );
}

/**
 * The second half of a split. A note held across the cut goes on in it as a
 * note of its own: the first half stops sounding at the cut.
 */
function withHeldNotes(clip: Clip): Clip {
  if (!isNoteClip(clip)) return clip;
  const at = clip.offset;
  return {
    ...clip,
    notes: clip.notes
      .map((note) => {
        const rest = note.start + note.length - at;
        const held = note.start < at - EPSILON && rest > MIN_NOTE_BEATS - EPSILON;
        return held ? { ...note, id: newId(), start: at, length: rest } : note;
      })
      .sort((a, b) => a.start - b.start || a.midi - b.midi),
  };
}

/** Cut a clip in two at a beat. Nothing happens unless both halves are long enough to keep. */
export function splitClip(
  tracks: Tracks,
  clipId: string,
  at: number,
  context: EditContext,
): Tracks {
  const found = findClip(tracks, clipId);
  if (!found) return tracks;
  const { clip, track } = found;
  const beat = isDrumClip(clip) ? toStep(at) : at;
  const end = clipEnd(clip, context.bpm);
  if (beat <= clip.start || beat >= end) return tracks;
  // After a tempo change a clip may run on, unheard, under the one behind it.
  const next = track.clips[track.clips.findIndex((other) => other.id === clipId) + 1];
  if (next && beat >= next.start) return tracks;
  const first = cut(clip, clip.start, beat, context.bpm);
  const second = cut(clip, beat, end, context.bpm);
  if (!first || !second) return tracks;
  return mapTrack(tracks, track.id, (owner) =>
    withClips(
      owner,
      owner.clips.flatMap((other) =>
        other.id === clipId ? [first, { ...withHeldNotes(second), id: newId() }] : [other],
      ),
    ),
  );
}

/** Another of the same straight after it. `id` is the new clip's. */
export function duplicateClip(
  tracks: Tracks,
  clipId: string,
  context: EditContext,
  id = newId(),
): Tracks {
  const found = findClip(tracks, clipId);
  if (!found) return tracks;
  const start = clipEnd(found.clip, context.bpm);
  if (start + clipBeats(found.clip, context.bpm) > maxBeat(context.bpm) + EPSILON) return tracks;
  return placeClip(tracks, found.track.id, { ...unrelated(found.clip), id, start }, context);
}

/** A copy whose layers have names of their own: choosing among them leaves the original alone. */
function unrelated(clip: Clip): Clip {
  if (!isAudioClip(clip)) return clip;
  const { layers, blend, ...rest } = clip;
  if (!layers && !blend) return clip;
  return { ...rest, ...(layers && { layers: layers.map((each) => ({ ...each, id: newId() })) }) };
}

/** A loop on the drum track, once through, at a beat or after everything else there. */
export function addLoopClip(
  tracks: Tracks,
  slot: number,
  bars: number,
  context: EditContext,
  atBeat?: number,
  id = newId(),
): Tracks {
  const drums = tracks[0];
  if (!drums) return tracks;
  const start = toStep(atBeat ?? songEnd([drums], context.bpm));
  const length = bars * 4;
  if (start < 0 || start + length > maxBeat(context.bpm)) return tracks;
  return placeClip(tracks, drums.id, { id, start, length, offset: 0, slot }, context);
}

const INSTRUMENT_NAMES: Readonly<Record<InstrumentId, string>> = {
  piano: 'Piano',
  electric: 'Electric piano',
  organ: 'Organ',
  bells: 'Bells',
  bass: 'Bass',
  'synth-bass': 'Synth bass',
  lead: 'Lead',
  pad: 'Pad',
};

export function instrumentName(voice: InstrumentId): string {
  return INSTRUMENT_NAMES[voice];
}

/** Whether a track is called after its sound, and not by a name that someone gave it. */
function isCalled(track: NoteTrack, sound: string): boolean {
  const { name } = track;
  return (
    name === sound || (name.startsWith(`${sound} `) && /^\d+$/.test(name.slice(sound.length + 1)))
  );
}

/** The track with another sound, which `change` gives it. A name that only said which sound it had follows along. */
export function withSound(
  tracks: Tracks,
  track: NoteTrack,
  change: Partial<Pick<NoteTrack, 'voice' | 'sample'>>,
): NoteTrack {
  const nameOf = ({ voice, sample }: NoteTrack) => sample?.sound.name ?? instrumentName(voice);
  const next = { ...track, ...change };
  if (nameOf(next) === nameOf(track) || !isCalled(track, nameOf(track))) return next;
  const others = tracks.filter((other) => other.id !== track.id);
  return { ...next, name: freeTrackName(others, nameOf(next)) };
}

function freeTrackName(tracks: Tracks, wanted: string): string {
  const names = new Set(tracks.map((track) => track.name));
  let name = wanted;
  for (let number = 2; names.has(name); number += 1) name = `${wanted} ${number}`;
  return name;
}

export function addNoteTrack(tracks: Tracks, voice: InstrumentId = 'piano', id = newId()): Tracks {
  if (tracks.length - 1 >= MAX_ADDED_TRACKS) return tracks;
  const track: NoteTrack = {
    kind: 'notes',
    id,
    name: freeTrackName(tracks, instrumentName(voice)),
    voice,
    sample: null,
    volume: DEFAULT_VOLUME,
    pan: 0,
    muted: false,
    soloed: false,
    effects: NO_EFFECTS,
    automation: {},
    clips: [],
  };
  return [...tracks, track];
}

/** One of the built sounds for an instrument track, also in place of a recording. */
export function setVoice(tracks: Tracks, id: string, voice: InstrumentId): Tracks {
  return mapTrack(tracks, id, (track) => {
    if (track.kind !== 'notes' || (track.voice === voice && !track.sample)) return track;
    return withSound(tracks, track, { voice, sample: null });
  });
}

export function addAudioTrack(tracks: Tracks, id = newId(), name?: string): Tracks {
  if (tracks.length - 1 >= MAX_ADDED_TRACKS) return tracks;
  const names = new Set(tracks.map((track) => track.name));
  let number = tracks.length;
  while (names.has(`Audio ${number}`)) number += 1;
  const track: AudioTrack = {
    kind: 'audio',
    clean: NO_CLEAN,
    tuning: NO_TUNING,
    backing: [],
    pins: {},
    id,
    name: name ?? `Audio ${number}`,
    volume: DEFAULT_VOLUME,
    pan: 0,
    muted: false,
    soloed: false,
    effects: NO_EFFECTS,
    automation: {},
    clips: [],
  };
  return [...tracks, track];
}

/** Take a track away, clips and all. The drum track stays. */
export function removeTrack(tracks: Tracks, id: string): Tracks {
  const index = tracks.findIndex((track) => track.id === id);
  return index <= 0 ? tracks : tracks.filter((track) => track.id !== id);
}

/** Move an audio track one place up or down. Nothing goes above the drums. */
export function shiftTrack(tracks: Tracks, id: string, by: -1 | 1): Tracks {
  const from = tracks.findIndex((track) => track.id === id);
  const to = from + by;
  if (from <= 0 || to <= 0 || to >= tracks.length) return tracks;
  const next = tracks.slice();
  next[from] = tracks[to]!;
  next[to] = tracks[from]!;
  return next;
}

export const MAX_NAME_LENGTH = 40;

/** A name as typed, tidied. Null when there is nothing left of it. */
export function tidyName(name: string): string | null {
  const tidy = name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH).trim();
  return tidy === '' ? null : tidy;
}

export type TrackChange = Partial<Pick<Track, 'name' | 'volume' | 'pan' | 'muted' | 'soloed'>>;

export function changeTrack(tracks: Tracks, id: string, change: TrackChange): Tracks {
  return mapTrack(tracks, id, (track) => {
    const next = { ...track };
    if (change.name !== undefined) next.name = tidyName(change.name) ?? track.name;
    if (change.volume !== undefined && Number.isFinite(change.volume)) {
      next.volume = clamp(change.volume, 0, 1);
    }
    if (change.pan !== undefined && Number.isFinite(change.pan))
      next.pan = clamp(change.pan, -1, 1);
    if (change.muted !== undefined) next.muted = change.muted;
    if (change.soloed !== undefined) next.soloed = change.soloed;
    const same =
      next.name === track.name &&
      next.volume === track.volume &&
      next.pan === track.pan &&
      next.muted === track.muted &&
      next.soloed === track.soloed;
    return same ? track : next;
  });
}
