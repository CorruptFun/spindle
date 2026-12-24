import { describe, expect, it } from 'vitest';
import { RIDE_UNITY } from '@/engine/fx/types';
import type { AudioEvent } from '@/engine/tracks/types';
import { defaultProject } from '../project';
import {
  addAudioTrack,
  addLoopClip,
  addNote,
  addNoteClip,
  addNoteTrack,
  addPoint,
  buildScore,
  changeEffects,
  chooseLayer,
  clearLine,
  duplicateClip,
  fadeClip,
  keepChosen,
  newSong,
  NO_TUNING,
  recordOver,
  scoreOf,
  setTuning,
  splitClip,
  voiceBufferId,
  type AudioClip,
  type AudioTrack,
  type Scale,
  type Take,
  type Tracks,
  type Tuning,
} from '.';

const take = (id: string, seconds: number): Take => ({
  id,
  name: id,
  kind: 'recording',
  sampleRate: 1000,
  frames: seconds * 1000,
  channels: 1,
  createdAt: 0,
});
const takes = [take('A', 10), take('B', 10)];
const at120 = { bpm: 120, takes };
const beat = { ...defaultProject(), bpm: 120 };

/** Beats 4 to 12 of take A from 1 s, with take B from 3 s as another try. */
const tried = (more: Partial<AudioClip> = {}): AudioClip => ({
  id: 'comp',
  start: 4,
  takeId: 'A',
  offsetSec: 1,
  lengthSec: 4,
  fadeInSec: 0,
  fadeOutSec: 0,
  layers: [
    { id: 'a', takeId: 'A', shiftSec: 0 },
    { id: 'b', takeId: 'B', shiftSec: 2 },
  ],
  ...more,
});

function withClips(...clips: AudioClip[]): Tracks {
  const tracks = addAudioTrack(newSong('t').tracks, 'voice');
  return tracks.map((track) => (track.kind === 'audio' ? { ...track, clips } : track));
}

const events = (tracks: Tracks, bpm = 120) =>
  buildScore(tracks, { ...beat, bpm }, { takes }).events;

/** How loud a recording is at a time in the song, as the player fades it: straight up and down. */
function levelAt(event: AudioEvent, sec: number): number {
  const at = sec - event.atSec;
  if (at < 0 || at > event.durationSec) return 0;
  const up = event.fadeInSec > 0 ? at / event.fadeInSec : 1;
  const down = event.fadeOutSec > 0 ? (event.durationSec - at) / event.fadeOutSec : 1;
  return Math.min(1, up, down);
}

