import { describe, expect, it } from 'vitest';
import { DEFAULT_SPACE, NO_EFFECTS } from '@/engine/fx/types';
import { changePad } from '../pads';
import { defaultProject } from '../project';
import { PLAIN_PAD, type OwnPad } from '../types';
import {
  addAudioTrack,
  addNote,
  addNoteClip,
  addNoteTrack,
  changeNotes,
  inScale,
  layNotes,
  removeNotes,
  setVoice,
  tidyNotes,
  type NoteClip,
  addLoopClip,
  audioSeconds,
  MAX_SONG_AUDIO_SEC,
  voicesRoomSec,
  buildScore,
  changeTrack,
  deleteClip,
  duplicateClip,
  EMPTY_HISTORY,
  fadeClip,
  HISTORY_STEPS,
  historyUses,
  MAX_ADDED_TRACKS,
  MAX_LAYERS,
  MAX_LINE_POINTS,
  MAX_TUNING_MS,
  moveClip,
  newSong,
  NO_TUNING,
  padTakes,
  parseSong,
  placeClip,
  redo,
  remember,
  removeTrack,
  shiftTrack,
  songFromBeat,
  splitClip,
  stripSettings,
  trimClipEnd,
  trimClipStart,
  undo,
  usedTakes,
  type AudioClip,
  type AudioTrack,
  type DrumClip,
  type Take,
  type Tracks,
} from '.';

/** At 120 BPM a beat is half a second. */
const TAKE: Take = {
  id: 'take',
  name: 'Take',
  kind: 'recording',
  sampleRate: 1000,
  frames: 10_000,
  channels: 1,
  createdAt: 0,
};
const at120 = { bpm: 120, takes: [TAKE] };

function clip(
  id: string,
  start: number,
  lengthSec: number,
  more: Partial<AudioClip> = {},
): AudioClip {
  return {
    id,
    start,
    takeId: 'take',
    offsetSec: 0,
    lengthSec,
    fadeInSec: 0,
    fadeOutSec: 0,
    ...more,
  };
}

function withVoice(...clips: AudioClip[]): Tracks {
  const tracks = addAudioTrack(newSong('t').tracks, 'voice');
  return tracks.map((track) => (track.kind === 'audio' ? { ...track, clips } : track));
}

const ownPad = (takeId: string): OwnPad => ({
  ...PLAIN_PAD,
  takeId,
  name: 'Pan',
  startSec: 0,
  lengthSec: 1,
  semitones: 0,
  level: 0.5,
});

const voice = (tracks: Tracks) => tracks[1]!.clips as readonly AudioClip[];
const drums = (tracks: Tracks) => tracks[0]!.clips as readonly DrumClip[];

describe('putting clips down', () => {
  it('trims the ends of what is underneath', () => {
    const tracks = withVoice(clip('a', 0, 2), clip('b', 6, 2, { fadeInSec: 0.5 }));
    const next = voice(placeClip(tracks, 'voice', clip('new', 3, 2), at120));
    expect(next.map((c) => c.id)).toEqual(['a', 'new', 'b']);
    expect(next[0]).toMatchObject({ start: 0, lengthSec: 1.5 });
    expect(next[2]).toMatchObject({ start: 7, offsetSec: 0.5, lengthSec: 1.5, fadeInSec: 0 });
  });

  it('splits a clip it lands in the middle of, and removes one it covers', () => {
    const split = voice(placeClip(withVoice(clip('a', 0, 4)), 'voice', clip('new', 2, 1), at120));
    expect(split).toHaveLength(3);
    expect(split[2]).toMatchObject({ start: 4, offsetSec: 2, lengthSec: 2 });
    expect(new Set(split.map((c) => c.id)).size).toBe(3);
    const covered = placeClip(withVoice(clip('a', 2, 1)), 'voice', clip('new', 0, 4), at120);
    expect(voice(covered).map((c) => c.id)).toEqual(['new']);
  });

  it('leaves neighbours that only touch alone', () => {
    const tracks = withVoice(clip('a', 0, 1), clip('b', 4, 1));
    const next = voice(placeClip(tracks, 'voice', clip('new', 2, 1), at120));
    expect(next[0]).toBe(voice(tracks)[0]);
    expect(next[2]).toBe(voice(tracks)[1]);
  });

  it('moves between audio tracks but never onto the drums or off the start', () => {
    const tracks = addAudioTrack(withVoice(clip('a', 4, 1)), 'guitar');
    expect(moveClip(tracks, 'a', 6, 'guitar', at120)[2]!.clips).toMatchObject([{ start: 6 }]);
    expect(voice(moveClip(tracks, 'a', -3, tracks[0]!.id, at120))[0]!.start).toBe(0);
    expect(moveClip(tracks, 'a', 4, 'voice', at120)).toBe(tracks);
    expect(moveClip(tracks, 'a', NaN, 'voice', at120)).toBe(tracks);
  });
});

