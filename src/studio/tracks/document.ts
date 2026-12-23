/** Making songs, and reading them back from the device. */
import { clamp } from '@/lib/audio-math';
import { defaultProject, parseProject } from '../project';
import { SLOT_COUNT, type StudioProject } from '../types';
import { tidyName } from './edit';
import { DEFAULT_VELOCITY, INSTRUMENT_IDS } from '@/engine/keys/types';
import { newId } from './ids';
import { HIGHEST_NOTE, LOWEST_NOTE, sortNotes } from './notes';
import {
  BEATS_PER_BAR,
  DEFAULT_VOLUME,
  MAX_ADDED_TRACKS,
  MAX_CLIP_NOTES,
  MIN_NOTE_BEATS,
  type Note,
  type NoteClip,
  type NoteTrack,
  type Scale,
  type AudioClip,
  type AudioTrack,
  type Cycle,
  type DrumClip,
  type DrumTrack,
  type SongDoc,
  type Take,
} from './types';

const DEFAULT_CYCLE: Cycle = { on: false, start: 0, end: 4 * BEATS_PER_BAR };
/** A beat that never had a song still gives its first one something to play. */
const FIRST_CLIP_BARS = 4;

function drumTrack(clips: readonly DrumClip[]): DrumTrack {
  return {
    kind: 'drums',
    id: newId(),
    name: 'Drums',
    volume: DEFAULT_VOLUME,
    pan: 0,
    muted: false,
    soloed: false,
    clips,
  };
}

function songWith(name: string, beat: StudioProject, clips: readonly DrumClip[]): SongDoc {
  const now = Date.now();
  return {
    version: 2,
    id: newId(),
    name,
    createdAt: now,
    updatedAt: now,
    beat: { ...beat, song: [] },
    tracks: [drumTrack(clips)],
    cycle: DEFAULT_CYCLE,
    scale: null,
    takes: [],
  };
}

export function newSong(name: string): SongDoc {
  return songWith(name, defaultProject(), []);
}

/** The first song: the beat made before there were songs. Its chain of loops becomes clips, one after another. */
export function songFromBeat(beat: StudioProject, name: string): SongDoc {
  const clips: DrumClip[] = [];
  let start = 0;
  const add = (slot: number, bars: number) => {
    const length = bars * BEATS_PER_BAR;
    clips.push({ id: newId(), start, length, offset: 0, slot });
    start += length;
  };
  for (const slot of beat.song) {
    const loop = beat.slots[slot];
    if (loop) add(slot, loop.bars);
  }
  if (clips.length === 0) add(beat.activeSlot, FIRST_CLIP_BARS);
  return songWith(name, beat, clips);
}

/** The same song again under another name. It shares the recordings. */
export function copySong(song: SongDoc, name: string): SongDoc {
  const now = Date.now();
  return { ...song, id: newId(), name, createdAt: now, updatedAt: now };
}

/** `wanted`, or `wanted 2`, `wanted 3`… if it is taken. */
export function freeName(wanted: string, taken: readonly string[]): string {
  if (!taken.includes(wanted)) return wanted;
  let number = 2;
  while (taken.includes(`${wanted} ${number}`)) number += 1;
  return `${wanted} ${number}`;
}

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : null;
}

