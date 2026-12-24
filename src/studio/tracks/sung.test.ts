import { describe, expect, it } from 'vitest';
import {
  addAudioTrack,
  clipsInARow,
  deleteClip,
  findVoice,
  followVoice,
  newSong,
  notesHeard,
  sameScale,
  SCALE_MODES,
  scaleName,
  splitClip,
  type AudioClip,
  type Tracks,
} from '.';

const BPM = 120;
const clip = (id: string, start: number, lengthSec = 2, offsetSec = 0): AudioClip => ({
  id,
  start,
  takeId: 'A',
  offsetSec,
  lengthSec,
  fadeInSec: 0,
  fadeOutSec: 0,
});
const song = (...clips: AudioClip[]): Tracks =>
  addAudioTrack(newSong('t').tracks, 'voice').map((track) =>
    track.id === 'voice' && track.kind === 'audio' ? { ...track, clips } : track,
  );
const note = (startSec: number, lengthSec = 0.4) => ({ startSec, lengthSec, midi: 60 });

describe('what was sung, clip by clip', () => {
  it('finds voices, and nothing else', () => {
    const tracks = song(clip('one', 0));
    expect(findVoice(tracks, 'one')).toMatchObject({ clip: { id: 'one' }, track: { id: 'voice' } });
    expect(findVoice(tracks, tracks[0]!.clips[0]?.id ?? 'none')).toBeNull();
    expect(findVoice(tracks, null)).toBeNull();
  });

  it('hears the notes that are mostly inside the clip', () => {
    const notes = [note(0.5), note(0.9), note(1.7), note(1.9), note(2.6)];
    expect(notesHeard({ offsetSec: 1, lengthSec: 1 }, notes)).toEqual([note(0.9), note(1.7)]);
    // Cut in the middle of a note, exactly one of the two sides has it.
    const [left, right] = [
      { offsetSec: 0, lengthSec: 0.7 },
      { offsetSec: 0.7, lengthSec: 2 },
    ];
    expect(notesHeard(left, [note(0.5)])).toEqual([]);
    expect(notesHeard(right, [note(0.5)])).toEqual([note(0.5)]);
  });

  it('takes clips that touch as one', () => {
    const tracks = song(clip('one', 0), clip('two', 4), clip('far', 9), clip('next', 13));
    const row = (id: string) => clipsInARow(tracks[1]!, id, BPM).map((each) => each.id);
    expect(row('one')).toEqual(['one', 'two']);
    expect(row('two')).toEqual(['one', 'two']);
    expect(row('next')).toEqual(['far', 'next']);
    expect(row('none')).toEqual([]);
    expect(clipsInARow(tracks[0]!, 'one', BPM)).toEqual([]);
  });

  it('follows a clip through edits', () => {
    const tracks = song(clip('one', 0, 4));
    const cut = splitClip(tracks, 'one', 4, { bpm: BPM, takes: [] });
    const right = (cut[1]!.clips[1] as AudioClip).id;
    expect(followVoice(tracks, cut, 'one', BPM)).toBe('one');
    expect(followVoice(cut, tracks, right, BPM)).toBe('one');
    expect(followVoice(tracks, deleteClip(tracks, 'one'), 'one', BPM)).toBeNull();
    expect(followVoice(tracks, tracks, null, BPM)).toBeNull();
  });
});

describe('scaleName', () => {
  it('has a name for every scale', () => {
    expect(scaleName({ root: 9, mode: 'minor' })).toBe('A minor');
    expect(scaleName({ root: 10, mode: 'major-pentatonic' })).toBe('B♭ major pentatonic');
    const names = SCALE_MODES.map((mode) => scaleName({ root: 0, mode }));
    expect(new Set(names).size).toBe(8);
    for (const name of names) expect(name).toMatch(/^C [a-z ]+$/);
  });

  it('knows two of the same from two others', () => {
    expect(sameScale(null, null)).toBe(true);
    expect(sameScale({ root: 0, mode: 'major' }, { root: 0, mode: 'major' })).toBe(true);
    expect(sameScale({ root: 0, mode: 'major' }, { root: 0, mode: 'minor' })).toBe(false);
    expect(sameScale({ root: 0, mode: 'major' }, null)).toBe(false);
  });
});