describe('changing a clip', () => {
  it('trims a recording and gives it back, never past its ends', () => {
    const tracks = withVoice(clip('a', 4, 4, { offsetSec: 1 }));
    const trimmed = trimClipStart(tracks, 'a', 6, at120);
    expect(voice(trimmed)[0]).toMatchObject({ start: 6, offsetSec: 2, lengthSec: 3 });
    // One second was hidden before the clip: two beats further left is as far as it goes.
    expect(voice(trimClipStart(trimmed, 'a', 0, at120))[0]).toMatchObject({
      start: 2,
      offsetSec: 0,
      lengthSec: 5,
    });
    expect(voice(trimClipEnd(tracks, 'a', 400, at120))[0]!.lengthSec).toBe(9);
    expect(voice(trimClipEnd(tracks, 'a', 0, at120))[0]!.lengthSec).toBeCloseTo(0.05);
  });

  it('repeats a loop as its end is dragged, on the grid', () => {
    const tracks = addLoopClip(newSong('t').tracks, 0, 2, at120, 0, 'loop');
    expect(drums(trimClipEnd(tracks, 'loop', 20.1, at120))[0]!.length).toBe(20);
    expect(drums(trimClipStart(tracks, 'loop', 1.3, at120))[0]).toMatchObject({
      start: 1.25,
      length: 6.75,
      offset: 1.25,
    });
  });

  it('splits with the outer fades kept and the cut edges sharp', () => {
    const tracks = withVoice(clip('a', 0, 4, { fadeInSec: 0.5, fadeOutSec: 1 }));
    const [first, second] = voice(splitClip(tracks, 'a', 4, at120));
    expect(first).toMatchObject({ id: 'a', lengthSec: 2, fadeInSec: 0.5, fadeOutSec: 0 });
    expect(second).toMatchObject({ start: 4, offsetSec: 2, fadeInSec: 0, fadeOutSec: 1 });
    expect(splitClip(tracks, 'a', 0, at120)).toBe(tracks);
    expect(splitClip(tracks, 'a', 0.01, at120)).toBe(tracks);
    expect(splitClip(tracks, 'a', 99, at120)).toBe(tracks);
  });

  it('keeps fades from crossing', () => {
    const tracks = withVoice(clip('a', 0, 4, { fadeOutSec: 3 }));
    expect(voice(fadeClip(tracks, 'a', { fadeInSec: 9 }))[0]).toMatchObject({
      fadeInSec: 1,
      fadeOutSec: 3,
    });
    expect(voice(fadeClip(tracks, 'a', { fadeInSec: 3, fadeOutSec: 3 }))[0]).toMatchObject({
      fadeInSec: 3,
      fadeOutSec: 1,
    });
  });

  it('duplicates straight after, and deletes', () => {
    const tracks = duplicateClip(withVoice(clip('a', 1, 2)), 'a', at120, 'b');
    expect(voice(tracks)[1]).toMatchObject({ id: 'b', start: 5 });
    expect(voice(deleteClip(tracks, 'a')).map((c) => c.id)).toEqual(['b']);
    expect(deleteClip(tracks, 'nobody')).toBe(tracks);
  });
});

describe('trimming where a faster tempo has made clips overlap', () => {
  // Two seconds each: at 120 four beats long, so the first runs two beats into the second.
  const two = (): Tracks => {
    const base = addAudioTrack([newSong('Song').tracks[0]!], 'a');
    const clip = (id: string, start: number): AudioClip => ({
      id,
      start,
      takeId: TAKE.id,
      offsetSec: 1,
      lengthSec: 2,
      fadeInSec: 0,
      fadeOutSec: 0,
    });
    return base.map((track) =>
      track.id === 'a'
        ? ({ ...track, clips: [clip('one', 2), clip('two', 4)] } as typeof track)
        : track,
    );
  };
  const context = { bpm: 120, takes: [TAKE] };
  const second = (tracks: Tracks) => tracks[1]!.clips.find((clip) => clip.id === 'two');

  it('leaves the neighbour whole when an edge is pulled in, or out on the other side', () => {
    const before = two();
    expect(second(trimClipStart(before, 'one', 3, context))).toEqual(second(before));
    expect(second(trimClipStart(before, 'one', 1, context))).toEqual(second(before));
    expect(second(trimClipEnd(before, 'one', 5, context))).toEqual(second(before));
  });

  it('is only split where it is heard', () => {
    const before = two();
    expect(splitClip(before, 'one', 5, context)).toBe(before);
    const starts = splitClip(before, 'one', 3, context)[1]!.clips.map((clip) => clip.start);
    expect(starts).toEqual([2, 3, 4]);
  });
});

