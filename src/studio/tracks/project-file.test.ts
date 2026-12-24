import { describe, expect, it } from 'vitest';
import { encodeWav } from '@/lib/wav';
import { readZip, zipStored } from '@/lib/zip';
import { newSong } from './document';
import { MissingAudioError, packProject, unpackProject } from './project-file';
import type { AudioTrack, NoteTrack, SongDoc, Take, Track } from './types';
import { NO_CLEAN, NO_TUNING } from './types';
import { PLAIN_PAD } from '../types';

const take = (id: string, frames: number, channels: 1 | 2 = 1): Take => ({
  id,
  name: `Take ${id}`,
  kind: 'recording',
  sampleRate: 8000,
  frames,
  channels,
  createdAt: 5,
});

const SOUNDS = new Map([
  ['one', { sampleRate: 8000, channels: [Float32Array.of(0.5, -0.5, 1.5, 0)] }],
  [
    '../two',
    { sampleRate: 8000, channels: [Float32Array.of(0.25, 0), Float32Array.of(-0.25, 0.125)] },
  ],
]);
const audioOf = async (id: string) => SOUNDS.get(id) ?? null;

function song(): SongDoc {
  const base = newSong('Friday');
  const drums = base.tracks[0]!;
  const settings = { ...drums, volume: 0.5, clips: [] };
  const audio: AudioTrack = {
    ...settings,
    kind: 'audio',
    id: 'track-a',
    name: 'Voice',
    clean: NO_CLEAN,
    tuning: NO_TUNING,
    backing: [],
    pins: {},
    automation: { volume: [{ id: 'point-1', beat: 1, value: 0.5 }] },
    clips: [
      {
        id: 'clip-a',
        start: 0,
        takeId: 'one',
        offsetSec: 0,
        lengthSec: 4 / 8000,
        fadeInSec: 0,
        fadeOutSec: 0,
        layers: [
          { id: 'layer-1', takeId: 'one', shiftSec: 0 },
          { id: 'layer-2', takeId: '../two', shiftSec: 0 },
        ],
      },
    ],
  };
  const notes: NoteTrack = {
    ...settings,
    kind: 'notes',
    id: 'track-n',
    name: 'Keys',
    voice: 'piano',
    sample: null,
    automation: {},
    clips: [
      {
        id: 'clip-n',
        start: 0,
        length: 4,
        offset: 0,
        notes: [{ id: 'note-1', midi: 60, start: 0, length: 1, velocity: 0.5 }],
      },
    ],
  };
  const pad = {
    ...PLAIN_PAD,
    takeId: '../two',
    name: 'Pan',
    startSec: 0,
    lengthSec: 1,
    semitones: 0,
    level: 1,
  };
  return {
    ...base,
    beat: { ...base.beat, pads: [pad, null, null, null, null, null, null, null] },
    tracks: [drums, audio, notes],
    takes: [take('one', 4), take('../two', 2, 2)],
  };
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const packed = async (doc = song()) => bytesOf(await packProject(doc, audioOf));

/** Every id in a song, however deep. */
const ids = (value: unknown): string[] =>
  typeof value !== 'object' || value === null
    ? []
    : Object.entries(value).flatMap(([key, inner]) =>
        key === 'id' && typeof inner === 'string' ? [inner] : ids(inner),
      );

const audioTrack = (doc: SongDoc) => doc.tracks[1] as AudioTrack;

interface Data {
  app: string;
  kind: string;
  audio: { takeId: string; file: string }[];
  song: {
    version: number;
    name: unknown;
    takes: object[];
    tracks: { clips: Record<string, unknown>[] }[];
  };
}

/** The file with its song.json changed by hand. */
async function altered(change: (data: Data) => unknown): Promise<Uint8Array> {
  const files = readZip(await packed())!;
  const data = JSON.parse(new TextDecoder().decode(files.get('song.json')));
  const text = JSON.stringify(change(data) ?? data);
  files.set('song.json', new TextEncoder().encode(text));
  return bytesOf(zipStored([...files].map(([name, bytes]) => ({ name, bytes }))));
}

describe('project files', () => {
  it('holds the song and its sound, under names of its own', async () => {
    const files = readZip(await packed())!;
    expect([...files.keys()]).toEqual(['song.json', 'audio/1.wav', 'audio/2.wav']);
    const data = JSON.parse(new TextDecoder().decode(files.get('song.json')));
    expect([data.app, data.kind, data.song.name]).toEqual(['spindle', 'song', 'Friday']);
    expect(data.audio).toEqual([
      { takeId: 'one', file: 'audio/1.wav' },
      { takeId: '../two', file: 'audio/2.wav' },
    ]);
  });

  it('says which take has no sound', async () => {
    const failed = packProject(song(), async () => null);
    await expect(failed).rejects.toBeInstanceOf(MissingAudioError);
    await expect(failed).rejects.toMatchObject({ takeName: 'Take one' });
  });

  it('comes back with the same music under new ids', async () => {
    const doc = song();
    const read = unpackProject(await packed(doc))!;
    const out = read.song;
    const [first, second] = out.takes;
    expect(out.name).toBe('Friday');
    expect(out.takes.map((t) => t.name)).toEqual(['Take one', 'Take ../two']);
    expect(read.audio.get(first!.id)).toEqual(SOUNDS.get('one'));
    expect(read.audio.get(second!.id)).toEqual(SOUNDS.get('../two'));
    expect(read.audio.size).toBe(2);

    const clip = audioTrack(out).clips[0]!;
    expect(clip.takeId).toBe(first!.id);
    expect(clip.layers?.map((layer) => layer.takeId)).toEqual([first!.id, second!.id]);
    expect(out.beat.pads?.[0]?.takeId).toBe(second!.id);
    expect((out.tracks[2] as NoteTrack).clips[0]?.notes[0]?.midi).toBe(60);
    expect(audioTrack(out).automation.volume?.[0]?.value).toBe(0.5);

    const before = new Set(ids(doc));
    const after = ids(out);
    expect(after.filter((id) => before.has(id))).toEqual([]);
    expect(new Set(after).size).toBe(after.length);
    // song, 2 takes, 3 tracks, 2 clips, 2 layers, 1 note, 1 point
    expect(after).toHaveLength(12);
  });

  it('brings the sound of an instrument along, and what was done to a voice', async () => {
    const doc = song();
    const [drums, voice, keys] = doc.tracks as [Track, AudioTrack, NoteTrack];
    const sound = { ...PLAIN_PAD, takeId: '../two', name: 'Door', startSec: 0, lengthSec: 0.01 };
    const pin = { id: 'pin-1', startSec: 0, lengthSec: 2 / 8000, midi: 60 };
    const own: SongDoc = {
      ...doc,
      tracks: [
        drums,
        {
          ...voice,
          backing: [{ id: 'backing-1', steps: 2, level: 0.5, pan: 0 }],
          pins: { one: [pin] },
        },
        { ...keys, sample: { sound, rootMidi: 57.2 } },
      ],
    };
    const out = unpackProject(await packed(own))!.song;
    const [first, second] = out.takes.map((each) => each.id);
    expect((out.tracks[2] as NoteTrack).sample).toEqual({
      sound: { ...sound, takeId: second },
      rootMidi: 57.2,
    });
    expect(Object.keys(audioTrack(out).pins)).toEqual([first]);
    expect(audioTrack(out).pins[first!]).toMatchObject([{ midi: 60 }]);
    // Only the voices beside it keep their names: how each of them sings comes from that.
    expect(audioTrack(out).backing).toEqual([{ id: 'backing-1', steps: 2, level: 0.5, pan: 0 }]);
    const before = new Set(ids(own));
    expect(ids(out).filter((id) => before.has(id))).toEqual(['backing-1']);
  });

  it('gives two voices of one name a name each', async () => {
    const doc = song();
    const [drums, voice, keys] = doc.tracks as [Track, AudioTrack, NoteTrack];
    const twin = { id: 'same', steps: 0, level: 0.5, pan: 0 };
    const own = { ...doc, tracks: [drums, { ...voice, backing: [twin, twin] }, keys] };
    const { backing } = audioTrack(unpackProject(await packed(own))!.song);
    expect(backing).toHaveLength(2);
    expect(backing[0]!.id).toBe('same');
    expect(backing[1]!.id).not.toBe('same');
  });

  it('keeps the pieces of one part together: a layer has one new name in all of them', async () => {
    const doc = song();
    const track = audioTrack(doc);
    const clips = [track.clips[0]!, { ...track.clips[0]!, id: 'clip-b', start: 4 }];
    const tracks = doc.tracks.map((each) => (each === track ? { ...track, clips } : each));
    const out = audioTrack(unpackProject(await packed({ ...doc, tracks }))!.song);
    const [first, second] = out.clips.map((clip) => clip.layers!.map((layer) => layer.id));
    expect(first).toEqual(second);
    expect(new Set(first).size).toBe(2);
    expect(first).not.toContain('layer-1');
  });

  it('makes two songs of one file opened twice', async () => {
    const bytes = await packed();
    const a = ids(unpackProject(bytes)!.song);
    const b = new Set(ids(unpackProject(bytes)!.song));
    expect(a.filter((id) => b.has(id))).toEqual([]);
  });

  it('takes the facts of a recording from the sound itself', async () => {
    const bytes = await altered((data) => {
      Object.assign(data.song.takes[0]!, { frames: 1e12, sampleRate: 44100, channels: 2 });
      data.song.tracks[1]!.clips[0]!['lengthSec'] = 1e5;
    });
    const out = unpackProject(bytes)!.song;
    expect(out.takes[0]).toMatchObject({ frames: 4, sampleRate: 8000, channels: 1 });
    expect(audioTrack(out).clips[0]?.lengthSec).toBe(4 / 8000);
  });

  it('drops a take without sound, and what needs it', async () => {
    const without = unpackProject(await altered((data) => void data.audio.pop()))!;
    expect(without.song.takes).toHaveLength(1);
    expect(audioTrack(without.song).clips[0]?.layers).toBeUndefined();
    expect(without.song.beat.pads?.[0] ?? null).toBeNull();

    const none = unpackProject(await altered((data) => void (data.audio = [])))!;
    expect(audioTrack(none.song).clips).toEqual([]);
    expect(none.audio.size).toBe(0);
  });

  it('uses one sound for one take only', async () => {
    const bytes = await altered((data) => void (data.audio[1]!.file = 'audio/1.wav'));
    expect(unpackProject(bytes)!.song.takes).toHaveLength(1);
  });

  it('gives null for what is not one of its files', async () => {
    expect(unpackProject(new Uint8Array(100))).toBeNull();
    expect(unpackProject(new Uint8Array(encodeWav([new Float32Array(4)], 8000, 16)))).toBeNull();
    const other = zipStored([{ name: 'a.txt', bytes: new Uint8Array(1) }]);
    expect(unpackProject(await bytesOf(other))).toBeNull();
    const words = zipStored([{ name: 'song.json', bytes: new TextEncoder().encode('{oh') }]);
    expect(unpackProject(await bytesOf(words))).toBeNull();
  });

  it.each<[string, (data: Data) => unknown]>([
    ['another app', (d) => void (d.app = 'other')],
    ['another kind', (d) => void (d.kind = 'beat')],
    ['a newer song', (d) => void (d.song.version = 99)],
    ['no song', (d) => Object.assign(d, { song: 7 })],
    ['a list', () => [1, 2]],
    ['a name that is no text', (d) => void (d.song.name = { toString: 1 })],
    [
      'a million clips',
      (d) => void Object.assign(d.song.tracks[1]!, { clips: Array(1e6).fill(0) }),
    ],
    ['endless layers', (d) => void (d.song.tracks[1]!.clips[0]!['layers'] = Array(1000).fill({}))],
    ['endless takes', (d) => void (d.song.takes = Array(1e5).fill(0))],
  ])('gives null for %s', async (_, change) => {
    expect(unpackProject(await altered(change))).toBeNull();
  });

  it.each<[string, (data: Data) => unknown]>([
    ['tracks', (d) => void Object.assign(d.song, { tracks: 'many' })],
    ['takes', (d) => void Object.assign(d.song, { takes: { length: 1e9 } })],
    ['the table', (d) => void Object.assign(d, { audio: 5 })],
    ['the beat', (d) => void Object.assign(d.song, { beat: [null] })],
  ])('copes with the wrong type for %s', async (_, change) => {
    expect(unpackProject(await altered(change))).not.toBeNull();
  });
});
