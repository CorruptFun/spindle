/**
 * What a recorded voice can be made into before its effects: cleaned, put in
 * tune, with single notes moved by hand and other voices beside it. Pure, like
 * edit.ts: the very same tracks come back when nothing changed.
 */
import type { VoiceRecipe } from '@/analysis/voice-recipe';
import { UNTUNED } from '@/analysis/tune';
import { clamp, faderToGain } from '@/lib/audio-math';
import { seedFromString } from '@/synth/rng';
import { findClip, mapTrack } from './edit';
import { sameTuning, turned } from './effects';
import { newId } from './ids';
import { HIGHEST_NOTE, LOWEST_NOTE, scaleNotes } from './notes';
import { isAudioClip } from './time';
import {
  MAX_BACKING,
  MAX_BACKING_STEPS,
  MAX_PINS,
  type AudioClip,
  type AudioTrack,
  type BackingVoice,
  type NotePin,
  type Scale,
  type Tracks,
  type Tuning,
} from './types';

/** The notes a track is tuned to: its own, or those of the song's scale. Null for all twelve. */
export function tunedNotes(tuning: Tuning, scale: Scale | null): readonly number[] | null {
  return tuning.notes ?? scaleNotes(scale);
}

/** The notes that voices beside this one can sing: the song's, else the track's own. Null for all twelve. */
export function backingNotes(track: AudioTrack, scale: Scale | null): readonly number[] | null {
  return scaleNotes(scale) ?? (track.tuning.on ? track.tuning.notes : null);
}

/* Made versions */

/**
 * What has to be done to a take before it is played on a track. Null when it is
 * played as it was recorded.
 */
export function voiceRecipe(
  track: AudioTrack,
  takeId: string,
  scale: Scale | null,
): VoiceRecipe | null {
  const { clean, tuning, backing } = track;
  const pins = track.pins[takeId] ?? [];
  const cleaning = clean.on && clean.amount > 0;
  const tuned = doesSomething(tuning);
  if (!cleaning && !tuned && pins.length === 0 && backing.length === 0) return null;
  const { strength, vibrato, shift, formant, speedMs } = tuning;
  return {
    clean: cleaning ? clean.amount : 0,
    tune: {
      ...UNTUNED,
      // How fast a note is reached goes for the pinned ones as well, tuning or not.
      speedMs,
      ...(tuned && { strength, vibrato, shift, formant, notes: tunedNotes(tuning, scale) }),
      pins,
    },
    backing:
      backing.length === 0
        ? null
        : {
            notes: backingNotes(track, scale),
            parts: backing.map(({ id, steps, level, pan }) => ({
              steps,
              pan,
              gain: faderToGain(level),
              seed: seedFromString(id),
            })),
          },
  };
}

/**
 * The buffer of a take made that way: another name for everything that makes it
 * sound different. Null when it is played as it was recorded.
 */
export function voiceBufferId(
  track: AudioTrack,
  takeId: string,
  scale: Scale | null,
): string | null {
  const { clean, tuning, backing } = track;
  const pins = track.pins[takeId] ?? [];
  const name = [takeId];
  if (clean.on && clean.amount > 0) name.push('clean', `${clean.amount}`);
  if (doesSomething(tuning)) {
    const { strength, speedMs, vibrato, shift, formant } = tuning;
    const notes = tunedNotes(tuning, scale)?.join('-') ?? 'any';
    name.push('tuned', ...[strength, speedMs, vibrato, shift, formant].map(String), notes);
  }
  if (pins.length > 0) name.push('pins', `${tuning.speedMs}`, nameOfPins(pins));
  if (backing.length > 0) {
    const notes = backingNotes(track, scale)?.join('-') ?? 'any';
    const voices = backing.map(({ id, steps, level, pan }) => [id, steps, level, pan].join('/'));
    name.push('with', ...voices, 'in', notes);
  }
  return name.length > 1 ? name.join('~') : null;
}

