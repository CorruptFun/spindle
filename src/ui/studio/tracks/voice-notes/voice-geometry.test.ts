import { describe, expect, it } from 'vitest';
import type { SungTake } from '@/state/tracks-types';
import { addAudioTrack, newSong, setPin, setTuning } from '@/studio/tracks';
import type { AudioClip, AudioTrack } from '@/studio/tracks/types';
import { PITCH_HEIGHT, pitchTop } from '../roll/roll-geometry';
import {
  barsOf,
  noteBeside,
  openingTop,
  placeInWords,
  snapPitch,
  soundLine,
} from './voice-geometry';

/** At 120 a beat is half a second. */
const BPM = 120;
const HOP = 0.01;
const hzOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** A take of two seconds: half a second each of two notes, with a rest after either. */
const sung: SungTake = {
  notes: [
    { startSec: 0, lengthSec: 0.5, midi: 56.8 },
    { startSec: 1, lengthSec: 0.5, midi: 62.3 },
  ],
  pitch: {
    hopSec: HOP,
    hz: Float32Array.from({ length: 200 }, (_, f) =>
      f < 50 ? hzOf(56.8) : f >= 100 && f < 150 ? hzOf(62.3) : 0,
    ),
    level: new Float32Array(200).fill(0.1),
  },
};
const takes = new Map([['A', sung]]);

const clip = (more: Partial<AudioClip> = {}): AudioClip => ({
  id: 'one',
  start: 4,
  takeId: 'A',
  offsetSec: 0,
  lengthSec: 2,
  fadeInSec: 0,
  fadeOutSec: 0,
  ...more,
});
const tracks = addAudioTrack(newSong('t').tracks, 'voice');
const trackOf = (all: typeof tracks) => all.find(({ id }) => id === 'voice') as AudioTrack;
const plain = trackOf(tracks);
const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];

describe('where the panel opens', () => {
  /** How many rows are free over the highest and under the lowest. */
  const free = (pitches: number[], rows: number) => {
    const top = openingTop(pitches, rows * PITCH_HEIGHT);
    const over = (pitchTop(Math.max(...pitches)) - top) / PITCH_HEIGHT;
    return [over, rows - over - (Math.max(...pitches) - Math.min(...pitches) + 1)];
  };

  it('has the notes in the middle where there is room', () => {
    expect(free([57, 60, 64], 20)).toEqual([6, 6]);
  });

  it('leaves room over the highest note, to drag it up into', () => {
    expect(free([57, 64], 14)).toEqual([4.5, 1.5]);
    expect(free([57, 64], 11)).toEqual([3, 0]);
    // However little there is: the lowest notes are not worth that.
    expect(free([57, 64], 7)[0]).toBe(2);
    expect(free([40, 76], 11)[0]).toBe(2);
  });
});

describe('the bars of a sung line', () => {
  it('stand where the notes are heard in the song, on what was sung', () => {
    const bars = barsOf([clip()], plain, takes, null, BPM);
    expect(bars).toMatchObject([
      { from: 0, to: 1, at: 4, sung: 56.8, goes: 56.8, pin: null },
      { from: 2, to: 3, at: 6, sung: 62.3, goes: 62.3, pin: null },
    ]);
    expect(new Set(bars.map(({ key }) => key)).size).toBe(2);
  });

  it('go where the tuning takes them', () => {
    const tuned = trackOf(setTuning(tracks, 'voice', { on: true, strength: 0.5, shift: 2 }));
    const goes = barsOf([clip()], tuned, takes, null, BPM).map((bar) => bar.goes);
    expect(goes[0]).toBeCloseTo(56.9 + 2);
    expect(goes[1]).toBeCloseTo(62.15 + 2);
    // In a scale without them, to the nearest that it has.
    const whole = trackOf(setTuning(tracks, 'voice', { on: true, strength: 1 }));
    const inG = barsOf([clip()], whole, takes, { root: 7, mode: 'major-pentatonic' }, BPM);
    expect(inG.map((bar) => bar.goes)).toEqual([57, 62]);
  });

  it('stay where they were put by hand, whatever the tuning', () => {
    const pinned = trackOf(
      setPin(setTuning(tracks, 'voice', { on: true, shift: 5 }), 'voice', 'A', sung.notes[0]!, 60),
    );
    const [first, second] = barsOf([clip()], pinned, takes, null, BPM);
    expect(first).toMatchObject({ sung: 56.8, goes: 60, pin: { midi: 60 } });
    expect(second!.pin).toBeNull();
  });

  it('follow trims and splits, one bar for each note that is heard', () => {
    const pieces = [
      clip({ id: 'left', lengthSec: 0.4 }),
      clip({ id: 'right', start: 4.8, offsetSec: 0.4, lengthSec: 1.6 }),
    ];
    const bars = barsOf(pieces, plain, takes, null, BPM);
    expect(bars.map(({ clipId }) => clipId)).toEqual(['left', 'right']);
    // Cut off where its clip ends, but still the whole note that is moved.
    expect(bars[0]).toMatchObject({ from: 0, span: { startSec: 0, lengthSec: 0.5 } });
    expect(bars[0]!.to).toBeCloseTo(0.8);
    expect(bars[1]!.from).toBeCloseTo(2);
  });

  it('show a note put by hand where nothing is heard any more', () => {
    const lost = trackOf(setPin(tracks, 'voice', 'A', { startSec: 1.6, lengthSec: 0.3 }, 64));
    const bars = barsOf([clip()], lost, takes, null, BPM);
    expect(bars).toHaveLength(3);
    expect(bars[2]).toMatchObject({ sung: null, goes: 64 });
    expect(bars[2]!.from).toBeCloseTo(3.2);
    // Not in a clip that does not play that part.
    expect(barsOf([clip({ lengthSec: 1.5 })], lost, takes, null, BPM)).toHaveLength(2);
  });

  it('are none while a take has not been listened to', () => {
    expect(barsOf([clip()], plain, new Map(), null, BPM)).toEqual([]);
  });
});

