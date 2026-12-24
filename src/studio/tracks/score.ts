/** From the song as it is edited to the things that happen when it plays. */
import { STEPS_PER_BAR, STEPS_PER_BEAT } from '@/engine/sequencer/types';
import { stepDurationSec, swingDelaySec } from '@/engine/sequencer/core';
import type {
  AudioEvent,
  DrumHit,
  NoteEvent,
  SongScore,
  StripSettings,
} from '@/engine/tracks/types';
import { mixLoop } from '../layers';
import type { StudioProject } from '../types';
import { heardNotes } from './notes';
import { secPerBeat, songEnd } from './time';
import {
  BEATS_PER_BAR,
  type AudioTrack,
  type DrumTrack,
  type NoteTrack,
  type Tracks,
} from './types';

/** Two pieces of a take this close to continuous are one. A tenth of a millisecond. */
const JOIN_SEC = 1e-4;

/**
 * An audio track's clips as events. After a tempo change a recording can run
 * into the clip behind it; that one then cuts it off, here and not in the song,
 * so going back to the old tempo brings it back. Pieces that carry straight on
 * from each other, like the halves of a split, are played as one so that the
 * cut cannot be heard.
 */
function audioEvents(track: AudioTrack, beatSec: number): AudioEvent[] {
  const events: AudioEvent[] = [];
  track.clips.forEach((clip, index) => {
    const atSec = clip.start * beatSec;
    const next = track.clips[index + 1];
    const room = next ? next.start * beatSec - atSec : Infinity;
    if (room <= 0) return;
    const cutShort = room < clip.lengthSec - JOIN_SEC;
    const event: AudioEvent = {
      stripId: track.id,
      bufferId: clip.takeId,
      atSec,
      offsetSec: clip.offsetSec,
      durationSec: Math.min(clip.lengthSec, room),
      fadeInSec: clip.fadeInSec,
      fadeOutSec: cutShort ? 0 : clip.fadeOutSec,
    };
    const last = events.at(-1);
    if (
      last &&
      last.bufferId === event.bufferId &&
      last.fadeOutSec === 0 &&
      event.fadeInSec === 0 &&
      Math.abs(last.atSec + last.durationSec - event.atSec) < JOIN_SEC &&
      Math.abs(last.offsetSec + last.durationSec - event.offsetSec) < JOIN_SEC
    ) {
      events[events.length - 1] = {
        ...last,
        durationSec: event.atSec + event.durationSec - last.atSec,
        fadeOutSec: event.fadeOutSec,
      };
    } else {
      events.push(event);
    }
  });
  return events;
}

function drumHits(track: DrumTrack, beat: StudioProject): DrumHit[] {
  const hits: DrumHit[] = [];
  const stepSec = stepDurationSec(beat.bpm);
  const mixes = beat.slots.map((loop) => mixLoop(loop));
  for (const clip of track.clips) {
    const pattern = mixes[clip.slot];
    if (!pattern) continue;
    const loopSteps = pattern.bars * STEPS_PER_BAR;
    const first = Math.round(clip.start * STEPS_PER_BEAT);
    const offset = Math.round(clip.offset * STEPS_PER_BEAT);
    const count = Math.round(clip.length * STEPS_PER_BEAT);
    for (let n = 0; n < count; n += 1) {
      const step = (offset + n) % loopSteps;
      const atSec = (first + n) * stepSec + swingDelaySec(step, beat.swing, stepSec);
      pattern.lanes.forEach((lane, pad) => {
        const velocity = lane[step] ?? 0;
        if (velocity > 0) hits.push({ pad, velocity, atSec });
      });
    }
  }
  return hits.sort((a, b) => a.atSec - b.atSec);
}

function noteEvents(track: NoteTrack, beatSec: number): NoteEvent[] {
  return track.clips.flatMap((clip) =>
    heardNotes(clip).map((note) => ({
      stripId: track.id,
      midi: note.midi,
      velocity: note.velocity,
      atSec: (clip.start + note.start - clip.offset) * beatSec,
      // A note does not outlast its clip.
      durationSec: Math.min(note.length, clip.offset + clip.length - note.start) * beatSec,
    })),
  );
}

export function buildScore(tracks: Tracks, beat: StudioProject): SongScore {
  const beatSec = secPerBeat(beat.bpm);
  const drums = tracks.find((track): track is DrumTrack => track.kind === 'drums');
  const instruments = tracks.filter((track): track is NoteTrack => track.kind === 'notes');
  return {
    events: tracks.flatMap((track) => (track.kind === 'audio' ? audioEvents(track, beatSec) : [])),
    hits: drums ? drumHits(drums, beat) : [],
    drumStripId: drums?.id ?? '',
    instruments: new Map(instruments.map((track) => [track.id, track.voice])),
    notes: instruments
      .flatMap((track) => noteEvents(track, beatSec))
      .sort((a, b) => a.atSec - b.atSec),
    rides: new Map(),
    secPerBeat: beatSec,
    beatsPerBar: BEATS_PER_BAR,
    endSec: songEnd(tracks, beat.bpm) * beatSec,
  };
}

/** The tracks that can be heard. When anything is soloed, only soloed tracks sound, muted or not. */
export function audibleTracks(tracks: Tracks): Set<string> {
  const solo = tracks.some((track) => track.soloed);
  return new Set(
    tracks.filter((track) => (solo ? track.soloed : !track.muted)).map((track) => track.id),
  );
}

/** Each track's place in the mix. */
export function stripSettings(tracks: Tracks): Map<string, StripSettings> {
  const audible = audibleTracks(tracks);
  return new Map(
    tracks.map((track) => [
      track.id,
      {
        volume: track.volume,
        pan: track.pan,
        audible: audible.has(track.id),
        effects: track.effects,
      },
    ]),
  );
}
