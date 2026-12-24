/** Making songs, and reading them back from the device. */
import { clamp } from '@/lib/audio-math';
import { changePad, normalizePad } from '../pads';
import { defaultProject, parseProject } from '../project';
import { SLOT_COUNT, type StudioProject } from '../types';
import { repairLayers } from './comp';
import { tidyName } from './edit';
import { changeEq, changeGroup, tidyPitches, turned } from './effects';
import {
  COMPRESSOR_RANGE,
  DE_ESSER_RANGE,
  DEFAULT_SPACE,
  DRIVE_RANGE,
  GATE_RANGE,
  MAX_REPEATS,
  NO_EFFECTS,
  REVERBS,
  RIDE_PARAMS,
  type Equaliser,
  type RideParam,
  type SongSpace,
  type TrackEffects,
} from '@/engine/fx/types';
import { DEFAULT_VELOCITY, INSTRUMENT_IDS } from '@/engine/keys/types';
import {
  BAND_RANGE,
  BANDS_RANGE,
  MASTER_RANGE,
  NO_MASTER,
  type Master,
  type MasterBand,
} from '@/engine/master/types';
import { MAX_BPM } from '@/engine/sequencer/types';
import { newId } from './ids';
import { HIGHEST_NOTE, LOWEST_NOTE, sortNotes } from './notes';
import { maxBeat } from './time';
import {
  BEATS_PER_BAR,
  DEFAULT_VOLUME,
  MAX_ADDED_TRACKS,
  MAX_BACKING,
  MAX_BACKING_STEPS,
  MAX_CLIP_NOTES,
  MAX_LINE_POINTS,
  MAX_PINS,
  MAX_SHIFT,
  MAX_TUNING_MS,
  MIN_NOTE_BEATS,
  NO_CLEAN,
  NO_TUNING,
  SCALE_MODES,
  type Automation,
  type AutomationPoint,
  type BackingVoice,
  type Clean,
  type ClipLayer,
  type NotePin,
  type TrackSample,
  type Tuning,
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
    effects: NO_EFFECTS,
    automation: {},
    clips,
  };
}

/** A beat without the pads whose recordings the song does not have: they play the kit's sound again. */
function withPadsFrom(beat: StudioProject, takes: readonly Take[]): StudioProject {
  let kept = beat;
  beat.pads?.forEach((pad, index) => {
    if (pad && !takes.some((take) => take.id === pad.takeId)) kept = changePad(kept, index, null);
  });
  return kept;
}

function songWith(name: string, beat: StudioProject, clips: readonly DrumClip[]): SongDoc {
  const now = Date.now();
  return {
    version: 4,
    id: newId(),
    name,
    createdAt: now,
    updatedAt: now,
    beat: { ...withPadsFrom(beat, []), song: [] },
    tracks: [drumTrack(clips)],
    cycle: DEFAULT_CYCLE,
    scale: null,
    space: DEFAULT_SPACE,
    master: NO_MASTER,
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

/** The end of the longest song at the fastest tempo. A slower one can be chosen later, and moves nothing. */
const LAST_BEAT = maxBeat(MAX_BPM);
/** Beats. Clips side by side can be this far over each other from adding up. */
const ROUNDING = 1e-6;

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
  const startSec = number(value['startSec'], 0, 0, frames / sampleRate);
  return {
    id,
    name: tidyName(String(value['name'] ?? '')) ?? 'Recording',
    kind: value['kind'] === 'import' ? 'import' : 'recording',
    sampleRate,
    frames,
    channels: value['channels'] === 2 ? 2 : 1,
    createdAt: number(value['createdAt'], 0, 0, Number.MAX_SAFE_INTEGER),
    ...(startSec > 0 && { startSec }),
  };
}

function readDrumClip(value: Fields): DrumClip | null {
  const slot = value['slot'];
  const start = number(value['start'], 0, 0, LAST_BEAT);
  const length = number(value['length'], 0, 0, LAST_BEAT - start);
  if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot >= SLOT_COUNT)
    return null;
  if (length <= 0) return null;
  return {
    id: text(value['id']) ?? newId(),
    start,
    length,
    offset: number(value['offset'], 0, 0, 1e6),
    slot,
  };
}

