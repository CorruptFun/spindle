/**
 * A song as one file to hand to someone else: a zip holding `song.json` and a
 * WAV for every take.
 */
import { decodeWav, encodeWav } from '@/lib/wav';
import { readZip, zipWriter } from '@/lib/zip';
import { parseSong } from './document';
import { newId } from './ids';
import type { Automation, BackingVoice, SongDoc, Take, Track } from './types';

/** Limits far beyond any real song, so that a made-up file cannot stall the app. */
const MAX_JSON_BYTES = 32_000_000;
const MAX_TAKES = 2000;
const MAX_TRACKS = 100;
const MAX_CLIPS = 10_000;
const MAX_CLIP_LAYERS = 64;

interface Sound {
  readonly sampleRate: number;
  readonly channels: readonly Float32Array[];
}

export class MissingAudioError extends Error {
  readonly takeName: string;

  constructor(takeName: string) {
    super(`No audio for "${takeName}"`);
    this.name = 'MissingAudioError';
    this.takeName = takeName;
  }
}

export async function packProject(
  song: SongDoc,
  audioOf: (takeId: string) => Promise<Sound | null>,
): Promise<Blob> {
  // Files are numbered: a take's id is not to be trusted as a file name.
  const audio = song.takes.map((take, i) => ({ takeId: take.id, file: `audio/${i + 1}.wav` }));
  const json = JSON.stringify({ app: 'spindle', kind: 'song', song, audio });
  // A take at a time goes into the zip, so that they are not all in memory twice.
  const zip = zipWriter();
  zip.add('song.json', new TextEncoder().encode(json));
  for (const [i, take] of song.takes.entries()) {
    const sound = await audioOf(take.id);
    if (!sound?.channels[0]?.length) throw new MissingAudioError(take.name);
    zip.add(audio[i]!.file, new Uint8Array(encodeWav(sound.channels, sound.sampleRate, 32)));
  }
  return zip.finish();
}

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function reasonable(song: Fields): boolean {
  const tracks = list(song['tracks']);
  if (tracks.length > MAX_TRACKS || list(song['takes']).length > MAX_TAKES) return false;
  return tracks.every((track) => {
    const clips = list(fields(track)['clips']);
    return (
      clips.length <= MAX_CLIPS &&
      clips.every((clip) => list(fields(clip)['layers']).length <= MAX_CLIP_LAYERS)
    );
  });
}

/**
 * The sound of each take the file really holds, and the takes described by that
 * sound rather than by what the file claims. Takes without any are left out.
 */
function readSounds(
  table: unknown,
  takes: unknown,
  files: ReadonlyMap<string, Uint8Array>,
): { takes: Fields[]; audio: Map<string, { sampleRate: number; channels: Float32Array[] }> } {
  const fileOf = new Map<unknown, unknown>(
    list(table).map((row) => [fields(row)['takeId'], fields(row)['file']]),
  );
  const audio = new Map<string, { sampleRate: number; channels: Float32Array[] }>();
  const kept: Fields[] = [];
  // Each file once, or a small zip could ask for any amount of memory.
  const used = new Set<string>();
  for (const entry of list(takes)) {
    const take = fields(entry);
    const id = take['id'];
    const file = fileOf.get(id);
    if (typeof id !== 'string' || typeof file !== 'string') continue;
    if (audio.has(id) || used.has(file)) continue;
    const bytes = files.get(file);
    const sound = bytes && decodeWav(bytes);
    const frames = sound?.channels[0]?.length;
    if (!sound || !frames || sound.sampleRate > 768_000) continue;
    used.add(file);
    const channels = sound.channels.slice(0, 2);
    audio.set(id, { sampleRate: sound.sampleRate, channels });
    kept.push({ ...take, frames, sampleRate: sound.sampleRate, channels: channels.length });
  }
  return { takes: kept, audio };
}

/**
 * Voices beside a voice keep their names: each sings a little differently, which
 * comes from its name, and is to sound the same out of a file.
 */
function sameVoices(backing: readonly BackingVoice[]): BackingVoice[] {
  const names = new Set<string>();
  return backing.map((voice) => {
    const id = names.has(voice.id) ? newId() : voice.id;
    names.add(id);
    return { ...voice, id };
  });
}

/** The song with every other id made new, takes by the names given in `takeIds`. */
function renamed(song: SongDoc, takeIds: ReadonlyMap<string, string>): SongDoc {
  const takeId = (old: string) => takeIds.get(old) ?? old;
  const fresh = <T extends { readonly id: string }>(item: T): T => ({ ...item, id: newId() });
  // Clips cut from one part know each other by the names of their layers.
  const layerIds = new Map(takeIds);
  const layerId = (old: string) => {
    const id = layerIds.get(old) ?? newId();
    layerIds.set(old, id);
    return id;
  };
  const lines = (automation: Automation): Automation =>
    Object.fromEntries(
      Object.entries(automation).map(([param, points]) => [param, points.map(fresh)]),
    );
  const track = (old: Track): Track => {
    const settings = { id: newId(), automation: lines(old.automation) };
    switch (old.kind) {
      case 'drums':
        return { ...old, ...settings, clips: old.clips.map(fresh) };
      case 'notes':
        return {
          ...old,
          ...settings,
          sample: old.sample && {
            ...old.sample,
            sound: { ...old.sample.sound, takeId: takeId(old.sample.sound.takeId) },
          },
          clips: old.clips.map((clip) => ({ ...fresh(clip), notes: clip.notes.map(fresh) })),
        };
      case 'audio':
        return {
          ...old,
          ...settings,
          backing: sameVoices(old.backing),
          pins: Object.fromEntries(
            Object.entries(old.pins).map(([id, pins]) => [takeId(id), pins.map(fresh)]),
          ),
          clips: old.clips.map((clip) => ({
            ...fresh(clip),
            takeId: takeId(clip.takeId),
            ...(clip.layers && {
              layers: clip.layers.map((layer) => ({
                ...layer,
                id: layerId(layer.id),
                takeId: takeId(layer.takeId),
              })),
            }),
          })),
        };
    }
  };
  const pads = song.beat.pads?.map((pad) => {
    const id = pad && takeIds.get(pad.takeId);
    return pad && id ? { ...pad, takeId: id } : null;
  });
  return {
    ...fresh(song),
    beat: { ...song.beat, ...(pads && { pads }) },
    tracks: song.tracks.map(track),
    takes: song.takes.map((take: Take) => ({ ...take, id: takeId(take.id) })),
  };
}

/** null for anything that is not a song file this version can read. */
export function unpackProject(bytes: Uint8Array): {
  song: SongDoc;
  audio: Map<string, { sampleRate: number; channels: Float32Array[] }>;
} | null {
  const files = readZip(bytes);
  const json = files?.get('song.json');
  if (!files || !json || json.length > MAX_JSON_BYTES) return null;
  // What a stranger wrote can fail in more ways than are worth listing: deep nesting, odd objects.
  try {
    const data = fields(JSON.parse(new TextDecoder().decode(json)));
    const saved = fields(data['song']);
    if (data['app'] !== 'spindle' || data['kind'] !== 'song' || !reasonable(saved)) return null;
    const { takes, audio } = readSounds(data['audio'], saved['takes'], files);
    const song = parseSong({ ...saved, takes });
    if (!song) return null;
    const takeIds = new Map(song.takes.map((take) => [take.id, newId()]));
    return {
      song: renamed(song, takeIds),
      audio: new Map([...audio].map(([id, sound]) => [takeIds.get(id) ?? id, sound])),
    };
  } catch {
    return null;
  }
}