function doesSomething({ on, strength, vibrato, shift, formant }: Tuning): boolean {
  return on && (strength > 0 || vibrato < 1 || shift !== 0 || formant !== 0);
}

const pinNames = new WeakMap<readonly NotePin[], string>();

/** Short, since there can be thousands. Asked for often, and worked out once. */
function nameOfPins(pins: readonly NotePin[]): string {
  let name = pinNames.get(pins);
  if (name === undefined) {
    const all = pins.map((pin) => [pin.startSec, pin.lengthSec, pin.midi].join()).join(';');
    name = [pins.length, seedFromString(all), seedFromString(`again ${all}`)]
      .map((part) => part.toString(36))
      .join('-');
    pinNames.set(pins, name);
  }
  return name;
}

/* Tuning */

export interface TuningPreset {
  readonly id: string;
  readonly name: string;
  readonly tuning: Pick<Tuning, 'strength' | 'speedMs' | 'vibrato'>;
}

/** How far and how fast a voice goes to its notes. Which notes, and how high, stays as it is. */
export const TUNING_PRESETS: readonly TuningPreset[] = [
  { id: 'natural', name: 'Natural', tuning: { strength: 0.8, speedMs: 80, vibrato: 1 } },
  { id: 'tight', name: 'Tight', tuning: { strength: 1, speedMs: 20, vibrato: 0.5 } },
  { id: 'robot', name: 'Robot', tuning: { strength: 1, speedMs: 0, vibrato: 0 } },
];

/** The preset that a track is set to. Null for settings of one's own. */
export function tuningPresetOf(tuning: Tuning): TuningPreset | null {
  const { notes, shift, formant, on } = tuning;
  return (
    TUNING_PRESETS.find((preset) =>
      sameTuning({ ...preset.tuning, notes, shift, formant, on }, tuning),
    ) ?? null
  );
}

/* Backing voices */

export type NewVoice = Omit<BackingVoice, 'id'>;

export interface BackingPreset {
  readonly id: string;
  /** Plain words for what it adds. */
  readonly name: string;
  /** `octave` is how many steps of the scale make one. */
  readonly voices: (octave: number) => readonly NewVoice[];
  /** What it means depends on the scale, so there has to be one. */
  readonly needsScale: boolean;
}

const voice = (steps: number, level: number, pan = 0): NewVoice => ({ steps, level, pan });

/** Levels are well under the voice itself, as they would be in a finished song. */
export const BACKING_PRESETS: readonly BackingPreset[] = [
  { id: 'double', name: 'Double', needsScale: false, voices: () => [voice(0, 0.6)] },
  {
    id: 'wide',
    name: 'Wide double',
    needsScale: false,
    voices: () => [voice(0, 0.6, -0.8), voice(0, 0.6, 0.8)],
  },
  { id: 'third-above', name: 'Third above', needsScale: true, voices: () => [voice(2, 0.6, 0.3)] },
  {
    id: 'third-below',
    name: 'Third below',
    needsScale: true,
    voices: () => [voice(-2, 0.6, -0.3)],
  },
  { id: 'low-octave', name: 'Low octave', needsScale: true, voices: (o) => [voice(-o, 0.55)] },
  {
    id: 'choir',
    name: 'Choir',
    needsScale: true,
    voices: (octave) => [
      voice(0, 0.55, 0.25),
      voice(2, 0.55, -0.6),
      voice(4, 0.5, 0.65),
      voice(-octave, 0.5, -0.2),
    ],
  },
];

/** Where a voice goes that is added alone: to the side with less on it, further out when it gets crowded. */
function placeBeside({ backing }: AudioTrack): number {
  const leaning = backing.reduce((sum, { pan }) => sum + pan, 0);
  return (leaning < 0 ? 1 : -1) * (backing.length < 2 ? 0.4 : 0.75);
}

/**
 * The voices that a preset, or a number of steps, would add to a track. When
 * they cannot be added: `full` is more than a track can have, `scale` that it
 * takes a scale to say what they sing.
 */