describe('tracks', () => {
  it('stops at fifteen audio tracks and keeps the drums first', () => {
    let tracks = newSong('t').tracks;
    for (let i = 0; i < 20; i += 1) tracks = addAudioTrack(tracks);
    expect(tracks).toHaveLength(1 + MAX_ADDED_TRACKS);
    expect(new Set(tracks.map((t) => t.name)).size).toBe(tracks.length);
    expect(removeTrack(tracks, tracks[0]!.id)).toBe(tracks);
    expect(shiftTrack(tracks, tracks[1]!.id, -1)).toBe(tracks);
    expect(shiftTrack(tracks, tracks[1]!.id, 1)[2]).toBe(tracks[1]);
  });

  it('ignores an empty name and a change that is no change', () => {
    const tracks = withVoice();
    expect(changeTrack(tracks, 'voice', { name: '   ' })).toBe(tracks);
    expect(changeTrack(tracks, 'voice', { pan: 5 })[1]!.pan).toBe(1);
  });

  it('counts a take once however often it is used, and stereo double', () => {
    const tracks = withVoice(clip('a', 0, 1), clip('b', 8, 1));
    expect(audioSeconds(tracks, [TAKE])).toBe(10);
    expect(audioSeconds(tracks, [{ ...TAKE, channels: 2 }])).toBe(20);
  });

  it('counts the takes that are layers, and with the beat the ones on its pads', () => {
    const takes = ['take', 'layer', 'pad', 'unused'].map((id) => ({ ...TAKE, id }));
    const layers = [
      { id: '1', takeId: 'layer', shiftSec: 1 },
      { id: '2', takeId: 'take', shiftSec: 0 },
    ];
    const tracks = withVoice(clip('a', 0, 1, { layers }));
    const beat = changePad(defaultProject(), 2, ownPad('pad'));
    expect([...usedTakes(tracks)].sort()).toEqual(['layer', 'take']);
    expect([...padTakes(beat)]).toEqual(['pad']);
    expect(padTakes(defaultProject()).size).toBe(0);
    expect(audioSeconds(tracks, takes)).toBe(20);
    expect(audioSeconds(tracks, takes, beat)).toBe(30);
  });

  it('leaves room to make every recording of a full song once more, and no less', () => {
    const takes = ['take', 'pad'].map((id) => ({ ...TAKE, id }));
    const beat = changePad(defaultProject(), 2, ownPad('pad'));
    const tracks = withVoice(clip('a', 0, 1));
    expect(voicesRoomSec(tracks, takes, beat)).toBe(2 * MAX_SONG_AUDIO_SEC - 20);
    const long = { ...TAKE, frames: MAX_SONG_AUDIO_SEC * TAKE.sampleRate };
    expect(voicesRoomSec(tracks, [long], defaultProject())).toBe(MAX_SONG_AUDIO_SEC);
  });
});