describe('where a bar can go', () => {
  it('snaps to the nearest note that is allowed', () => {
    expect(snapPitch(60.4, C_MAJOR)).toBe(60);
    expect(snapPitch(61, C_MAJOR)).toBe(60);
    expect(snapPitch(61.2, C_MAJOR)).toBe(62);
    expect(snapPitch(61.2, null)).toBe(61);
    expect(snapPitch(5, null)).toBe(21);
    expect(snapPitch(200, C_MAJOR)).toBe(108);
  });

  it('goes to the next one from wherever it was sung', () => {
    expect(noteBeside(60, C_MAJOR, 1)).toBe(62);
    expect(noteBeside(60, C_MAJOR, -1)).toBe(59);
    // A little flat of a note is on its way to it.
    expect(noteBeside(59.7, C_MAJOR, 1)).toBe(60);
    expect(noteBeside(59.7, null, -1)).toBe(59);
    expect(noteBeside(108, null, 1)).toBe(108);
  });
});

describe('the line of the voice', () => {
  const path = (from: number, to: number, pxPerBeat = 100) =>
    soundLine([clip()], takes, BPM, pxPerBeat, { from, to });

  it('is drawn where there is a note, and broken where there is none', () => {
    const line = path(0, 400);
    expect(line.match(/M/g)).toHaveLength(2);
    const [, x, y] = /^M([\d.]+) ([\d.]+)/.exec(line)!;
    expect(Number(x)).toBe(0);
    expect(Number(y)).toBeCloseTo(pitchTop(56.8) + PITCH_HEIGHT / 2, 0);
  });

  it('is no finer than the screen, and no longer than what is in view', () => {
    const points = (line: string) => line.match(/[ML]/g)?.length ?? 0;
    expect(points(path(0, 400, 10))).toBeLessThan(points(path(0, 400)));
    expect(path(110, 190)).toBe('');
    expect(points(path(0, 40))).toBeLessThan(points(path(0, 400)));
  });

  it('does not join two notes that are far apart', () => {
    const leap: SungTake = {
      ...sung,
      pitch: { ...sung.pitch, hz: sung.pitch.hz.map((_, f) => hzOf(f < 100 ? 50 : 62)) },
    };
    const line = soundLine([clip()], new Map([['A', leap]]), BPM, 100, { from: 0, to: 400 });
    expect(line.match(/M/g)).toHaveLength(2);
  });
});

describe('what is said of a pitch', () => {
  it('names the nearest note and how far off it is', () => {
    expect(placeInWords(57)).toBe('A3');
    expect(placeInWords(56.8)).toBe('A3, 20 cents low');
    expect(placeInWords(57.31)).toBe('A3, 31 cents high');
    // Nobody hears that.
    expect(placeInWords(57.03)).toBe('A3');
  });
});
