import { describe, expect, it } from 'vitest';
import { MAX_PAD_SEC } from '../pads';
import { defaultProject } from '../project';
import { PLAIN_PAD, type OwnPad } from '../types';
import { newSong, parseSong } from './document';
import { addAudioTrack, addNoteTrack, changeTrack, setVoice } from './edit';
import { EMPTY_HISTORY, historyUses, remember } from './history';
import { addNote, addNoteClip } from './notes';
import { addSampleTrack, partOfTake, sampleBufferId, setSample, withRootKey } from './sample';
import { buildScore, scoreOf } from './score';
import { audioSeconds, clipTakes, usedTakes } from './time';
import type { NoteTrack, Take, Tracks, TrackSample } from './types';

const takes: Take[] = ['bark', 'other'].map((id) => ({
  id,
  name: id,
  kind: 'recording',
  sampleRate: 1000,
  frames: 4000,
  channels: 1,
  createdAt: 1,
}));
const bark: OwnPad = { ...PLAIN_PAD, takeId: 'bark', name: 'Bark', startSec: 1, lengthSec: 2 };
const sample = (sound: Partial<OwnPad> = {}, rootMidi = 57.3): TrackSample => ({
  sound: { ...bark, ...sound },
  rootMidi,
});
const plain = (): Tracks => addNoteTrack([newSong('Song').tracks[0]!], 'bass', 'b');
const track = (tracks: Tracks) => tracks[1] as NoteTrack;
const beat = { ...defaultProject(), bpm: 120 };

describe('a sound on an instrument track', () => {
  it('takes the place of the voice, and gives it back', () => {
    const own = setSample(plain(), 'b', sample(), takes);
    expect(track(own)).toMatchObject({ voice: 'bass', sample: sample(), name: 'Bark' });
    expect(setSample(own, 'b', sample(), takes)).toBe(own);
    const back = setSample(own, 'b', null, takes);
    expect(track(back)).toMatchObject({ voice: 'bass', sample: null, name: 'Bass' });
    expect(setSample(back, 'b', null, takes)).toBe(back);
  });

  it('goes when another voice is chosen, the one it stood in for as well', () => {
    const own = setSample(plain(), 'b', sample(), takes);
    expect(track(setVoice(own, 'b', 'bass'))).toMatchObject({ sample: null, name: 'Bass' });
    expect(track(setVoice(own, 'b', 'lead'))).toMatchObject({ voice: 'lead', sample: null });
  });

  it('leaves a name that someone gave the track', () => {
    const named = changeTrack(plain(), 'b', { name: 'Hook' });
    const own = setSample(named, 'b', sample(), takes);
    expect(track(own).name).toBe('Hook');
    expect(track(setVoice(own, 'b', 'lead')).name).toBe('Hook');
  });

  it('has no group and no length in beats: those are for pads', () => {
    const own = setSample(plain(), 'b', sample({ group: 2, fitBeats: 4, mode: 'loop' }), takes);
    expect(track(own).sample!.sound).toMatchObject({ group: 0, fitBeats: null, mode: 'loop' });
  });

  it('stays inside its recording and on the keyboard', () => {
    const own = setSample(plain(), 'b', sample({ startSec: 3, lengthSec: 9 }, 400), takes);
    expect(track(own).sample).toMatchObject({
      sound: { startSec: 3, lengthSec: 1 },
      rootMidi: 108,
    });
    const past = setSample(plain(), 'b', sample({ startSec: 9 }, -3), takes);
    expect(track(past).sample!.sound.startSec).toBeLessThan(4);
    expect(track(past).sample!.rootMidi).toBe(21);
  });

  it('has to be of a recording the song has, on a track that plays notes', () => {
    const tracks = addAudioTrack(plain(), 'a');
    expect(setSample(tracks, 'b', sample({ takeId: 'gone' }), takes)).toBe(tracks);
    expect(setSample(tracks, 'b', sample({}, NaN), takes)).toBe(tracks);
    expect(setSample(tracks, 'a', sample(), takes)).toBe(tracks);
    expect(setSample(tracks, 'nobody', sample(), takes)).toBe(tracks);
  });

  it('comes with a track of its own, if there is room for one', () => {
    const one = addSampleTrack([newSong('Song').tracks[0]!], sample(), takes, 'new');
    const two = addSampleTrack(one, sample(), takes);
    expect(two.map(({ name }) => name)).toEqual(['Drums', 'Bark', 'Bark 2']);
    expect(track(two)).toMatchObject({ id: 'new', kind: 'notes', sample: sample() });
    let full = two;
    for (let i = 0; i < 20; i += 1) full = addAudioTrack(full);
    expect(addSampleTrack(full, sample(), takes)).toBe(full);
    expect(addSampleTrack(one, sample({ takeId: 'gone' }), takes)).toBe(one);
  });

  it('comes back from the device as it was', () => {
    const song = { ...newSong('Song'), tracks: setSample(plain(), 'b', sample(), takes), takes };
    expect(parseSong(JSON.parse(JSON.stringify(song)))).toEqual(song);
  });
});

