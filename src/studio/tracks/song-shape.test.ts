import { describe, expect, it } from 'vitest';
import { NO_EFFECTS } from '@/engine/fx/types';
import { NO_MASTER } from '@/engine/master/types';
import { PLAIN_PAD } from '../types';
import { newSong, parseSong } from './document';
import { addAudioTrack, addNoteTrack } from './edit';
import { changeEffects, setClean, setTuning } from './effects';
import { inScale, scaleNotes } from './notes';
import { voiceBufferId } from './voice';
import { NO_CLEAN, NO_TUNING, SCALE_MODES, type AudioTrack, type NoteTrack } from './types';

const TAKE = {
  id: 'take',
  name: 'Verse',
  kind: 'recording' as const,
  sampleRate: 1000,
  frames: 5000,
  channels: 1 as const,
  createdAt: 1,
};

/** A song with a voice and an instrument, as it would be saved. */
function saved(): Record<string, unknown> {
  const song = newSong('Song');
  const tracks = addNoteTrack(addAudioTrack(song.tracks, 'voice'), 'piano', 'keys');
  return JSON.parse(JSON.stringify({ ...song, tracks, takes: [TAKE] }));
}

const track = (song: Record<string, unknown>, index: number) =>
  (song['tracks'] as Record<string, unknown>[])[index]!;

const voiceOf = (value: unknown) => parseSong(value)!.tracks[1] as AudioTrack;
const keysOf = (value: unknown) => parseSong(value)!.tracks[2] as NoteTrack;

describe('a song from before mastering', () => {
  it('opens with none of the new things doing anything', () => {
    const song = saved();
    song['version'] = 3;
    delete song['master'];
    const voice = track(song, 1);
    for (const key of ['clean', 'backing', 'pins']) delete voice[key];
    voice['tuning'] = { on: true, strength: 0.5, speedMs: 20 };
    const { reverb, delay } = NO_EFFECTS;
    const compressor = {
      on: true,
      thresholdDb: -30,
      ratio: 3,
      attackMs: 5,
      releaseMs: 90,
      makeupDb: 2,
    };
    const eq = { on: true, lowCutHz: 90, lowDb: 1, midDb: 2, midHz: 500, highDb: 3 };
    voice['effects'] = { eq, compressor, reverb, delay };
    delete track(song, 2)['sample'];

    const opened = parseSong(song)!;
    expect(opened).toMatchObject({ version: 4, master: NO_MASTER });
    expect(voiceOf(song)).toMatchObject({
      clean: NO_CLEAN,
      backing: [],
      pins: {},
      tuning: { ...NO_TUNING, on: true, strength: 0.5, speedMs: 20 },
      effects: {
        ...NO_EFFECTS,
        eq: { ...eq, bodyDb: 0 },
        compressor: { ...compressor, kneeDb: 6, mix: 1 },
      },
    });
    expect(keysOf(song).sample).toBeNull();
  });
});

describe('a saved song', () => {
  it('comes back with everything it was given', () => {
    const song = saved();
    const pin = { id: 'p', startSec: 1, lengthSec: 0.5, midi: 62 };
    const backing = [{ id: 'b', steps: 2, level: 0.5, pan: -0.5 }];
    const tuning = { ...NO_TUNING, on: true, notes: [0, 4, 7], shift: 2, formant: -3 };
    const clean = { on: true, amount: 0.4 };
    Object.assign(track(song, 1), { pins: { take: [pin] }, backing, tuning, clean });
    const sound = { ...PLAIN_PAD, takeId: 'take', name: 'Pot', startSec: 0, lengthSec: 1 };
    const sample = { sound: { ...sound, mode: 'loop', reverse: true }, rootMidi: 57.5 };
    track(song, 2)['sample'] = sample;
    const master = {
      ...NO_MASTER,
      on: true,
      gainDb: 7,
      bands: { ...NO_MASTER.bands, on: true, low: { thresholdDb: -30, ratio: 3, gainDb: 1 } },
      compressor: { ...NO_MASTER.compressor, on: true, mix: 0.5 },
    };
    song['master'] = master;

    expect(voiceOf(song)).toMatchObject({ pins: { take: [pin] }, backing, tuning, clean });
    expect(keysOf(song).sample).toEqual(sample);
    expect(parseSong(song)!.master).toEqual(master);
  });

  it('is repaired where it makes no sense', () => {
    const song = saved();
    const pins = {
      gone: [{ id: 'x', startSec: 0, lengthSec: 1, midi: 60 }],
      take: [
        { id: 'late', startSec: 4, lengthSec: 9, midi: 60 },
        { startSec: 2, lengthSec: 1, midi: 61 },
        { id: 'low', startSec: 0, lengthSec: 1, midi: 3 },
        { id: 'no', startSec: 'a', lengthSec: 1, midi: 60 },
      ],
    };
    Object.assign(track(song, 1), {
      pins,
      backing: [{ steps: 99, level: 5 }, null, 4, {}, {}, {}, {}],
      tuning: { on: 'yes', notes: [7, 7, 12, -1, 'c', 0], vibrato: NaN, shift: 99 },
      clean: { on: 1, amount: 'much' },
    });
    track(song, 2)['sample'] = { sound: { takeId: 'gone', startSec: 0, lengthSec: 1 } };
    song['master'] = { on: true, gainDb: 1e9, width: null, bands: 7, eq: { lowCutHz: 5 } };

    const voice = voiceOf(song);
    expect(Object.keys(voice.pins)).toEqual(['take']);
    expect(voice.pins['take']!.map((pin) => [pin.startSec, pin.lengthSec, pin.midi])).toEqual([
      [2, 1, 61],
      [4, 1, 60],
    ]);
    expect(voice.backing).toHaveLength(4);
    expect(voice.backing[0]).toMatchObject({ steps: 7, level: 1, pan: 0 });
    expect(voice.tuning).toEqual({ ...NO_TUNING, notes: [0, 7], shift: 12 });
    expect(voice.clean).toEqual(NO_CLEAN);
    expect(keysOf(song).sample).toBeNull();
    expect(parseSong(song)!.master).toEqual({ ...NO_MASTER, on: true, gainDb: 24 });
  });
});