describe('the score', () => {
  const beat = { ...defaultProject(), bpm: 120 };

  it('puts every loop hit in its place, round and round, with swing', () => {
    const tracks = addLoopClip(newSong('t').tracks, 0, 2, at120, 4, 'loop');
    const once = buildScore(tracks, beat).hits;
    const twice = buildScore(trimClipEnd(tracks, 'loop', 20, at120), beat).hits;
    expect(once[0]!.atSec).toBe(2);
    expect(twice).toHaveLength(once.length * 2);
    expect(twice[once.length]!.atSec).toBeCloseTo(6);
    const swung = buildScore(tracks, { ...beat, swing: 0.5 }).hits;
    expect(swung).toHaveLength(once.length);
    expect(swung[0]!.atSec).toBe(2);
  });

  it('starts part way through a loop that was trimmed', () => {
    const whole = addLoopClip(newSong('t').tracks, 0, 2, at120, 0, 'loop');
    const all = buildScore(whole, beat).hits;
    const rest = buildScore(trimClipStart(whole, 'loop', 1, at120), beat).hits;
    expect(rest).toEqual(all.filter((hit) => hit.atSec >= 0.5));
  });

  it('keeps clips on their beat when the tempo changes and lets the later one win', () => {
    const tracks = withVoice(clip('a', 0, 2, { fadeOutSec: 1 }), clip('b', 4, 2));
    const fast = buildScore(tracks, { ...beat, bpm: 180 }).events;
    expect(fast[1]!.atSec).toBeCloseTo(4 / 3);
    expect(fast[0]).toMatchObject({ fadeOutSec: 0 });
    expect(fast[0]!.durationSec).toBeCloseTo(4 / 3);
    expect(voice(tracks)[0]!.lengthSec).toBe(2);
  });

  it('plays the halves of a split as one', () => {
    const tracks = splitClip(withVoice(clip('a', 0, 4, { fadeOutSec: 1 })), 'a', 3, at120);
    expect(buildScore(tracks, beat).events).toMatchObject([
      { atSec: 0, offsetSec: 0, durationSec: 4, fadeOutSec: 1 },
    ]);
    const moved = moveClip(tracks, 'a', 0, 'voice', at120);
    expect(moved).toBe(tracks);
  });

  it('lets solo win over mute', () => {
    const tracks = changeTrack(withVoice(), 'voice', { soloed: true, muted: true });
    const strips = stripSettings(tracks);
    expect(strips.get('voice')!.audible).toBe(true);
    expect(strips.get(tracks[0]!.id)!.audible).toBe(false);
  });
});

describe('songs on the device', () => {
  it('turns the old chain of loops into clips back to back', () => {
    const old = { ...defaultProject(), song: [2, 2, 5] };
    const song = songFromBeat(old, 'My song');
    const bars = [2, 2, 5].map((slot) => old.slots[slot]!.bars * 4);
    expect(drums(song.tracks).map((c) => [c.slot, c.start])).toEqual([
      [2, 0],
      [2, bars[0]],
      [5, bars[0]! + bars[1]!],
    ]);
    expect(song.beat.song).toEqual([]);
    expect(drums(songFromBeat(defaultProject(), 'x').tracks)).toMatchObject([
      { slot: 0, length: 16 },
    ]);
  });

  it('reads back exactly what was saved', () => {
    const song = {
      ...newSong('Song'),
      tracks: withVoice(clip('a', 0, 2, { fadeInSec: 0.1 })),
      takes: [TAKE],
    };
    expect(parseSong(structuredClone(song))).toEqual(song);
  });

  it('repairs what it can and refuses what it cannot', () => {
    const song = { ...newSong('Song'), takes: [TAKE], tracks: withVoice(clip('a', 0, 2)) };
    for (const bad of [null, 1, 'x', [], {}, { ...song, version: 99 }, { ...song, id: 3 }]) {
      expect(parseSong(bad)).toBeNull();
    }
    const damaged = parseSong({
      ...song,
      beat: 'gone',
      cycle: { start: 9, end: 2 },
      tracks: [
        null,
        {
          kind: 'audio',
          volume: 'loud',
          clips: [clip('a', 0, 999), clip('b', NaN, 1), clip('c', 0, 1, { takeId: '?' }), 7],
        },
      ],
    })!;
    expect(damaged.tracks[0]!.kind).toBe('drums');
    expect(voice(damaged.tracks)).toHaveLength(2);
    expect(Math.max(...voice(damaged.tracks).map((c) => c.lengthSec))).toBe(10);
    expect(damaged.beat).toEqual(defaultProject());
    expect(damaged.cycle.end).toBeGreaterThan(damaged.cycle.start);
  });
});