export function newBacking(
  track: AudioTrack,
  what: string | number,
  scale: Scale | null,
): readonly NewVoice[] | 'full' | 'scale' {
  const has = track.backing.length;
  let voices: readonly NewVoice[];
  if (typeof what === 'number') {
    const steps = clamp(Math.round(what) || 0, -MAX_BACKING_STEPS, MAX_BACKING_STEPS);
    voices = [voice(steps, 0.6, steps === 0 ? 0 : placeBeside(track))];
  } else {
    const preset = BACKING_PRESETS.find(({ id }) => id === what);
    if (!preset) return [];
    const octave = backingNotes(track, scale)?.length ?? 12;
    if (preset.needsScale && octave > MAX_BACKING_STEPS) return 'scale';
    voices = preset.voices(octave);
  }
  return has + voices.length > MAX_BACKING ? 'full' : voices;
}

/** Add the voices of a preset, or one so many steps of the scale away. All of them or none. */
export function addBacking(
  tracks: Tracks,
  trackId: string,
  what: string | number,
  scale: Scale | null,
): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    if (track.kind !== 'audio') return track;
    const voices = newBacking(track, what, scale);
    if (typeof voices === 'string' || voices.length === 0) return track;
    const added = voices.map((each) => ({ id: newId(), ...each }));
    return { ...track, backing: [...track.backing, ...added] };
  });
}

export function changeBacking(
  tracks: Tracks,
  trackId: string,
  voiceId: string,
  change: Partial<NewVoice>,
): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    if (track.kind !== 'audio') return track;
    let changed = false;
    const backing = track.backing.map((was) => {
      if (was.id !== voiceId) return was;
      const reach = { min: -MAX_BACKING_STEPS, max: MAX_BACKING_STEPS };
      const next: BackingVoice = {
        id: was.id,
        steps: Math.round(turned(was.steps, change.steps, reach)) || 0,
        level: turned(was.level, change.level, { min: 0, max: 1 }),
        pan: turned(was.pan, change.pan, { min: -1, max: 1 }),
      };
      const same = next.steps === was.steps && next.level === was.level && next.pan === was.pan;
      changed ||= !same;
      return same ? was : next;
    });
    return changed ? { ...track, backing } : track;
  });
}

export function removeBacking(tracks: Tracks, trackId: string, voiceId: string): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    if (track.kind !== 'audio') return track;
    const backing = track.backing.filter(({ id }) => id !== voiceId);
    return backing.length === track.backing.length ? track : { ...track, backing };
  });
}

/* Notes moved by hand */

/** Where a note lies in its take, in seconds. */
export type NoteSpan = Pick<NotePin, 'startSec' | 'lengthSec'>;

/** Less of a pin than this is not worth keeping when another one takes its place. */
const SHORTEST_PIN_SEC = 0.03;

const endOf = ({ startSec, lengthSec }: NoteSpan) => startSec + lengthSec;
const holds = (span: NoteSpan, { startSec, lengthSec }: NoteSpan) => {
  const middle = startSec + lengthSec / 2;
  return middle >= span.startSec && middle < endOf(span);
};
/** The same note, even if one of the two was heard a little longer than the other. */
const sameNote = (a: NoteSpan, b: NoteSpan) => holds(a, b) || holds(b, a);

/** The pin that a sung note has been given, if any. */
export function pinOf(track: AudioTrack, takeId: string, note: NoteSpan): NotePin | null {
  return track.pins[takeId]?.find((pin) => sameNote(pin, note)) ?? null;
}

/** `pins` with these in place of whatever was there. */
function withPins(pins: readonly NotePin[], added: readonly NotePin[]): readonly NotePin[] {
  let kept = [...pins];
  for (const pin of added) {
    kept = kept.flatMap((was): NotePin[] => {
      if (sameNote(was, pin)) return [];
      // Two notes cannot be sung at once: what they share goes to the new one.
      const startSec = holds(pin, { startSec: was.startSec, lengthSec: 0 })
        ? endOf(pin)
        : was.startSec;
      const end = was.startSec < pin.startSec ? Math.min(endOf(was), pin.startSec) : endOf(was);
      if (startSec === was.startSec && end === endOf(was)) return [was];
      return end - startSec < SHORTEST_PIN_SEC
        ? []
        : [{ ...was, startSec, lengthSec: end - startSec }];
    });
  }
  return [...kept, ...added].sort((a, b) => a.startSec - b.startSec);
}