describe('turning knobs', () => {
  const tracks = addAudioTrack(newSong('Song').tracks, 'voice');
  const voice = (after: typeof tracks) => after[1] as AudioTrack;

  it('reaches every group of the effects, within what it can be', () => {
    const after = changeEffects(tracks, 'voice', {
      gate: { on: true, thresholdDb: -200 },
      deEsser: { amount: 2 },
      drive: { on: true, amount: Number.NaN },
      compressor: { kneeDb: 12, mix: 0.4 },
      eq: { bodyDb: -3, bodyHz: 10, lowCutHz: 4 },
    });
    expect(voice(after).effects).toEqual({
      ...NO_EFFECTS,
      gate: { ...NO_EFFECTS.gate, on: true, thresholdDb: -80 },
      deEsser: { ...NO_EFFECTS.deEsser, amount: 1 },
      drive: { ...NO_EFFECTS.drive, on: true },
      compressor: { ...NO_EFFECTS.compressor, kneeDb: 12, mix: 0.4 },
      eq: { ...NO_EFFECTS.eq, bodyDb: -3, bodyHz: 80 },
    });
  });

  it('gives back the very same tracks when nothing is different', () => {
    expect(changeEffects(tracks, 'voice', { gate: { on: false }, drive: {} })).toBe(tracks);
    expect(setTuning(tracks, 'voice', { notes: null, vibrato: 1 })).toBe(tracks);
    expect(setClean(tracks, 'voice', { amount: 0.6 })).toBe(tracks);
    expect(setClean(tracks, tracks[0]!.id, { on: true })).toBe(tracks);
  });

  it('takes notes of its own for a voice, and gives them back to the song', () => {
    const own = setTuning(tracks, 'voice', { notes: [9, 0, 4] });
    expect(voice(own).tuning.notes).toEqual([0, 4, 9]);
    expect(setTuning(own, 'voice', { notes: [0, 4, 9] })).toBe(own);
    expect(voice(setTuning(own, 'voice', { notes: [] })).tuning.notes).toBeNull();
    const name = (tuning: Partial<typeof NO_TUNING>) =>
      voiceBufferId(voice(setTuning(tracks, 'voice', { ...tuning, on: true })), 't', {
        root: 0,
        mode: 'major',
      });
    const all = [{}, { notes: [0, 4] }, { vibrato: 0 }, { shift: 1 }, { formant: 1 }].map(name);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('scales', () => {
  it('have their notes, whatever the root', () => {
    expect(scaleNotes({ root: 9, mode: 'minor-pentatonic' })).toEqual([0, 2, 4, 7, 9]);
    expect(scaleNotes(null)).toBeNull();
    for (const mode of SCALE_MODES) {
      expect(inScale(60, { root: 0, mode })).toBe(true);
      const song = { ...saved(), scale: { root: 3, mode } };
      expect(parseSong(song)!.scale).toEqual({ root: 3, mode });
    }
    expect(parseSong({ ...saved(), scale: { root: 3, mode: 'odd' } })!.scale!.mode).toBe('major');
  });
});