function readLayer(value: Fields, takes: ReadonlyMap<string, Take>): ClipLayer | null {
  const takeId = text(value['takeId']);
  if (takeId === null || !takes.has(takeId)) return null;
  const shiftSec = number(value['shiftSec'], 0, -1e6, 1e6);
  return { id: text(value['id']) ?? newId(), takeId, shiftSec };
}

function readAudioClip(value: Fields, takes: ReadonlyMap<string, Take>): AudioClip | null {
  const take = takes.get(text(value['takeId']) ?? '');
  if (!take) return null;
  const whole = take.frames / take.sampleRate;
  const offsetSec = number(value['offsetSec'], 0, 0, whole);
  const lengthSec = number(value['lengthSec'], 0, 0, whole - offsetSec);
  if (lengthSec <= 0) return null;
  const fadeInSec = number(value['fadeInSec'], 0, 0, lengthSec);
  const saved = list(value['layers']).flatMap((layer) => readLayer(layer, takes) ?? []);
  const layers = repairLayers(saved, take.id);
  return {
    id: text(value['id']) ?? newId(),
    start: number(value['start'], 0, 0, LAST_BEAT),
    takeId: take.id,
    offsetSec,
    lengthSec,
    fadeInSec,
    fadeOutSec: number(value['fadeOutSec'], 0, 0, lengthSec - fadeInSec),
    ...(layers && { layers }),
    ...(value['blend'] === true && { blend: true }),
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
  const start = number(value['start'], 0, 0, LAST_BEAT);
  const length = number(value['length'], 0, 0, LAST_BEAT - start);
  if (length <= 0) return null;
  return {
    id: text(value['id']) ?? newId(),
    start,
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
  return { root, mode: SCALE_MODES.find((mode) => mode === scale?.['mode']) ?? 'major' };
}

const real = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

/** A group of knobs as it was saved, for changeGroup: only what can be one of them. */
function switched(value: unknown): Record<string, never> {
  const saved = Object.entries(fields(value) ?? {}).filter(([key, entry]) =>
    key === 'on' ? typeof entry === 'boolean' : typeof entry === 'number',
  );
  return Object.fromEntries(saved) as Record<string, never>;
}

function readEq(value: unknown): Equaliser {
  return changeEq(NO_EFFECTS.eq, switched(value));
}

function readEffects(value: unknown): TrackEffects {
  const saved = fields(value) ?? {};
  const was = NO_EFFECTS;
  return {
    gate: changeGroup(was.gate, switched(saved['gate']), GATE_RANGE),
    eq: readEq(saved['eq']),
    deEsser: changeGroup(was.deEsser, switched(saved['deEsser']), DE_ESSER_RANGE),
    compressor: changeGroup(was.compressor, switched(saved['compressor']), COMPRESSOR_RANGE),
    drive: changeGroup(was.drive, switched(saved['drive']), DRIVE_RANGE),
    reverb: number(saved['reverb'], 0, 0, 1),
    delay: number(saved['delay'], 0, 0, 1),
  };
}

function readAutomation(value: unknown): Automation {
  const saved = fields(value);
  const lines: Partial<Record<RideParam, AutomationPoint[]>> = {};
  for (const param of RIDE_PARAMS) {
    const points = list(saved?.[param])
      .flatMap((point): AutomationPoint[] => {
        const beat = number(point['beat'], -1, -1, 1e6);
        const height = number(point['value'], NaN, param === 'pan' ? -1 : 0, 1);
        if (beat < 0 || Number.isNaN(height)) return [];
        return [{ id: text(point['id']) ?? newId(), beat, value: height }];
      })
      .sort((a, b) => a.beat - b.beat)
      .slice(0, MAX_LINE_POINTS);
    if (points.length > 0) lines[param] = points;
  }
  return lines;
}

function readTuning(value: unknown): Tuning {
  const saved = fields(value);
  return {
    on: saved?.['on'] === true,
    strength: number(saved?.['strength'], NO_TUNING.strength, 0, 1),
    speedMs: number(saved?.['speedMs'], NO_TUNING.speedMs, 0, MAX_TUNING_MS),
    notes: Array.isArray(saved?.['notes']) ? tidyPitches(saved['notes']) : null,
    vibrato: number(saved?.['vibrato'], NO_TUNING.vibrato, 0, 1),
    shift: number(saved?.['shift'], 0, -MAX_SHIFT, MAX_SHIFT),
    formant: number(saved?.['formant'], 0, -MAX_SHIFT, MAX_SHIFT),
  };
}

function readClean(value: unknown): Clean {
  return changeGroup(NO_CLEAN, switched(value), { amount: { min: 0, max: 1 } });
}

function readBacking(value: unknown): BackingVoice[] {
  return list(value)
    .slice(0, MAX_BACKING)
    .map((voice) => ({
      id: text(voice['id']) ?? newId(),
      steps: Math.round(number(voice['steps'], 0, -MAX_BACKING_STEPS, MAX_BACKING_STEPS)),
      level: number(voice['level'], 0.6, 0, 1),
      pan: number(voice['pan'], 0, -1, 1),
    }));
}

function readPins(value: unknown, takes: ReadonlyMap<string, Take>): AudioTrack['pins'] {
  const pins: Record<string, NotePin[]> = {};
  for (const [takeId, saved] of Object.entries(fields(value) ?? {})) {
    const take = takes.get(takeId);
    if (!take) continue;
    const whole = take.frames / take.sampleRate;
    const kept = list(saved)
      .flatMap((pin): NotePin[] => {
        const startSec = number(pin['startSec'], -1, -1, whole);
        const lengthSec = number(pin['lengthSec'], 0, 0, whole - Math.max(0, startSec));
        const midi = number(pin['midi'], -1, -1, HIGHEST_NOTE);
        if (startSec < 0 || lengthSec <= 0 || midi < LOWEST_NOTE) return [];
        return [{ id: text(pin['id']) ?? newId(), startSec, lengthSec, midi }];
      })
      .sort((a, b) => a.startSec - b.startSec)
      .slice(0, MAX_PINS);
    if (kept.length > 0) pins[takeId] = kept;
  }
  return pins;
}

function readSample(value: unknown, takes: ReadonlyMap<string, Take>): TrackSample | null {
  const saved = fields(value);
  const sound = normalizePad(saved?.['sound']);
  if (!sound || !takes.has(sound.takeId)) return null;
  return { sound, rootMidi: number(saved?.['rootMidi'], 60, LOWEST_NOTE, HIGHEST_NOTE) };
}

function readMaster(value: unknown): Master {
  const saved = fields(value) ?? {};
  const bands = fields(saved['bands']) ?? {};
  const was = NO_MASTER;
  const knob = (key: keyof typeof MASTER_RANGE) =>
    turned(was[key], real(saved[key]), MASTER_RANGE[key]);
  const split = (key: keyof typeof BANDS_RANGE) =>
    turned(was.bands[key], real(bands[key]), BANDS_RANGE[key]);
  const band = (key: 'low' | 'mid' | 'high'): MasterBand => {
    const each = fields(bands[key]) ?? {};
    const at = (what: keyof MasterBand) =>
      turned(was.bands[key][what], real(each[what]), BAND_RANGE[what]);
    return { thresholdDb: at('thresholdDb'), ratio: at('ratio'), gainDb: at('gainDb') };
  };
  return {
    on: saved['on'] === true,
    eq: readEq(saved['eq']),
    bands: {
      on: bands['on'] === true,
      lowHz: split('lowHz'),
      highHz: split('highHz'),
      attackMs: split('attackMs'),
      releaseMs: split('releaseMs'),
      low: band('low'),
      mid: band('mid'),
      high: band('high'),
    },
    compressor: changeGroup(was.compressor, switched(saved['compressor']), COMPRESSOR_RANGE),
    drive: knob('drive'),
    width: knob('width'),
    gainDb: knob('gainDb'),
    ceilingDb: knob('ceilingDb'),
  };
}

function readSpace(value: unknown): SongSpace {
  const saved = fields(value);
  return {
    reverb: REVERBS.find((kind) => kind === saved?.['reverb']) ?? DEFAULT_SPACE.reverb,
    delayBeats: number(saved?.['delayBeats'], DEFAULT_SPACE.delayBeats, 0.125, 4),
    delayRepeats: number(saved?.['delayRepeats'], DEFAULT_SPACE.delayRepeats, 0, MAX_REPEATS),
  };
}

function readSettings(value: Fields, fallbackName: string) {
  return {
    id: text(value['id']) ?? newId(),
    name: tidyName(String(value['name'] ?? '')) ?? fallbackName,
    volume: number(value['volume'], DEFAULT_VOLUME, 0, 1),
    pan: number(value['pan'], 0, -1, 1),
    muted: value['muted'] === true,
    soloed: value['soloed'] === true,
    effects: readEffects(value['effects']),
    automation: readAutomation(value['automation']),
  };
}

const inOrder = (a: { start: number }, b: { start: number }) => a.start - b.start;

/**
 * In order, each ending where the next begins. The editor never lets loops or notes lie on top of
 * each other. A file made by hand could, thousands deep, and playing them all would bring the app
 * down each time it opened that song.
 */
function oneAtATime<C extends DrumClip | NoteClip>(clips: C[]): C[] {
  return clips.sort(inOrder).flatMap((clip, index) => {
    const room = (clips[index + 1]?.start ?? Infinity) - clip.start;
    if (clip.length <= room + ROUNDING) return [clip];
    return room > 0 ? [{ ...clip, length: room }] : [];
  });
}

/**
 * A song as read back from the device. Like parseProject it never throws: what
 * can be repaired is, clips that point at nothing are left out, and null means
 * it is not a song this version can read (it must then be left alone, since a
 * newer version of the app may have written it).
 */
export function parseSong(value: unknown): SongDoc | null {
  const record = fields(value);
  const id = text(record?.['id']);
  if (!record || ![1, 2, 3, 4].includes(record['version'] as number) || id === null) return null;

  const beat = parseProject(JSON.stringify(record['beat'] ?? null)) ?? defaultProject();
  const takes = list(record['takes']).flatMap((entry) => readTake(entry) ?? []);
  const known = new Map(takes.map((take) => [take.id, take]));

  const saved = list(record['tracks']);
  const savedDrums = saved.find((track) => track['kind'] === 'drums');
  const drums: DrumTrack = savedDrums
    ? {
        kind: 'drums',
        ...readSettings(savedDrums, 'Drums'),
        clips: oneAtATime(list(savedDrums['clips']).flatMap((clip) => readDrumClip(clip) ?? [])),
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
            sample: readSample(track['sample'], known),
            clips: oneAtATime(list(track['clips']).flatMap((clip) => readNoteClip(clip) ?? [])),
          }
        : {
            kind: 'audio',
            clean: readClean(track['clean']),
            tuning: readTuning(track['tuning']),
            backing: readBacking(track['backing']),
            pins: readPins(track['pins'], known),
            ...readSettings(track, `Audio ${index + 1}`),
            clips: list(track['clips'])
              .flatMap((clip) => readAudioClip(clip, known) ?? [])
              .sort(inOrder),
          },
    );

  const cycle = fields(record['cycle']);
  const start = number(cycle?.['start'], DEFAULT_CYCLE.start, 0, LAST_BEAT);
  const end = number(cycle?.['end'], DEFAULT_CYCLE.end, 0, LAST_BEAT);
  const createdAt = number(record['createdAt'], 0, 0, Number.MAX_SAFE_INTEGER);
  return {
    version: 4,
    id,
    name: tidyName(String(record['name'] ?? '')) ?? 'My song',
    createdAt,
    updatedAt: number(record['updatedAt'], createdAt, 0, Number.MAX_SAFE_INTEGER),
    beat: { ...withPadsFrom(beat, takes), song: [] },
    tracks: [drums, ...added],
    scale: readScale(record['scale']),
    space: readSpace(record['space']),
    master: readMaster(record['master']),
    cycle: end > start ? { on: cycle?.['on'] === true, start, end } : DEFAULT_CYCLE,
    takes,
  };
}
