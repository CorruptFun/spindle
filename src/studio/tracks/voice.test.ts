import { describe, expect, it } from 'vitest';
import {
  addAudioTrack,
  addBacking,
  BACKING_PRESETS,
  carryPins,
  changeBacking,
  clearPins,
  MAX_BACKING,
  MAX_PINS,
  moveClip,
  newBacking,
  newSong,
  NO_TUNING,
  pinOf,
  removeBacking,
  removePin,
  setClean,
  setPin,
  setTuning,
  splitClip,
  trimClipStart,
  TUNING_PRESETS,
  tuningPresetOf,
  voiceBufferId,
  voiceRecipe,
  type AudioClip,
  type AudioTrack,
  type EditContext,
  type Scale,
  type Take,
  type Tracks,
} from '.';

const C_MAJOR: Scale = { root: 0, mode: 'major' };
const PENTATONIC: Scale = { root: 0, mode: 'major-pentatonic' };
const TAKES: Take[] = ['A', 'B'].map((id) => ({
  id,
  name: id,
  kind: 'recording',
  sampleRate: 1000,
  frames: 10_000,
  channels: 1,
  createdAt: 0,
}));
const at120: EditContext = { bpm: 120, takes: TAKES };
const clip = (id: string, start: number, more: Partial<AudioClip> = {}): AudioClip => ({
  id,
  start,
  takeId: 'A',
  offsetSec: 0,
  lengthSec: 4,
  fadeInSec: 0,
  fadeOutSec: 0,
  ...more,
});

/** The drums, a voice with these clips, and another voice with none. */
function song(...clips: AudioClip[]): Tracks {
  const tracks = addAudioTrack(addAudioTrack(newSong('t').tracks, 'voice'), 'other');
  return tracks.map((track) =>
    track.id === 'voice' ? { ...(track as AudioTrack), clips } : track,
  );
}
const track = (tracks: Tracks, id = 'voice') => tracks.find((each) => each.id === id) as AudioTrack;
const note = (startSec: number, lengthSec = 0.5) => ({ startSec, lengthSec });
const spans = (tracks: Tracks, id = 'voice', takeId = 'A') =>
  (track(tracks, id).pins[takeId] ?? []).map((pin) => [
    Math.round(pin.startSec * 1000) / 1000,
    Math.round(pin.lengthSec * 1000) / 1000,
    pin.midi,
  ]);

describe('backing voices', () => {
  const tracks = song(clip('one', 0));

  it('come from presets, or one at a time', () => {
    const third = addBacking(tracks, 'voice', 'third-above', C_MAJOR);
    expect(track(third).backing).toMatchObject([{ steps: 2 }]);
    const two = addBacking(third, 'voice', -4, C_MAJOR);
    expect(track(two).backing.map(({ steps }) => steps)).toEqual([2, -4]);
    const ids = track(two).backing.map(({ id }) => id);
    expect(new Set(ids).size).toBe(2);
    expect(track(two).backing.every(({ level }) => level > 0 && level < 0.8)).toBe(true);
    expect(addBacking(tracks, 'gone', 'double', C_MAJOR)).toBe(tracks);
    expect(addBacking(tracks, tracks[0]!.id, 'double', C_MAJOR)).toBe(tracks);
    expect(addBacking(tracks, 'voice', 'nothing like it', C_MAJOR)).toBe(tracks);
    // No further than an octave.
    expect(track(addBacking(two, 'voice', 99, C_MAJOR)).backing[2]!.steps).toBe(7);
    // To the side where nobody is.
    expect(track(two).backing.map(({ pan }) => Math.sign(pan))).toEqual([1, -1]);
  });

  it('are all there or not there at all', () => {
    let full = addBacking(tracks, 'voice', 'choir', C_MAJOR);
    expect(track(full).backing).toHaveLength(MAX_BACKING);
    expect(addBacking(full, 'voice', 0, C_MAJOR)).toBe(full);
    expect(newBacking(track(full), 0, C_MAJOR)).toBe('full');
    full = addBacking(addBacking(tracks, 'voice', 0, null), 'voice', 0, null);
    expect(newBacking(track(full), 'choir', C_MAJOR)).toBe('full');
    expect(addBacking(full, 'voice', 'choir', C_MAJOR)).toBe(full);
    expect(track(addBacking(full, 'voice', 'wide', null)).backing).toHaveLength(4);
  });

  it('go by the scale of the song, or the notes of the track', () => {
    const low = (scale: Scale | null, from = tracks) =>
      track(addBacking(from, 'voice', 'low-octave', scale)).backing.map(({ steps }) => steps);
    expect(low(C_MAJOR)).toEqual([-7]);
    expect(low(PENTATONIC)).toEqual([-5]);
    // Without a scale a third is nothing in particular; a double still is.
    expect(low(null)).toEqual([]);
    expect(newBacking(track(tracks), 'third-above', null)).toBe('scale');
    expect(track(addBacking(tracks, 'voice', 'double', null)).backing).toHaveLength(1);
    expect(track(addBacking(tracks, 'voice', 3, null)).backing).toHaveLength(1);
    const own = setTuning(tracks, 'voice', { on: true, notes: [0, 4, 7] });
    expect(low(null, own)).toEqual([-3]);
    for (const preset of BACKING_PRESETS) {
      expect(newBacking(track(tracks), preset.id, C_MAJOR)).toEqual(preset.voices(7));
    }
  });

  it('can be changed and taken away', () => {
    const both = addBacking(tracks, 'voice', 'wide', null);
    const [left, right] = track(both).backing;
    const changed = changeBacking(both, 'voice', left!.id, { steps: 2.4, level: 3, pan: -9 });
    expect(track(changed).backing).toEqual([{ id: left!.id, steps: 2, level: 1, pan: -1 }, right]);
    expect(changeBacking(changed, 'voice', left!.id, { steps: 2, pan: -1 })).toBe(changed);
    expect(changeBacking(changed, 'voice', left!.id, { level: NaN })).toBe(changed);
    expect(changeBacking(changed, 'voice', 'gone', { steps: 1 })).toBe(changed);
    expect(track(removeBacking(changed, 'voice', left!.id)).backing).toEqual([right]);
    expect(removeBacking(changed, 'voice', 'gone')).toBe(changed);
  });
});

