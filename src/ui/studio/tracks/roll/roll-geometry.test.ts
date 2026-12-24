import { describe, expect, it } from 'vitest';
import type { NoteClip } from '@/studio/tracks/types';
import { PLAIN_PAD } from '@/studio/types';
import {
  changeForDrag,
  edgeStep,
  homeKey,
  middleOf,
  pitchAt,
  PITCH_HEIGHT,
  pitchTop,
  ROLL_HEIGHT,
  seeing,
  startAt,
  upFrom,
} from './roll-geometry';

const clip: NoteClip = { id: 'c', start: 0.5, length: 8, offset: 1, notes: [] };
const note = { id: 'n', midi: 60, start: 2.1, length: 1, velocity: 0.8 };

describe('the piano roll', () => {
  it('opens its keyboard where a sound is played, and at the key a sound of one’s own is at', () => {
    const sound = { ...PLAIN_PAD, takeId: 't', name: 'Door', startSec: 0, lengthSec: 1 };
    expect(homeKey({ voice: 'bass', sample: null })).toBe(36);
    expect(homeKey({ voice: 'organ', sample: null })).toBe(48);
    expect(homeKey({ voice: 'bass', sample: { sound, rootMidi: 68.7 } })).toBe(60);
    expect(homeKey({ voice: 'bass', sample: { sound, rootMidi: 71.6 } })).toBe(72);
    expect(homeKey({ voice: 'bass', sample: { sound, rootMidi: 21 } })).toBe(24);
  });

  it('has a row for every key, highest at the top', () => {
    for (const midi of [21, 60, 108]) expect(pitchAt(pitchTop(midi) + 1)).toBe(midi);
    expect(pitchAt(-50)).toBe(108);
    expect(pitchAt(ROLL_HEIGHT + 50)).toBe(21);
    expect(pitchTop(60) - pitchTop(61)).toBe(PITCH_HEIGHT);
  });

  it('puts a tapped note on the song grid line before the finger, inside the clip', () => {
    expect(startAt(1.9, clip, 1)).toBe(1.5);
    expect(startAt(0.2, clip, 1)).toBe(0);
    expect(startAt(1.9, clip, 0)).toBe(1.9);
    expect(startAt(9, clip, 0)).toBeLessThan(8);
  });

  it('lands a dragged note on the grid, and leaves it in time when it only changes pitch', () => {
    // It sounds at beat 1.6 of the song.
    const still = changeForDrag(note, 'body', clip, { beats: 0.05, semitones: 2 }, 0.5);
    expect(still).toEqual({ type: 'move', beats: 0, semitones: 2 });
    const moved = changeForDrag(note, 'body', clip, { beats: 1, semitones: 0 }, 0.5);
    expect(moved.type === 'move' && 1.6 + moved.beats).toBeCloseTo(2.5);
  });

  it('never drags a note shorter than the next grid line after it begins', () => {
    const shorter = changeForDrag(note, 'end', clip, { beats: -5, semitones: 0 }, 0.5);
    expect(shorter.type === 'length' && note.length + shorter.beats).toBeCloseTo(0.4);
    const free = changeForDrag(note, 'end', clip, { beats: -5, semitones: 0 }, 0);
    expect(free.type === 'length' && note.length + free.beats).toBeCloseTo(1 / 16);
  });

  it('shortens a note from where it is seen to end, not from beyond its clip', () => {
    const long = { ...note, start: 7, length: 8 };
    const change = changeForDrag(long, 'end', clip, { beats: -1, semitones: 0 }, 0);
    expect(change.type === 'length' && long.length + change.beats).toBeCloseTo(1);
  });
});

describe('which rows are in view', () => {
  const room = 5 * PITCH_HEIGHT;
  /** The pitches whose rows are seen whole. */
  const seen = (top: number, height = room) => {
    const all = Array.from({ length: 88 }, (_, i) => 21 + i);
    return all.filter((m) => pitchTop(m) >= top && pitchTop(m) + PITCH_HEIGHT <= top + height);
  };

  it('begins with the first key of the keyboard, at the bottom', () => {
    expect(seen(upFrom(48, room))).toEqual([48, 49, 50, 51, 52]);
  });

  it('goes just as far as it takes to see a key, and not at all when it is seen', () => {
    const top = upFrom(48, room);
    expect(seeing(50, top, room)).toBe(top);
    expect(seen(seeing(55, top, room))).toEqual([51, 52, 53, 54, 55]);
    expect(seen(seeing(40, top, room))).toEqual([40, 41, 42, 43, 44]);
  });

  it('can leave room above it, to drag a note up into', () => {
    const top = seeing(52, upFrom(48, room), room, 2 * PITCH_HEIGHT);
    expect(seen(top)).toEqual([50, 51, 52, 53, 54]);
    expect(seeing(50, top, room, 2 * PITCH_HEIGHT)).toBe(top);
  });

  it('has the notes in the middle', () => {
    expect(seen(middleOf([60, 64], room))).toEqual([60, 61, 62, 63, 64]);
    expect(seen(middleOf([48, 72], room))).toEqual([58, 59, 60, 61, 62]);
  });
});

describe('dragging past the edge', () => {
  const [top, bottom] = [100, 300];
  const inASecond = (y: number) => edgeStep(y, top, bottom, 1000) / PITCH_HEIGHT;

  it('stays where it is while the pointer is over the rows, right up to the edge', () => {
    for (const y of [100, 101, 200, 299, 300]) expect(edgeStep(y, top, bottom, 16)).toBe(0);
  });

  it('goes on slowly enough to let go on the row that is meant, a little faster further out', () => {
    expect(inASecond(99)).toBeGreaterThan(-4);
    expect(inASecond(99)).toBeLessThan(-2);
    expect(inASecond(301)).toBeCloseTo(-inASecond(99));
    expect(inASecond(0)).toBeLessThan(inASecond(90));
    expect(inASecond(-5000)).toBeGreaterThan(-10);
  });

  it('goes as fast on every screen', () => {
    expect(edgeStep(90, top, bottom, 32)).toBeCloseTo(2 * edgeStep(90, top, bottom, 16));
  });
});