describe('cuts between tries', () => {
  /** A up to beat 8, which is 4 seconds in, then B. */
  const comped = () => chooseLayer(withClips(tried()), 'comp', 'b', 8, 12, at120);

  it('are smoothed over: both sound for 10 ms round the cut, as loud together as one', () => {
    const [a, b, ...more] = events(comped()) as [AudioEvent, AudioEvent];
    expect(more).toEqual([]);
    expect(a.atSec + a.durationSec).toBeCloseTo(4.005, 9);
    expect(b.atSec).toBeCloseTo(3.995, 9);
    expect(b.offsetSec).toBeCloseTo(5 - 0.005, 9);
    expect(b.atSec + b.durationSec).toBeCloseTo(6, 9);
    for (let ms = -20; ms <= 20; ms += 0.5) {
      const together = Math.hypot(levelAt(a, 4 + ms / 1000), levelAt(b, 4 + ms / 1000));
      expect(Math.abs(20 * Math.log10(together))).toBeLessThan(1);
    }
    expect(levelAt(a, 4)).toBeCloseTo(levelAt(b, 4));
  });

  it('leave the outer ends and the fades someone made alone', () => {
    const faded = fadeClip(comped(), 'comp', { fadeInSec: 0.3 });
    expect(events(faded)[0]).toMatchObject({ atSec: 2, offsetSec: 1, fadeInSec: 0.3 });
    const [a, b] = events(fadeClip(comped(), 'comp', { fadeOutSec: 0.5 }));
    expect(a).toMatchObject({ durationSec: 2, fadeOutSec: 0.5 });
    expect(b).toMatchObject({ atSec: 4, offsetSec: 5, fadeInSec: 0 });
  });

  it('are smoothed only as far as both recordings go', () => {
    // B is there from 3 ms before the cut on; then not a moment before it.
    const from = (shiftSec: number) =>
      withClips(
        tried({
          lengthSec: 2,
          layers: [
            { id: 'a', takeId: 'A', shiftSec: 0 },
            { id: 'b', takeId: 'B', shiftSec },
          ],
        }),
      );
    const late = events(chooseLayer(from(-1.997), 'comp', 'b', 6, 8, at120));
    expect(late[1]!.offsetSec).toBeCloseTo(0, 9);
    expect(late[1]!.atSec).toBeCloseTo(3 - 0.003, 9);
    expect(late[0]!.durationSec).toBeCloseTo(1.003, 9);
    const none = events(chooseLayer(from(-2), 'comp', 'b', 6, 8, at120));
    expect(none).toMatchObject([
      { atSec: 2, durationSec: 1, fadeOutSec: 0 },
      { atSec: 3, offsetSec: 0, fadeInSec: 0 },
    ]);
    // A runs out at the cut.
    const short = [take('A', 3), take('B', 10)];
    const out = buildScore(comped(), beat, { takes: short }).events;
    expect(out).toMatchObject([
      { durationSec: 2, fadeOutSec: 0 },
      { atSec: 4, fadeInSec: 0 },
    ]);
  });

  it('are still smooth once the choice is made for good, and round a recording over part of a clip', () => {
    expect(events(keepChosen(comped(), 'comp'))).toEqual(events(comped()));
    const old = tried({ id: 'old', layers: undefined });
    const over = recordOver(
      withClips(old),
      'voice',
      tried({ id: 'new', start: 6, lengthSec: 1, takeId: 'B', layers: undefined }),
      at120,
    );
    const three = events(over);
    expect(three.map((event) => event.fadeInSec > 0)).toEqual([false, true, true]);
    expect(events(keepChosen(over, 'new'))).toEqual(three);
  });

  it('are smooth after a change of tempo, where a piece runs into the next', () => {
    const [a, b] = events(comped(), 150) as [AudioEvent, AudioEvent];
    expect(b.atSec).toBeCloseTo(3.2 - 0.005, 9);
    expect(a.atSec + a.durationSec).toBeCloseTo(3.2 + 0.005, 9);
    expect(events(comped(), 100).every((event) => event.fadeInSec === 0)).toBe(true);
  });

  it('are none of its business between clips that are not one part', () => {
    const one = tried({ layers: undefined });
    const two = tried({ id: 'two', start: 12, takeId: 'B', layers: undefined });
    for (const next of [two, { ...two, takeId: 'A' }]) {
      expect(events(withClips(one, next))).toMatchObject([
        { atSec: 2, offsetSec: 1, durationSec: 4, fadeOutSec: 0 },
        { atSec: 6, offsetSec: 1, durationSec: 4, fadeInSec: 0 },
      ]);
    }
    const twice = duplicateClip(withClips(tried()), 'comp', at120);
    expect(events(twice).map((event) => event.fadeInSec)).toEqual([0, 0]);
  });

  it('cannot be heard at all where one try carries on', () => {
    const halves = splitClip(withClips(tried()), 'comp', 8, at120);
    expect(events(halves)).toEqual(events(withClips(tried())));
  });
});

describe('lines along the song', () => {
  it('become rides in seconds, for the tracks and settings that have any', () => {
    let tracks = addPoint(withClips(), 'voice', 'volume', { beat: 4, value: 0 }, 'p');
    tracks = addPoint(tracks, 'voice', 'volume', { beat: 8, value: RIDE_UNITY }, 'q');
    tracks = addPoint(tracks, tracks[0]!.id, 'pan', { beat: 2, value: -1 }, 'r');
    const { rides } = buildScore(tracks, { ...beat, bpm: 60 });
    expect([...rides]).toEqual([
      [tracks[0]!.id, { pan: [{ atSec: 2, value: -1 }] }],
      [
        'voice',
        {
          volume: [
            { atSec: 4, value: 0 },
            { atSec: 8, value: RIDE_UNITY },
          ],
        },
      ],
    ]);
    const cleared = clearLine(clearLine(tracks, 'voice', 'volume'), tracks[0]!.id, 'pan');
    expect(buildScore(cleared, beat).rides.size).toBe(0);
  });
});

