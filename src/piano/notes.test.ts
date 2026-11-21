import { describe, expect, it } from 'vitest';
import {
  cAtOrBelow,
  isBlackKey,
  letterOf,
  noteName,
  octaveOf,
  parseNote,
  pitchClass,
  spokenName,
} from './notes';

describe('note names', () => {
  it('calls 60 middle C, in octave 4', () => {
    expect(noteName(60)).toBe('C4');
    expect(octaveOf(60)).toBe(4);
    expect(letterOf(60)).toBe('C');
    expect(noteName(69)).toBe('A4');
    expect(noteName(21)).toBe('A0');
    expect(noteName(108)).toBe('C8');
  });

  it('names black keys as sharps', () => {
    expect(noteName(61)).toBe('C#4');
    expect(spokenName(61)).toBe('C sharp 4');
    expect(spokenName(60)).toBe('C 4');
  });

  it('knows the five black keys of an octave', () => {
    const black = [...Array(12).keys()].filter((semitone) => isBlackKey(60 + semitone));
    expect(black).toEqual([1, 3, 6, 8, 10]);
  });

  it('finds the place in the octave of any note', () => {
    expect(pitchClass(60)).toBe(0);
    expect(pitchClass(71)).toBe(11);
    expect(pitchClass(-1)).toBe(11);
    expect(cAtOrBelow(67)).toBe(60);
    expect(cAtOrBelow(60)).toBe(60);
    expect(cAtOrBelow(59)).toBe(48);
  });
});

describe('parseNote', () => {
  it('reads letters, sharps, flats and octaves', () => {
    expect(parseNote('C4')).toBe(60);
    expect(parseNote('c4')).toBe(60);
    expect(parseNote('F#3')).toBe(54);
    expect(parseNote('Bb4')).toBe(70);
    expect(parseNote('A0')).toBe(21);
  });

  it('round-trips every key of the piano', () => {
    for (let midi = 21; midi <= 108; midi += 1) expect(parseNote(noteName(midi))).toBe(midi);
  });

  it('refuses what is not a note', () => {
    for (const text of ['', 'H4', 'C', '4', 'C#', 'C44', 'Cx4', ' C4']) {
      expect(parseNote(text)).toBeNull();
    }
  });
});