describe('the root of a sound', () => {
  it('goes to another key, and stays as much off it as it was', () => {
    expect(withRootKey(sample({}, 57.3), 69).rootMidi).toBeCloseTo(69.3, 9);
    expect(withRootKey(sample({}, 56.8), 45).rootMidi).toBeCloseTo(44.8, 9);
    expect(withRootKey(sample({}, 60), 61).rootMidi).toBe(61);
  });
});

describe('a part of a recording', () => {
  /** Silent for a second, then sounding. */
  const audio = {
    sampleRate: 1000,
    channels: [Float32Array.from({ length: 4000 }, (_, i) => (i < 1000 ? 0 : i % 2 ? 0.5 : -0.5))],
  };

  it('begins with the sound in it', () => {
    const part = partOfTake(takes[0]!, audio, 0.5, 2);
    expect(part).toMatchObject({ ...PLAIN_PAD, takeId: 'bark', name: 'bark' });
    expect(part.startSec).toBeCloseTo(0.997, 3);
    expect(part.startSec + part.lengthSec).toBeCloseTo(2.5, 6);
    expect(partOfTake(takes[0]!, audio, 2, 1, 'Mine')).toMatchObject({ name: 'Mine', startSec: 2 });
  });

  it('stays inside the recording, and is no longer than a sound can be', () => {
    const past = partOfTake(takes[0]!, audio, 9, 5);
    expect(past.startSec + past.lengthSec).toBeLessThanOrEqual(4);
    expect(past.lengthSec).toBeGreaterThan(0);
    const long = { sampleRate: 100, channels: [new Float32Array(6000).fill(0.5)] };
    const take = { ...takes[0]!, sampleRate: 100, frames: 6000 };
    expect(partOfTake(take, long, 0, 60).lengthSec).toBe(MAX_PAD_SEC);
  });
});

describe('the recording of an instrument', () => {
  const own = setSample(addAudioTrack(plain(), 'a'), 'b', sample(), takes);

  it('is used by the song, though by no clip', () => {
    expect(usedTakes(own)).toEqual(new Set(['bark']));
    expect(clipTakes(own)).toEqual(new Set());
    expect(audioSeconds(own, takes)).toBe(4);
  });

  it('is still used when undoing could bring it back', () => {
    const { scale, space, master } = newSong('s');
    const history = remember(EMPTY_HISTORY, { tracks: own, scale, space, master });
    expect(historyUses(history, 'bark')).toBe(true);
    expect(historyUses(history, 'other')).toBe(false);
  });
});

describe('the score of an own instrument', () => {
  const context = { bpm: 120, takes: [] };
  /** One bar with a note on its last beat. */
  const played = (sound: Partial<OwnPad>, midi = 57, rootMidi = 57): Tracks => {
    const clip = addNoteClip(plain(), 'b', 0, 4, context, 'clip');
    const tracks = addNote(clip, 'clip', { midi, start: 3, length: 1, velocity: 1 });
    return setSample(tracks, 'b', sample(sound, rootMidi), takes);
  };
  const instrument = (tracks: Tracks) => buildScore(tracks, beat).instruments.get('b');

  it('says what it plays and how', () => {
    const bufferId = sampleBufferId(bark);
    expect(instrument(played({}))).toEqual({ bufferId, rootMidi: 57, loop: false, held: false });
    expect(instrument(played({ mode: 'hold' }))).toMatchObject({
      bufferId,
      loop: false,
      held: true,
    });
    expect(instrument(played({ mode: 'loop' }))).toMatchObject({ loop: true, held: true });
  });

  it('names the buffer after everything that makes it sound different, and nothing else', () => {
    const id = sampleBufferId(bark);
    const other: Partial<OwnPad>[] = [
      { takeId: 'other' },
      { startSec: 1.1 },
      { lengthSec: 1 },
      { semitones: 1 },
      { level: 0.5 },
      { reverse: true },
      { mode: 'loop' },
    ];
    const ids = other.map((change) => sampleBufferId({ ...bark, ...change }));
    expect(new Set([id, ...ids]).size).toBe(other.length + 1);
    for (const change of [{ name: 'Woof' }, { group: 1 }, { fitBeats: 4 }, { mode: 'hold' }]) {
      expect(sampleBufferId({ ...bark, ...(change as Partial<OwnPad>) })).toBe(id);
    }
  });

  it('waits for a sound that rings on after the last clip', () => {
    // Struck at 1.5 s, and the last clip ends at 2 s.
    expect(buildScore(played({}), beat).ringSec).toBeCloseTo(1.5, 6);
    // An octave down it takes twice as long, and an octave up half.
    expect(buildScore(played({}, 45), beat).ringSec).toBeCloseTo(3.5, 6);
    expect(buildScore(played({}, 69), beat).ringSec).toBeCloseTo(0.5, 6);
    expect(buildScore(played({ semitones: 12 }), beat).ringSec).toBeCloseTo(0.5, 6);
    expect(buildScore(played({ mode: 'hold' }), beat).ringSec).toBeUndefined();
    expect(buildScore(plain(), beat)).not.toHaveProperty('ringSec');
  });

  it('is as long for each track by itself', () => {
    const score = buildScore(played({}), beat);
    expect(scoreOf(score, 'nobody').ringSec).toBe(score.ringSec);
  });
});
