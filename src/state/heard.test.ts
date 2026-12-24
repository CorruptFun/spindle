import { describe, expect, it } from 'vitest';
import { NO_MASTER } from '@/engine/master/types';
import {
  addAudioTrack,
  addNoteClip,
  addNoteTrack,
  changeEffects,
  changeTrack,
  newSong,
  type SongDoc,
  type Tracks,
} from '@/studio/tracks';
import { PLAIN_PAD, type OwnPad, type StudioProject } from '@/studio/types';
import { heardOf, soundsTheSame } from './heard';

const plain = newSong('A song');
const context = { bpm: 120, takes: [] };
const withNotes = addNoteTrack(plain.tracks, 'piano', 'keys');
const note = { id: 'n', midi: 60, start: 0, length: 1, velocity: 0.8 };
const tracks: Tracks = addNoteClip(withNotes, 'keys', 0, 4, context, 'c', [note]).map((track) =>
  track.kind === 'drums'
    ? { ...track, clips: [{ id: 'd', start: 0, slot: 0, length: 4, offset: 0 }] }
    : track,
);
const song: SongDoc = { ...plain, tracks };
const { beat } = plain;

const same = (change: Partial<SongDoc>, project: StudioProject = beat) =>
  soundsTheSame(heardOf(song, beat), heardOf({ ...song, ...change }, project));
const edit = (id: string, change: Parameters<typeof changeTrack>[2]) => ({
  tracks: changeTrack(tracks, id, change),
});
const own = (pad: number, change: Partial<OwnPad> = {}): StudioProject => ({
  ...beat,
  pads: Array.from({ length: 32 }, (_, at) =>
    at === pad
      ? { takeId: 't', name: 'A', startSec: 0, lengthSec: 1, ...PLAIN_PAD, ...change }
      : null,
  ),
});

describe('whether a song sounds as it did', () => {
  it('goes by what is in it, not by whether it was touched', () => {
    expect(same({})).toBe(true);
    // Read from the device again, or put back by hand.
    const copy = JSON.parse(JSON.stringify(song)) as SongDoc;
    expect(same(copy, JSON.parse(JSON.stringify(beat)) as StudioProject)).toBe(true);
  });

  it('hears a note, a clip, a fader, an effect, a mute, the scale, the space and the master', () => {
    const harder = addNoteClip(tracks, 'keys', 0, 4, context, 'c', [{ ...note, velocity: 0.9 }]);
    expect(same({ tracks: harder })).toBe(false);
    expect(same(edit('keys', { volume: 0.2 }))).toBe(false);
    expect(same(edit('keys', { muted: true }))).toBe(false);
    expect(same({ tracks: changeEffects(tracks, 'keys', { reverb: 0.4 }) })).toBe(false);
    expect(same({ tracks: tracks.slice(0, 1) })).toBe(false);
    expect(same({ scale: { root: 2, mode: 'major' } })).toBe(false);
    expect(same({ space: { ...song.space, delayBeats: 0.123 } })).toBe(false);
    expect(same({ master: { ...NO_MASTER, on: true } })).toBe(false);
  });

  it('hears the tempo, the swing, the kit and the loops that are played', () => {
    expect(same({}, { ...beat, bpm: beat.bpm + 1 })).toBe(false);
    expect(same({}, { ...beat, swing: beat.swing + 0.1 })).toBe(false);
    expect(same({}, { ...beat, kitId: 'another' })).toBe(false);
    const slots = (at: number) =>
      beat.slots.map((loop, slot) =>
        slot === at
          ? { ...loop, layers: loop.layers.map((layer) => ({ ...layer, muted: !layer.muted })) }
          : loop,
      );
    expect(same({}, { ...beat, slots: slots(0) })).toBe(false);
    // Nothing plays this one.
    expect(same({}, { ...beat, slots: slots(5) })).toBe(true);
    expect(same({}, { ...beat, activeSlot: 3 })).toBe(true);
  });

  it('hears a sound on a pad that is struck, and no other', () => {
    const lanes = beat.slots[0]!.layers.flatMap(({ pattern, muted }) =>
      muted ? [] : pattern.lanes.flatMap((lane, pad) => (lane.some((v) => v > 0) ? [pad] : [])),
    );
    const struck = lanes[0]!;
    expect(same({}, own(struck))).toBe(false);
    expect(same({}, own(31))).toBe(true);
    const was = heardOf(song, own(struck));
    expect(soundsTheSame(was, heardOf(song, own(struck, { name: 'B' })))).toBe(true);
    expect(soundsTheSame(was, heardOf(song, own(struck, { semitones: 1 })))).toBe(false);
  });

  it('does not mind names, marks, or tracks nobody hears', () => {
    expect(same({ name: 'Another', updatedAt: 9, cycle: { on: true, start: 0, end: 4 } })).toBe(
      true,
    );
    expect(same(edit('keys', { name: 'Piano' }))).toBe(true);
    expect(same({ tracks: [...tracks].reverse() })).toBe(true);
    // An empty track, and a silent one that is turned up.
    expect(same({ tracks: addAudioTrack(tracks, 'voice') })).toBe(true);
    const muted = { ...song, ...edit('keys', { muted: true }) };
    const turned = { ...muted, tracks: changeTrack(muted.tracks, 'keys', { volume: 0.1 }) };
    expect(soundsTheSame(heardOf(muted, beat), heardOf(turned, beat))).toBe(true);
  });
});