function number(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function list(value: unknown): Fields[] {
  if (!Array.isArray(value)) return [];
  return value.map(fields).filter((entry) => entry !== null);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function readTake(value: Fields): Take | null {
  const id = text(value['id']);
  const sampleRate = number(value['sampleRate'], 0, 0, 768_000);
  const frames = Math.floor(number(value['frames'], 0, 0, Number.MAX_SAFE_INTEGER));
  if (id === null || sampleRate < 1 || frames < 1) return null;
  return {
    id,
    name: tidyName(String(value['name'] ?? '')) ?? 'Recording',
    kind: value['kind'] === 'import' ? 'import' : 'recording',
    sampleRate,
    frames,
    channels: value['channels'] === 2 ? 2 : 1,
    createdAt: number(value['createdAt'], 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

function readDrumClip(value: Fields): DrumClip | null {
  const slot = value['slot'];
  const length = number(value['length'], 0, 0, 1e6);
  if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT)
    return null;
  if (length <= 0) return null;
  return {
    id: text(value['id']) ?? newId(),
    start: number(value['start'], 0, 0, 1e6),
    length,
    offset: number(value['offset'], 0, 0, 1e6),
    slot,
  };
}

function readAudioClip(value: Fields, takes: ReadonlyMap<string, Take>): AudioClip | null {
  const take = takes.get(text(value['takeId']) ?? '');
  if (!take) return null;
  const whole = take.frames / take.sampleRate;
  const offsetSec = number(value['offsetSec'], 0, 0, whole);
  const lengthSec = number(value['lengthSec'], 0, 0, whole - offsetSec);
  if (lengthSec <= 0) return null;
  const fadeInSec = number(value['fadeInSec'], 0, 0, lengthSec);
  return {
    id: text(value['id']) ?? newId(),
    start: number(value['start'], 0, 0, 1e6),
    takeId: take.id,
    offsetSec,
    lengthSec,
    fadeInSec,
    fadeOutSec: number(value['fadeOutSec'], 0, 0, lengthSec - fadeInSec),
  };
}

function readNote(value: Fields): Note | null {
  const midi = value['midi'];
  if (
    typeof midi !== 'number' ||
    !Number.isInteger(midi) ||
    midi < LOWEST_NOTE ||
    midi > HIGHEST_NOTE
  )
    return null;
  const start = number(value['start'], -1, -1, 1e6);
  const length = number(value['length'], 0, 0, 1e6);
  if (start < 0 || length <= 0) return null;
  return {
    id: text(value['id']) ?? newId(),
    midi,
    start,
    length: Math.max(MIN_NOTE_BEATS, length),
    velocity: number(value['velocity'], DEFAULT_VELOCITY, 0.01, 1),
  };
}

function readNoteClip(value: Fields): NoteClip | null {
  const length = number(value['length'], 0, 0, 1e6);
  if (length <= 0) return null;
  return {
    id: text(value['id']) ?? newId(),
    start: number(value['start'], 0, 0, 1e6),
    length,
    offset: number(value['offset'], 0, 0, 1e6),
    notes: sortNotes(list(value['notes']).flatMap((note) => readNote(note) ?? [])).slice(
      0,
      MAX_CLIP_NOTES,
    ),
  };
}

function readScale(value: unknown): Scale | null {
  const scale = fields(value);
  const root = scale?.['root'];
  if (typeof root !== 'number' || !Number.isInteger(root) || root < 0 || root > 11) return null;
  return { root, mode: scale?.['mode'] === 'minor' ? 'minor' : 'major' };
}

function readSettings(value: Fields, fallbackName: string) {
  return {
    id: text(value['id']) ?? newId(),
    name: tidyName(String(value['name'] ?? '')) ?? fallbackName,
    volume: number(value['volume'], DEFAULT_VOLUME, 0, 1),
    pan: number(value['pan'], 0, -1, 1),
    muted: value['muted'] === true,
    soloed: value['soloed'] === true,
  };
}

const inOrder = (a: { start: number }, b: { start: number }) => a.start - b.start;

/**
 * A song as read back from the device. Like parseProject it never throws: what
 * can be repaired is, clips that point at nothing are left out, and null means
 * it is not a song this version can read (it must then be left alone, since a
 * newer version of the app may have written it).
 */
export function parseSong(value: unknown): SongDoc | null {
  const record = fields(value);
  const id = text(record?.['id']);
  if (!record || (record['version'] !== 1 && record['version'] !== 2) || id === null) return null;

  const beat = parseProject(JSON.stringify(record['beat'] ?? null)) ?? defaultProject();
  const takes = list(record['takes']).flatMap((entry) => readTake(entry) ?? []);
  const known = new Map(takes.map((take) => [take.id, take]));

  const saved = list(record['tracks']);
  const savedDrums = saved.find((track) => track['kind'] === 'drums');
  const drums: DrumTrack = savedDrums
    ? {
        kind: 'drums',
        ...readSettings(savedDrums, 'Drums'),
        clips: list(savedDrums['clips'])
          .flatMap((clip) => readDrumClip(clip) ?? [])
          .sort(inOrder),
      }
    : drumTrack([]);
  const added = saved
    .filter((track) => track['kind'] === 'audio' || track['kind'] === 'notes')
    .slice(0, MAX_ADDED_TRACKS)
    .map((track, index): AudioTrack | NoteTrack =>
      track['kind'] === 'notes'
        ? {
            kind: 'notes',
            ...readSettings(track, `Instrument ${index + 1}`),
            voice: INSTRUMENT_IDS.find((voice) => voice === track['voice']) ?? 'piano',
            clips: list(track['clips'])
              .flatMap((clip) => readNoteClip(clip) ?? [])
              .sort(inOrder),
          }
        : {
            kind: 'audio',
            ...readSettings(track, `Audio ${index + 1}`),
            clips: list(track['clips'])
              .flatMap((clip) => readAudioClip(clip, known) ?? [])
              .sort(inOrder),
          },
    );

  const cycle = fields(record['cycle']);
  const start = number(cycle?.['start'], DEFAULT_CYCLE.start, 0, 1e6);
  const end = number(cycle?.['end'], DEFAULT_CYCLE.end, 0, 1e6);
  const createdAt = number(record['createdAt'], 0, 0, Number.MAX_SAFE_INTEGER);
  return {
    version: 2,
    id,
    name: tidyName(String(record['name'] ?? '')) ?? 'My song',
    createdAt,
    updatedAt: number(record['updatedAt'], createdAt, 0, Number.MAX_SAFE_INTEGER),
    beat: { ...beat, song: [] },
    tracks: [drums, ...added],
    scale: readScale(record['scale']),
    cycle: end > start ? { on: cycle?.['on'] === true, start, end } : DEFAULT_CYCLE,
    takes,
  };
}