describe('notes moved by hand', () => {
  const tracks = song(clip('one', 0));

  it('are kept in order, one for each note', () => {
    let after = setPin(tracks, 'voice', 'A', note(2), 64);
    after = setPin(after, 'voice', 'A', note(1), 60);
    expect(spans(after)).toEqual([
      [1, 0.5, 60],
      [2, 0.5, 64],
    ]);
    // Dragged on, it is the same one, even if it was heard a little differently this time.
    const id = track(after).pins['A']![0]!.id;
    const dragged = setPin(after, 'voice', 'A', { startSec: 1.05, lengthSec: 0.4 }, 62);
    expect(spans(dragged)).toEqual([
      [1.05, 0.4, 62],
      [2, 0.5, 64],
    ]);
    expect(track(dragged).pins['A']![0]!.id).toBe(id);
    expect(pinOf(track(dragged), 'A', note(1))?.midi).toBe(62);
    expect(pinOf(track(dragged), 'A', note(3))).toBeNull();
    expect(pinOf(track(dragged), 'B', note(1))).toBeNull();
    // The same again is no change.
    expect(setPin(after, 'voice', 'A', note(1), 60)).toBe(after);
  });

  it('never lie on top of each other', () => {
    let after = setPin(tracks, 'voice', 'A', note(1, 1), 60);
    after = setPin(after, 'voice', 'A', note(1.8, 1), 62);
    expect(spans(after)).toEqual([
      [1, 0.8, 60],
      [1.8, 1, 62],
    ]);
    after = setPin(after, 'voice', 'A', note(0.3, 0.9), 59);
    expect(spans(after)).toEqual([
      [0.3, 0.9, 59],
      [1.2, 0.6, 60],
      [1.8, 1, 62],
    ]);
    expect(spans(setPin(after, 'voice', 'A', note(0, 5), 65))).toEqual([[0, 5, 65]]);
  });

  it('are left out where they make no sense', () => {
    expect(setPin(tracks, 'voice', 'A', note(1), NaN)).toBe(tracks);
    expect(setPin(tracks, 'voice', 'A', note(1, 0), 60)).toBe(tracks);
    expect(setPin(tracks, 'voice', 'A', note(-2, 1), 60)).toBe(tracks);
    expect(setPin(tracks, tracks[0]!.id, 'A', note(1), 60)).toBe(tracks);
    expect(spans(setPin(tracks, 'voice', 'A', note(1), 900))).toEqual([[1, 0.5, 108]]);
    const pins = Array.from({ length: MAX_PINS }, (_, n) => ({
      id: `${n}`,
      startSec: n * 0.1,
      lengthSec: 0.1,
      midi: 60,
    }));
    const full = tracks.map((each) =>
      each.id === 'voice' ? { ...each, pins: { A: pins } } : each,
    );
    expect(setPin(full as Tracks, 'voice', 'A', note(500), 60)).toBe(full);
    // One that is there already can still be moved.
    expect(setPin(full as Tracks, 'voice', 'A', note(0.1, 0.1), 61)).not.toBe(full);
  });

  it('can be taken back', () => {
    let after = setPin(tracks, 'voice', 'A', note(1), 60);
    after = setPin(after, 'voice', 'A', note(2), 60);
    after = setPin(after, 'voice', 'B', note(2), 60);
    const [first] = track(after).pins['A']!;
    const one = removePin(after, 'voice', 'A', first!.id);
    expect(spans(one)).toEqual([[2, 0.5, 60]]);
    expect(removePin(one, 'voice', 'A', first!.id)).toBe(one);
    const cleared = clearPins(after, 'voice', 'A');
    expect(Object.keys(track(cleared).pins)).toEqual(['B']);
    expect(clearPins(cleared, 'voice', 'A')).toBe(cleared);
  });

  it('stay with their sound when a clip is cut, trimmed or moved', () => {
    const pinned = setPin(song(clip('one', 0)), 'voice', 'A', note(3), 60);
    const cut = splitClip(pinned, 'one', 4, at120);
    const trimmed = trimClipStart(cut, 'one', 1, at120);
    const moved = moveClip(trimmed, 'one', 20, 'voice', at120);
    expect(moved).not.toBe(pinned);
    expect(spans(moved)).toEqual([[3, 0.5, 60]]);
  });

  it('go along to another track, as far as the clip has them', () => {
    let before = song(clip('one', 0, { lengthSec: 2 }), clip('two', 8, { offsetSec: 5 }));
    before = setPin(before, 'voice', 'A', note(1), 60);
    before = setPin(before, 'voice', 'A', note(6), 67);
    before = setPin(before, 'other', 'A', note(1), 50);
    before = setPin(before, 'other', 'A', note(8), 51);
    const after = carryPins(moveClip(before, 'one', 0, 'other', at120), before, 'one');
    expect(spans(after, 'other')).toEqual([
      [1, 0.5, 60],
      [8, 0.5, 51],
    ]);
    // The other clip is still there and keeps them all.
    expect(spans(after)).toEqual(spans(before));
    const both = carryPins(moveClip(after, 'two', 8, 'other', at120), after, 'two');
    expect(spans(both, 'other')).toEqual([
      [1, 0.5, 60],
      [6, 0.5, 67],
      [8, 0.5, 51],
    ]);
    expect(track(both).pins).toEqual({});
    // Nothing moved, nothing to carry.
    expect(carryPins(before, before, 'one')).toBe(before);
    const along = moveClip(before, 'one', 4, 'voice', at120);
    expect(carryPins(along, before, 'one')).toBe(along);
  });

  it('go along for the tries that are not heard as well', () => {
    const layers = [
      { id: 'a', takeId: 'A', shiftSec: 0 },
      { id: 'b', takeId: 'B', shiftSec: 2 },
    ];
    let before = song(clip('one', 0, { offsetSec: 1, lengthSec: 2, layers }));
    before = setPin(before, 'voice', 'B', note(4), 60);
    before = setPin(before, 'voice', 'B', note(1), 61);
    const after = carryPins(moveClip(before, 'one', 0, 'other', at120), before, 'one');
    // All of them, when nothing of that take is left: what is hidden now can be uncovered later.
    expect(spans(after, 'other', 'B')).toEqual([
      [1, 0.5, 61],
      [4, 0.5, 60],
    ]);
    const twice = [...track(before).clips, clip('two', 8, { offsetSec: 3, layers })];
    const both = before.map((each) =>
      each.id === 'voice' ? { ...track(before), clips: twice } : each,
    );
    const some = carryPins(moveClip(both, 'one', 0, 'other', at120), both, 'one');
    expect(spans(some, 'other', 'B')).toEqual([[4, 0.5, 60]]);
    expect(spans(some, 'voice', 'B')).toHaveLength(2);
  });
});

