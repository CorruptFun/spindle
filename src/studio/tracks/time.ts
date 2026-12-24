/** Where things are on the timeline: beats, seconds and the ends of clips. */
import type { StudioProject } from '../types';
import {
  MAX_SONG_SEC,
  takeSeconds,
  type AudioClip,
  type Clip,
  type DrumClip,
  type NoteClip,
  type Take,
  type Tracks,
} from './types';

export function secPerBeat(bpm: number): number {
  return 60 / bpm;
}

export function isAudioClip(clip: Clip): clip is AudioClip {
  return 'takeId' in clip;
}

export function isDrumClip(clip: Clip): clip is DrumClip {
  return 'slot' in clip;
}

export function isNoteClip(clip: Clip): clip is NoteClip {
  return 'notes' in clip;
}

/** How long a clip lasts, in beats, at a tempo. */
export function clipBeats(clip: Clip, bpm: number): number {
  return isAudioClip(clip) ? clip.lengthSec / secPerBeat(bpm) : clip.length;
}

export function clipEnd(clip: Clip, bpm: number): number {
  return clip.start + clipBeats(clip, bpm);
}

/** The beat at which the last clip ends. 0 for an empty song. */
export function songEnd(tracks: Tracks, bpm: number): number {
  let end = 0;
  for (const track of tracks) {
    for (const clip of track.clips) end = Math.max(end, clipEnd(clip, bpm));
  }
  return end;
}

/** The last beat a song may reach. */
export function maxBeat(bpm: number): number {
  return MAX_SONG_SEC / secPerBeat(bpm);
}

/** The takes that clips play, or could play by choosing another layer. */
export function clipTakes(tracks: Tracks): Set<string> {
  const used = new Set<string>();
  for (const track of tracks) {
    if (track.kind !== 'audio') continue;
    for (const clip of track.clips) {
      used.add(clip.takeId);
      for (const layer of clip.layers ?? []) used.add(layer.takeId);
    }
  }
  return used;
}

/** The takes that the tracks play: in their clips, or as an instrument. */
export function usedTakes(tracks: Tracks): Set<string> {
  const used = clipTakes(tracks);
  for (const track of tracks) {
    if (track.kind === 'notes' && track.sample) used.add(track.sample.sound.takeId);
  }
  return used;
}

/** The takes that a beat's own pad sounds are cut from. */
export function padTakes(beat: Pick<StudioProject, 'pads'>): Set<string> {
  return new Set((beat.pads ?? []).flatMap((pad) => (pad ? [pad.takeId] : [])));
}

/**
 * Audio held in memory for the song, in seconds of mono: stereo counts double,
 * a take used twice once. With a beat, the takes on its pads count as well.
 */
export function audioSeconds(
  tracks: Tracks,
  takes: readonly Take[],
  beat?: Pick<StudioProject, 'pads'>,
): number {
  const used = usedTakes(tracks);
  if (beat) for (const id of padTakes(beat)) used.add(id);
  return takes.reduce(
    (sum, take) => (used.has(take.id) ? sum + takeSeconds(take) * take.channels : sum),
    0,
  );
}
