import { describe, expect, it } from 'vitest';
import type { NoteClip } from '@/studio/tracks/types';
import { PLAIN_PAD } from '@/studio/types';
import {
  changeForDrag,
  homeKey,
  pitchAt,
  PITCH_HEIGHT,
  pitchTop,
  ROLL_HEIGHT,
  startAt,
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