describe('the version of a take', () => {
  const tracks = song(clip('one', 0));
  const idOf = (after: Tracks, takeId = 'A', scale: Scale | null = C_MAJOR) =>
    voiceBufferId(track(after), takeId, scale);

  it('is the recording itself when nothing is asked for', () => {
    const nothing: Tracks[] = [
      tracks,
      setClean(tracks, 'voice', { on: true, amount: 0 }),
      setClean(tracks, 'voice', { on: false, amount: 1 }),
      setTuning(tracks, 'voice', { on: false, strength: 1, shift: 5 }),
      setTuning(tracks, 'voice', { on: true, strength: 0 }),
      // On another take.
      setPin(tracks, 'voice', 'B', note(1), 60),
    ];
    for (const each of nothing) {
      expect(idOf(each)).toBeNull();
      expect(voiceRecipe(track(each), 'A', C_MAJOR)).toBeNull();
    }
  });

  it('has a name of its own for everything that sounds different', () => {
    const on = setTuning(tracks, 'voice', { on: true });
    const pinned = setPin(tracks, 'voice', 'A', note(1), 60);
    const backed = addBacking(tracks, 'voice', 'double', C_MAJOR);
    const { id } = track(backed).backing[0]!;
    const different = [
      setClean(tracks, 'voice', { on: true }),
      setClean(tracks, 'voice', { on: true, amount: 0.7 }),
      on,
      setTuning(on, 'voice', { vibrato: 0.5 }),
      setTuning(on, 'voice', { shift: 1 }),
      setTuning(on, 'voice', { strength: 0, formant: 1 }),
      setClean(on, 'voice', { on: true }),
      pinned,
      setPin(pinned, 'voice', 'A', note(1), 61),
      setPin(pinned, 'voice', 'A', note(1.01), 60),
      setPin(on, 'voice', 'A', note(1), 60),
      setTuning(pinned, 'voice', { speedMs: 5 }),
      backed,
      // Another double sings it another way.
      addBacking(tracks, 'voice', 'double', C_MAJOR),
      changeBacking(backed, 'voice', id, { level: 0.5 }),
      changeBacking(backed, 'voice', id, { pan: 0.5 }),
      changeBacking(backed, 'voice', id, { steps: 1 }),
    ].map((each) => idOf(each));
    expect(different).not.toContain(null);
    expect(new Set(different).size).toBe(different.length);
    expect(idOf(on, 'A', PENTATONIC)).not.toBe(idOf(on));
    expect(idOf(backed, 'A', PENTATONIC)).not.toBe(idOf(backed));
    // The scale means nothing to these.
    expect(idOf(pinned, 'A', null)).toBe(idOf(pinned));
    expect(idOf(pinned, 'B')).toBeNull();
    expect(idOf(on, 'B')).not.toBe(idOf(on, 'A'));
  });

  it('is short however many notes were moved', () => {
    let many = tracks;
    for (let n = 0; n < 200; n += 1) many = setPin(many, 'voice', 'A', note(n, 0.9), 60 + (n % 9));
    expect(idOf(many)!.length).toBeLessThan(80);
  });

  it('is made to a recipe', () => {
    let after = setClean(tracks, 'voice', { on: true, amount: 0.4 });
    after = setTuning(after, 'voice', { on: true, strength: 1, shift: -2 });
    after = setPin(after, 'voice', 'A', note(1), 60);
    after = addBacking(after, 'voice', 'third-above', C_MAJOR);
    const notes = [0, 2, 4, 5, 7, 9, 11];
    const recipe = voiceRecipe(track(after), 'A', C_MAJOR)!;
    expect(recipe).toMatchObject({
      clean: 0.4,
      tune: { strength: 1, speedMs: 80, vibrato: 1, shift: -2, formant: 0, notes },
      backing: { notes, parts: [{ steps: 2 }] },
    });
    expect(recipe.tune.pins).toMatchObject([{ startSec: 1, lengthSec: 0.5, midi: 60 }]);
    expect(recipe.backing!.parts[0]!.gain).toBeGreaterThan(0.2);
    expect(recipe.backing!.parts[0]!.gain).toBeLessThan(0.6);
    // Moved notes count with the tuning switched off, and nothing else of it does.
    const off = setTuning(after, 'voice', { on: false, vibrato: 0 });
    expect(voiceRecipe(track(off), 'A', C_MAJOR)!.tune).toMatchObject({
      strength: 0,
      vibrato: 1,
      shift: 0,
      pins: [{ midi: 60 }],
    });
  });
});

describe('tuning presets', () => {
  it('are told from settings of one’s own', () => {
    const tracks = song(clip('one', 0));
    for (const preset of TUNING_PRESETS) {
      const set = setTuning(tracks, 'voice', { on: true, shift: 3, ...preset.tuning });
      expect(tuningPresetOf(track(set).tuning)).toBe(preset);
    }
    expect(tuningPresetOf(NO_TUNING)?.id).toBe('natural');
    expect(tuningPresetOf({ ...NO_TUNING, speedMs: 33 })).toBeNull();
  });
});
