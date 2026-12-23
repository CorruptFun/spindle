import { describe, expect, it } from 'vitest';
import { defaultProject } from '../project';
import {
  addAudioTrack,
  addLoopClip,
  audioSeconds,
  buildScore,
  changeTrack,
  deleteClip,
  duplicateClip,
  EMPTY_HISTORY,
  fadeClip,
  HISTORY_STEPS,
  historyUses,
  MAX_AUDIO_TRACKS,
  moveClip,
  newSong,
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
  type AudioClip,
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
});

describe('tracks', () => {
  it('stops at fifteen audio tracks and keeps the drums first', () => {
    let tracks = newSong('t').tracks;
    for (let i = 0; i < 20; i += 1) tracks = addAudioTrack(tracks);
    expect(tracks).toHaveLength(1 + MAX_AUDIO_TRACKS);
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
    for (const bad of [null, 1, 'x', [], {}, { ...song, version: 2 }, { ...song, id: 3 }]) {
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

describe('undo', () => {
  it('goes back and forward, joins one drag into a step, and forgets the oldest', () => {
    const a = withVoice();
    const b = changeTrack(a, 'voice', { volume: 0.5 });
    const c = changeTrack(b, 'voice', { volume: 0.2 });
    let history = remember(EMPTY_HISTORY, a, 'volume');
    history = remember(history, b, 'volume');
    const back = undo(history, c)!;
    expect(back.tracks).toBe(a);
    expect(redo(back.history, a)!.tracks).toBe(c);
    expect(undo(EMPTY_HISTORY, a)).toBeNull();
    for (let i = 0; i < 60; i += 1) history = remember(history, a);
    expect(history.past).toHaveLength(HISTORY_STEPS);
  });

  it('knows which takes it could bring back', () => {
    const history = remember(EMPTY_HISTORY, withVoice(clip('a', 0, 1)));
    expect(historyUses(history, 'take')).toBe(true);
    expect(historyUses(history, 'other')).toBe(false);
  });
});
