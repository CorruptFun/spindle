/** Recordings played as instruments. Pure, like edit.ts: the very same tracks come back when nothing changed. */
import type { PcmAudio } from '@/engine/core/types';
import type { InstrumentSound, NoteEvent } from '@/engine/tracks/types';
import { clamp } from '@/lib/audio-math';
import { MAX_PAD_SEC, MIN_PAD_SEC, normalizePad, soundStart } from '../pads';
import { PLAIN_PAD, type OwnPad } from '../types';
import { addNoteTrack, mapTrack, withSound } from './edit';
import { newId } from './ids';
import { HIGHEST_NOTE, LOWEST_NOTE } from './notes';
import { takeSeconds, type NoteTrack, type Take, type Tracks, type TrackSample } from './types';

/** The key for a sound that has no pitch of its own: a clap, a door. */
export const PLAIN_ROOT = 60;

/** A sample with its values where they can go. Null when it makes no sense, or the song has no such recording. */
export function tidySample(
  { sound, rootMidi }: TrackSample,
  takes: readonly Take[],
): TrackSample | null {
  const tidy = normalizePad(sound);
  const take = tidy && takes.find((each) => each.id === tidy.takeId);
  if (!take || !Number.isFinite(rootMidi)) return null;
  const end = takeSeconds(take);
  const startSec = clamp(tidy.startSec, 0, Math.max(0, end - MIN_PAD_SEC));
  return {
    sound: {
      ...tidy,
      startSec,
      lengthSec: Math.min(tidy.lengthSec, end - startSec),
      // Its keys say how long it lasts, and it is on no pad that could be in a group.
      fitBeats: null,
      group: 0,
    },
    rootMidi: clamp(rootMidi, LOWEST_NOTE, HIGHEST_NOTE),
  };
}

/** A recording for an instrument track to play, or with null the voice it had before. */
export function setSample(
  tracks: Tracks,
  trackId: string,
  sample: TrackSample | null,
  takes: readonly Take[],
): Tracks {
  const next = sample && tidySample(sample, takes);
  if (sample && !next) return tracks;
  return mapTrack(tracks, trackId, (track) => {
    if (track.kind !== 'notes' || isSame(track.sample, next)) return track;
    return withSound(tracks, track, { sample: next });
  });
}

/** The sound as it was recorded, at another key. How much it is off a key stays: that is how it was sung. */
export function withRootKey(sample: TrackSample, key: number): TrackSample {
  return { ...sample, rootMidi: key + sample.rootMidi - Math.round(sample.rootMidi) };
}

/** A stretch of a recording to be played, from the first sound in it and no longer than a sound can be. */
export function partOfTake(
  take: Take,
  audio: PcmAudio,
  startSec: number,
  lengthSec: number,
  name = take.name,
): OwnPad {
  const end = clamp(startSec + lengthSec, MIN_PAD_SEC, takeSeconds(take));
  const from = clamp(startSec, 0, Math.max(0, end - MIN_PAD_SEC));
  const part = audio.channels.map((samples) =>
    samples.subarray(Math.round(from * audio.sampleRate), Math.round(end * audio.sampleRate)),
  );
  const start = Math.min(from + soundStart(part, audio.sampleRate), end - MIN_PAD_SEC);
  return {
    ...PLAIN_PAD,
    takeId: take.id,
    name,
    startSec: start,
    lengthSec: Math.min(end - start, MAX_PAD_SEC),
  };
}

/** A track of its own for a sound. The same tracks when there is no room for one, or no such recording. */
export function addSampleTrack(
  tracks: Tracks,
  sample: TrackSample,
  takes: readonly Take[],
  id = newId(),
): Tracks {
  const added = addNoteTrack(tracks, 'piano', id);
  const made = added === tracks ? tracks : setSample(added, id, sample, takes);
  return made === added ? tracks : made;
}

function isSame(a: TrackSample | null, b: TrackSample | null): boolean {
  if (!a || !b) return a === b;
  const keys = Object.keys(b.sound) as (keyof OwnPad)[];
  return a.rootMidi === b.rootMidi && keys.every((key) => a.sound[key] === b.sound[key]);
}

/** The buffer a sound is cut into: another name for everything that makes it sound different. */
export function sampleBufferId(sound: OwnPad): string {
  const { takeId, startSec, lengthSec, semitones, level, reverse, mode } = sound;
  const round = mode === 'loop' ? 'round' : '';
  const way = reverse ? 'back' : '';
  return [takeId, 'sample', startSec, lengthSec, semitones, level, way, round].join('~');
}

/** What an instrument track plays its notes with. */
export function instrumentOf({ voice, sample }: NoteTrack): InstrumentSound {
  if (!sample) return voice;
  const { sound, rootMidi } = sample;
  return {
    bufferId: sampleBufferId(sound),
    rootMidi,
    loop: sound.mode === 'loop',
    held: sound.mode !== 'once',
  };
}

/** When the last of the sounds that ring to their end is over, in seconds into the song. 0 without any. */
export function ringsUntil(tracks: readonly NoteTrack[], notes: readonly NoteEvent[]): number {
  let until = 0;
  for (const { id, sample } of tracks) {
    if (sample?.sound.mode !== 'once') continue;
    const { sound, rootMidi } = sample;
    const lengthSec = Math.min(MAX_PAD_SEC, sound.lengthSec * 2 ** (-sound.semitones / 12));
    for (const { stripId, atSec, midi } of notes) {
      if (stripId === id)
        until = Math.max(until, atSec + lengthSec * 2 ** ((rootMidi - midi) / 12));
    }
  }
  return until;
}