function changePins(
  tracks: Tracks,
  trackId: string,
  takeId: string,
  change: (pins: readonly NotePin[]) => readonly NotePin[],
): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    if (track.kind !== 'audio') return track;
    const was = track.pins[takeId] ?? [];
    const next = change(was);
    if (next === was || next.length > MAX_PINS) return track;
    const pins = { ...track.pins, [takeId]: next };
    if (next.length === 0) delete pins[takeId];
    return { ...track, pins };
  });
}

/** Put a sung note on a pitch, whatever the tuning does. One it had before goes. */
export function setPin(
  tracks: Tracks,
  trackId: string,
  takeId: string,
  note: NoteSpan,
  midi: number,
): Tracks {
  const startSec = Math.max(0, note.startSec);
  const lengthSec = endOf(note) - startSec;
  if (!Number.isFinite(midi) || !(lengthSec > 0) || !Number.isFinite(lengthSec)) return tracks;
  return changePins(tracks, trackId, takeId, (pins) => {
    const was = pins.find((pin) => sameNote(pin, note));
    const pin: NotePin = {
      id: was?.id ?? newId(),
      startSec,
      lengthSec,
      midi: clamp(midi, LOWEST_NOTE, HIGHEST_NOTE),
    };
    const same = was?.midi === pin.midi && was.startSec === startSec && was.lengthSec === lengthSec;
    return same ? pins : withPins(pins, [pin]);
  });
}

/** Give a note back to the tuning, or to where it was sung. */
export function removePin(tracks: Tracks, trackId: string, takeId: string, pinId: string): Tracks {
  return changePins(tracks, trackId, takeId, (pins) => {
    const kept = pins.filter(({ id }) => id !== pinId);
    return kept.length === pins.length ? pins : kept;
  });
}

export function clearPins(tracks: Tracks, trackId: string, takeId: string): Tracks {
  return changePins(tracks, trackId, takeId, (pins) => (pins.length === 0 ? pins : []));
}

/**
 * After a clip has gone from one track to another: the notes that were moved in
 * it go with it. `before` is the song when it was still on its old track.
 */
export function carryPins(tracks: Tracks, before: Tracks, clipId: string): Tracks {
  const from = findClip(before, clipId);
  const to = findClip(tracks, clipId);
  if (!from || !to || from.track.id === to.track.id || !isAudioClip(from.clip)) return tracks;
  const { track, clip } = from;
  if (track.kind !== 'audio') return tracks;
  const left = tracks.find(({ id }) => id === track.id);
  let carried = tracks;
  for (const takeId of takesIn(clip)) {
    const pins = track.pins[takeId] ?? [];
    const used = left?.kind === 'audio' && left.clips.some((each) => takesIn(each).has(takeId));
    const shiftSec = clip.layers?.find((layer) => layer.takeId === takeId)?.shiftSec ?? 0;
    const heard = { startSec: clip.offsetSec + shiftSec, lengthSec: clip.lengthSec };
    // With nothing of the take left behind, all of them go: the clip may be made longer again.
    const moved = used
      ? pins.filter((pin) => pin.startSec < endOf(heard) && endOf(pin) > heard.startSec)
      : pins;
    if (moved.length === 0) continue;
    carried = changePins(carried, to.track.id, takeId, (there) => withPins(there, moved));
    if (!used) carried = clearPins(carried, track.id, takeId);
  }
  return carried;
}

/** Every take that a clip has, heard or not. */
function takesIn({ takeId, layers = [] }: AudioClip): Set<string> {
  return new Set([takeId, ...layers.map((layer) => layer.takeId)]);
}