describe('songs with mixing and takes on the device', () => {
  const full = () => {
    const layers = [
      { id: 'l1', takeId: 'other', shiftSec: -1.5 },
      { id: 'l2', takeId: 'take', shiftSec: 0 },
    ];
    const tracks = withVoice(clip('a', 0, 2, { layers }), clip('b', 4, 2, { blend: true }));
    const [drumTrack, audio] = tracks as [Tracks[number], AudioTrack];
    return {
      ...newSong('Song'),
      takes: [TAKE, { ...TAKE, id: 'other' }],
      beat: { ...changePad(defaultProject(), 6, ownPad('other')), song: [] },
      space: { reverb: 'hall' as const, delayBeats: 0.5, delayRepeats: 0.6 },
      tracks: [
        { ...drumTrack, automation: { pan: [{ id: 'p', beat: 3, value: -0.5 }] } },
        {
          ...audio,
          tuning: { ...NO_TUNING, on: true, strength: 0.6, speedMs: 20 },
          effects: {
            ...NO_EFFECTS,
            eq: {
              ...NO_EFFECTS.eq,
              on: true,
              lowCutHz: 90,
              lowDb: -2,
              midDb: 1,
              midHz: 700,
              highDb: 3,
            },
            compressor: { ...NO_EFFECTS.compressor, on: true, ratio: 3 },
            reverb: 0.4,
            delay: 0.1,
          },
          automation: {
            volume: [
              { id: 'v1', beat: 0, value: 0.2 },
              { id: 'v2', beat: 8, value: 1 },
              { id: 'v3', beat: 8, value: 0 },
            ],
          },
        },
      ],
    };
  };
  /** The song as damaged data, with one change to its audio track. */
  const damaged = (change: object) => {
    const song = JSON.parse(JSON.stringify(full())) as { tracks: object[] };
    song.tracks[1] = { ...song.tracks[1], ...change };
    return parseSong(song)!.tracks[1] as AudioTrack;
  };

  it('come back through JSON exactly as they were', () => {
    const song = full();
    expect(parseSong(JSON.parse(JSON.stringify(song)))).toEqual(song);
  });

  it('read older songs with everything switched off', () => {
    const without = (value: object, ...gone: string[]) =>
      Object.fromEntries(Object.entries(value).filter(([key]) => !gone.includes(key)));
    for (const version of [1, 2]) {
      const old = {
        ...without(newSong('Old'), 'space'),
        version,
        takes: [TAKE],
        tracks: withVoice(clip('a', 0, 2)).map((track) =>
          without(track, 'effects', 'automation', 'tuning'),
        ),
      };
      const song = parseSong(JSON.parse(JSON.stringify(old)))!;
      expect(song.version).toBe(4);
      expect(song.space).toEqual(DEFAULT_SPACE);
      expect(song.beat).not.toHaveProperty('pads');
      for (const track of song.tracks) {
        expect(track.effects).toEqual(NO_EFFECTS);
        expect(track.automation).toEqual({});
      }
      expect((song.tracks[1] as AudioTrack).tuning).toEqual(NO_TUNING);
      expect(voice(song.tracks)).toEqual([clip('a', 0, 2)]);
      expect(buildScore(song.tracks, song.beat).rides.size).toBe(0);
    }
  });

  it('repair damaged effects and tuning', () => {
    for (const effects of [null, 'loud', [], { eq: 7, compressor: null, reverb: 'x' }]) {
      expect(damaged({ effects, tuning: effects })).toMatchObject({
        effects: NO_EFFECTS,
        tuning: NO_TUNING,
      });
    }
    const { effects, tuning } = damaged({
      effects: {
        eq: { on: 1, lowCutHz: 5, lowDb: -400, midHz: 1e9, highDb: null },
        compressor: { on: true, thresholdDb: 40, ratio: 0, attackMs: -1, makeupDb: 1e3 },
        reverb: 7,
        delay: -7,
      },
      tuning: { on: 'yes', strength: 40, speedMs: 1e9 },
    });
    expect(effects.eq).toEqual({ ...NO_EFFECTS.eq, lowDb: -15, midHz: 8000 });
    expect(effects.compressor).toEqual({
      ...NO_EFFECTS.compressor,
      on: true,
      thresholdDb: 0,
      ratio: 1,
      attackMs: 0.1,
      releaseMs: NO_EFFECTS.compressor.releaseMs,
      makeupDb: 24,
    });
    expect([effects.reverb, effects.delay]).toEqual([1, 0]);
    expect(tuning).toEqual({ ...NO_TUNING, on: false, strength: 1, speedMs: MAX_TUNING_MS });
    const space = { reverb: 'cave', delayBeats: 0, delayRepeats: 4 };
    expect(parseSong({ ...full(), space })!.space).toEqual({
      reverb: DEFAULT_SPACE.reverb,
      delayBeats: 0.125,
      delayRepeats: 0.85,
    });
  });

  it('repair damaged lines: points in order, in range and not too many', () => {
    const { automation } = damaged({
      automation: {
        volume: [
          { id: 'late', beat: 9, value: 4 },
          { beat: 2, value: -4 },
          { id: 'x', beat: -1, value: 0.5 },
          { id: 'y', beat: 3, value: null },
          { id: 'z', value: 0.5 },
          'point',
        ],
        pan: [{ id: 'left', beat: 1, value: -9 }],
        reverb: [],
        delay: 'line',
        wobble: [{ id: 'w', beat: 1, value: 1 }],
      },
    });
    expect(Object.keys(automation).sort()).toEqual(['pan', 'volume']);
    expect(automation.volume!.map(({ beat, value }) => [beat, value])).toEqual([
      [2, 0],
      [9, 1],
    ]);
    expect(automation.volume![0]!.id).toMatch(/./);
    expect(automation.pan).toEqual([{ id: 'left', beat: 1, value: -1 }]);
    const endless = Array.from({ length: MAX_LINE_POINTS + 9 }, (_, beat) => ({ beat, value: 1 }));
    expect(damaged({ automation: { pan: endless } }).automation.pan).toHaveLength(MAX_LINE_POINTS);
    // What is no number at all may still be in the device's own store.
    const nothing = damaged({ automation: { volume: [{ id: 'n', beat: 1, value: NaN }] } });
    expect(nothing.automation).toEqual({});
  });

  it('repair damaged layers: what is heard is always one of them, and one is no choice', () => {
    const read = (layers: unknown) =>
      damaged({ clips: [{ ...clip('a', 0, 2, { offsetSec: 3 }), layers }] }).clips[0]!;
    const heard = { id: 'h', takeId: 'take', shiftSec: 0 };
    const other = { id: 'o', takeId: 'other', shiftSec: 1 };
    for (const none of [undefined, null, 'x', [], [heard], [null, 7], [{ ...other, takeId: '?' }]])
      expect(read(none)).not.toHaveProperty('layers');
    expect(read([other, heard]).layers).toEqual([other, heard]);
    expect(read([other]).layers).toMatchObject([other, { takeId: 'take', shiftSec: 0 }]);
    expect(read([{ ...other, shiftSec: 'late' }, heard]).layers![0]!.shiftSec).toBe(0);
    // Twice the same try is one, and no two go by the same name.
    expect(read([heard, { ...heard, id: 'again' }])).not.toHaveProperty('layers');
    const names = read([other, { ...heard, id: 'o' }]).layers!.map((layer) => layer.id);
    expect(new Set(names).size).toBe(2);
    const many = Array.from({ length: 40 }, (_, i) => ({ ...other, id: `${i}`, shiftSec: i / 9 }));
    const kept = read([heard, ...many]).layers!;
    expect(kept).toHaveLength(MAX_LAYERS);
    expect(kept[0]).toEqual(heard);
    expect(kept[MAX_LAYERS - 1]!.id).toBe('39');
  });

  it('give a pad the kit’s sound when its recording is not in the song', () => {
    const song = parseSong({ ...full(), takes: [TAKE] })!;
    expect(song.beat).not.toHaveProperty('pads');
    expect(songFromBeat(full().beat, 'New').beat).not.toHaveProperty('pads');
  });
});