describe('tuned tracks', () => {
  const on: Tuning = { ...NO_TUNING, on: true };
  const scale: Scale = { root: 9, mode: 'minor' };

  it('play the tuned recording once it is there, and the plain one until then', () => {
    const tracks = setTuning(withClips(tried({ layers: undefined })), 'voice', on);
    const plain = buildScore(tracks, beat);
    expect(plain.events[0]!.bufferId).toBe('A');
    expect(buildScore(tracks, beat, { scale, ready: () => false }).events).toEqual(plain.events);
    const id = voiceBufferId(tracks[1] as AudioTrack, 'A', scale)!;
    const asked: string[] = [];
    const ready = (bufferId: string) => {
      asked.push(bufferId);
      return bufferId === id;
    };
    expect(buildScore(tracks, beat, { scale, ready }).events).toEqual([
      { ...plain.events[0]!, bufferId: id },
    ]);
    expect(asked).toContain(id);
    // Another scale is another recording, which is not there.
    expect(buildScore(tracks, beat, { scale: null, ready }).events).toEqual(plain.events);
    const off = setTuning(tracks, 'voice', { on: false });
    expect(buildScore(off, beat, { scale, ready: () => true }).events).toEqual(plain.events);
  });

  it('have a name for every setting that sounds different, and only those', () => {
    const nameOf = (takeId: string, tuning: Tuning, songScale: Scale | null) => {
      const tracks = setTuning(withClips(tried()), 'voice', tuning);
      return voiceBufferId(tracks[1] as AudioTrack, takeId, songScale);
    };
    const names = [
      nameOf('A', on, scale),
      nameOf('B', on, scale),
      nameOf('A', { ...on, strength: 0.81 }, scale),
      nameOf('A', { ...on, speedMs: 0 }, scale),
      nameOf('A', on, null),
      nameOf('A', on, { ...scale, root: 0 }),
      nameOf('A', on, { ...scale, mode: 'major' }),
      'A',
    ];
    expect(new Set(names).size).toBe(names.length);
    expect(nameOf('A', on, { ...scale })).toBe(names[0]);
    expect(nameOf('A', { ...on, on: false }, scale)).toBeNull();
  });
});

describe('a score', () => {
  const context = { bpm: 120, takes };
  const whole = (): Tracks => {
    let tracks = addLoopClip(withClips(tried()), 0, 2, context, 0);
    tracks = addNoteTrack(tracks, 'bass', 'bass');
    tracks = addNoteClip(tracks, 'bass', 0, 8, context, 'riff');
    tracks = addNote(tracks, 'riff', { midi: 40, start: 0, length: 1, velocity: 1 });
    tracks = addPoint(tracks, 'bass', 'pan', { beat: 0, value: 1 });
    return addPoint(tracks, 'voice', 'delay', { beat: 0, value: 1 });
  };

  it('is what it always was for a song with nothing new in it', () => {
    const tracks = withClips(tried({ layers: undefined }));
    const score = buildScore(tracks, beat);
    expect(score.rides.size).toBe(0);
    expect(buildScore(tracks, beat, { scale: null, ready: () => true, takes })).toEqual(score);
    // Switching things on changes how it is mixed, not what is played.
    const mixed = changeEffects(tracks, 'voice', { eq: { on: true }, reverb: 1 });
    expect(buildScore(mixed, beat)).toEqual(score);
    expect(NO_TUNING.on).toBe(false);
  });

  it('can be taken apart into one for each track, as long as the whole', () => {
    const tracks = whole();
    const score = buildScore(tracks, beat);
    const drums = scoreOf(score, tracks[0]!.id);
    const voice = scoreOf(score, 'voice');
    const bass = scoreOf(score, 'bass');
    expect(drums).toMatchObject({ events: [], notes: [], hits: score.hits });
    expect(drums.hits.length).toBeGreaterThan(0);
    expect([drums.instruments.size, drums.rides.size]).toEqual([0, 0]);
    expect(voice).toMatchObject({ events: score.events, notes: [], hits: [] });
    expect([...voice.rides.keys()]).toEqual(['voice']);
    expect(bass).toMatchObject({ events: [], notes: score.notes, hits: [] });
    expect([...bass.instruments]).toEqual([['bass', 'bass']]);
    expect([...bass.rides.keys()]).toEqual(['bass']);
    for (const part of [drums, voice, bass]) {
      expect(part).toMatchObject({ endSec: score.endSec, secPerBeat: 0.5, beatsPerBar: 4 });
    }
  });
});