describe('undo', () => {
  it('goes back and forward, joins one drag into a step, and forgets the oldest', () => {
    const { scale, space, master } = newSong('s');
    const a = { tracks: withVoice(), scale, space, master };
    const b = { ...a, tracks: changeTrack(a.tracks, 'voice', { volume: 0.5 }) };
    const c = { ...b, tracks: changeTrack(b.tracks, 'voice', { volume: 0.2 }) };
    let history = remember(EMPTY_HISTORY, a, 'volume');
    history = remember(history, b, 'volume');
    const back = undo(history, c)!;
    expect(back.step).toBe(a);
    expect(redo(back.history, a)!.step).toBe(c);
    expect(undo(EMPTY_HISTORY, a)).toBeNull();
    for (let i = 0; i < 60; i += 1) history = remember(history, a);
    expect(history.past).toHaveLength(HISTORY_STEPS);
  });

  it('knows which takes it could bring back', () => {
    const { scale, space, master } = newSong('s');
    const history = remember(EMPTY_HISTORY, {
      tracks: withVoice(clip('a', 0, 1)),
      scale,
      space,
      master,
    });
    expect(historyUses(history, 'take')).toBe(true);
    expect(historyUses(history, 'other')).toBe(false);
  });
});

describe('notes', () => {
  const context = { bpm: 120, takes: [] };
  const note = (midi: number, start: number, length = 1) => ({
    midi,
    start,
    length,
    velocity: 0.8,
  });
  /** A bass track with one clip, bars 2 and 3, holding notes at its beats 0, 3 and 6. */
  const written = (): Tracks => {
    let tracks = addNoteTrack([newSong('Song').tracks[0]!], 'bass', 'b');
    tracks = addNoteClip(tracks, 'b', 4, 8, context, 'clip');
    for (const [id, n] of Object.entries({
      x: note(36, 0),
      y: note(43, 3, 2),
      z: note(48, 6, 9),
    })) {
      tracks = addNote(tracks, 'clip', n, id);
    }
    return tracks;
  };
  const clips = (tracks: Tracks) => tracks[1]!.clips as readonly NoteClip[];
  const beat = { ...defaultProject(), bpm: 120 };
  const heard = (tracks: Tracks) =>
    buildScore(tracks, beat).notes.map((n) => [n.midi, n.atSec, n.durationSec]);

  it('sound in their place, and never past the end of their clip', () => {
    expect(heard(written())).toEqual([
      [36, 2, 0.5],
      [43, 3.5, 1],
      [48, 5, 1],
    ]);
    expect(buildScore(written(), beat).instruments.get('b')).toBe('bass');
  });

  it('are hidden by a trim and come back', () => {
    const shorter = trimClipStart(written(), 'clip', 5, context);
    expect(heard(shorter).map(([midi]) => midi)).toEqual([43, 48]);
    expect(heard(shorter)[0]![1]).toBe(3.5);
    expect(heard(trimClipStart(shorter, 'clip', 4, context))).toEqual(heard(written()));
    const longer = trimClipStart(written(), 'clip', 2, context);
    expect(clips(longer)[0]).toMatchObject({ start: 2, length: 10, offset: 0 });
    expect(heard(longer)).toEqual(heard(written()));
  });

  it('go with the half they begin in when the clip is split', () => {
    const halves = splitClip(written(), 'clip', 8, context);
    expect(clips(halves)).toHaveLength(2);
    expect(heard(halves)).toEqual([
      [36, 2, 0.5],
      [43, 3.5, 0.5],
      [43, 4, 0.5],
      [48, 5, 1],
    ]);
  });

  it('only go on instrument tracks', () => {
    const tracks = addAudioTrack(written(), 'a');
    expect(moveClip(tracks, 'clip', 4, 'a', context)).toBe(tracks);
  });

  it('move together and stop together at the edges', () => {
    const all = new Set(['x', 'y', 'z']);
    const moved = changeNotes(written(), 'clip', all, { type: 'move', beats: -2, semitones: 99 });
    expect(clips(moved)[0]!.notes.map((n) => [n.midi, n.start])).toEqual([
      [96, 0],
      [103, 3],
      [108, 6],
    ]);
    const tracks = written();
    expect(changeNotes(tracks, 'clip', new Set(['q']), { type: 'length', beats: 1 })).toBe(tracks);
    expect(removeNotes(tracks, 'clip', new Set())).toBe(tracks);
  });

  it('keep to the scale when they change pitch, and only then', () => {
    const scale = { root: 0, mode: 'minor' } as const;
    expect([60, 63, 67].every((midi) => inScale(midi, scale))).toBe(true);
    expect(inScale(64, scale)).toBe(false);
    let tracks = addNote(written(), 'clip', note(64, 1), 'e');
    const e = () => clips(tracks)[0]!.notes.find((n) => n.id === 'e')!;
    tracks = changeNotes(
      tracks,
      'clip',
      new Set(['e']),
      { type: 'move', beats: 1, semitones: 0 },
      scale,
    );
    expect(e()).toMatchObject({ midi: 64, start: 2 });
    tracks = changeNotes(
      tracks,
      'clip',
      new Set(['e']),
      { type: 'move', beats: 0, semitones: 2 },
      scale,
    );
    expect(e().midi).toBe(67);
  });

  it('are tidied to the grid of the song, not of the clip, and stay inside', () => {
    let tracks = addNoteTrack([newSong('Song').tracks[0]!], 'bass', 'b');
    tracks = addNoteClip(tracks, 'b', 0.5, 2, context, 'clip');
    for (const start of [0.1, 0.6, 1.9]) tracks = addNote(tracks, 'clip', note(40, start, 0.1));
    const at = clips(tidyNotes(tracks, 'clip', new Set(), 1))[0]!.notes.map((n) => n.start);
    expect(at).toEqual([0.5, 0.5, 1.5]);
  });

  it('are laid over what is there in one clip with it', () => {
    const laid = layNotes(written(), 'b', 9, [note(60, 9), note(62, 13)], context, 'new');
    expect(clips(laid)).toHaveLength(1);
    expect(clips(laid)[0]).toMatchObject({ id: 'clip', start: 4, length: 12 });
    expect(heard(laid).map(([midi]) => midi)).toEqual([36, 43, 60, 48, 62]);
    // The long note was cut off by the end of its clip, and still is.
    expect(heard(laid)[3]).toEqual([48, 5, 1]);
  });

  it('come back from the device as they were, and an older song gets no scale', () => {
    const song = {
      ...newSong('Song'),
      tracks: written(),
      scale: { root: 9, mode: 'minor' as const },
    };
    expect(parseSong(JSON.parse(JSON.stringify(song)))).toEqual(song);
    const old = { ...newSong('Old'), version: 1, scale: undefined };
    expect(parseSong(old)).toMatchObject({ version: 4, scale: null });
    const broken = JSON.parse(JSON.stringify(song)) as {
      tracks: { voice: string; clips: { notes: unknown[] }[] }[];
    };
    broken.tracks[1]!.voice = 'kazoo';
    broken.tracks[1]!.clips[0]!.notes.push({ midi: 400, start: 0, length: 1 }, null, { midi: 60 });
    expect(parseSong(broken)!.tracks[1]).toMatchObject({ voice: 'piano' });
    expect(clips(parseSong(broken)!.tracks)[0]!.notes).toHaveLength(3);
  });

  it('never share a name after a duplicate is recorded over', () => {
    const twice = duplicateClip(written(), 'clip', context, 'copy');
    const laid = layNotes(twice, 'b', 8, [note(60, 8, 8)], context);
    const ids = clips(laid)[0]!.notes.map((n) => n.id);
    expect(clips(laid)).toHaveLength(1);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('make a clip of their own beside one they only touch', () => {
    const laid = layNotes(written(), 'b', 12, [note(60, 12)], context);
    expect(clips(laid).map(({ start, length }) => [start, length])).toEqual([
      [4, 8],
      [12, 4],
    ]);
    const before = layNotes(written(), 'b', 0, [note(60, 3)], context);
    expect(clips(before).map(({ start, length }) => [start, length])).toEqual([
      [0, 4],
      [4, 8],
    ]);
  });

  it('that are hidden by a trim outlive a recording over their clip', () => {
    const trimmed = trimClipEnd(trimClipStart(written(), 'clip', 5, context), 'clip', 8, context);
    const laid = layNotes(trimmed, 'b', 5, [note(60, 6)], context);
    expect(heard(laid).map(([midi]) => midi)).toEqual([60, 43]);
    const back = trimClipEnd(trimClipStart(laid, 'clip', 4, context), 'clip', 12, context);
    expect(heard(back).map(([midi]) => midi)).toEqual([36, 60, 43, 48]);
  });

  it('are not lost when the clip under a recording runs past the longest song', () => {
    const fast = { bpm: 120, takes: [] };
    let tracks = addNoteTrack([newSong('Song').tracks[0]!], 'bass', 'b');
    tracks = addNoteClip(tracks, 'b', 1000, 100, fast, 'long');
    const laid = layNotes(tracks, 'b', 1004, [note(60, 1005)], { bpm: 70, takes: [] });
    expect(clips(laid)[0]).toMatchObject({ start: 1000, length: 100 });
    expect(clips(laid)[0]!.notes).toHaveLength(1);
  });

  it('go on sounding in the second half when they are held across a split', () => {
    const halves = splitClip(written(), 'clip', 7.5, context);
    expect(heard(halves)).toEqual([
      [36, 2, 0.5],
      [43, 3.5, 0.25],
      [43, 3.75, 0.75],
      [48, 5, 1],
    ]);
  });

  it('climb the scale a step at a time', () => {
    const scale = { root: 0, mode: 'major' } as const;
    let tracks = addNote(written(), 'clip', note(60, 1), 'c');
    const c = () => clips(tracks)[0]!.notes.find((n) => n.id === 'c')!.midi;
    const step = (semitones: number) => {
      const move = { type: 'move', beats: 0, semitones } as const;
      tracks = changeNotes(tracks, 'clip', new Set(['c']), move, scale);
      return c();
    };
    expect([1, 1, 1, 1, -1, -1].map(step)).toEqual([62, 64, 65, 67, 65, 64]);
  });

  it('name their track after its sound until someone names it', () => {
    const lead = setVoice(written(), 'b', 'lead');
    expect(lead[1]!.name).toBe('Lead');
    const named = changeTrack(lead, 'b', { name: 'Hook' });
    expect(setVoice(named, 'b', 'pad')[1]).toMatchObject({ name: 'Hook', voice: 'pad' });
  });
});
