import { describe, expect, it } from 'vitest';
import { PLAIN_PAD } from '@/studio/types';
import { fitChoices, fitNote, likelyBeats } from './fit-note';

const sound = (lengthSec: number, fitBeats: number | null, semitones = 0) => ({
  ...PLAIN_PAD,
  takeId: 'a',
  name: 'Loop',
  startSec: 0,
  lengthSec,
  fitBeats,
  semitones,
});

describe('a sound that is to last so many beats', () => {
  it('is offered the number it is nearest to, as long as it is heard', () => {
    expect(likelyBeats(sound(1.9, null), 120)).toBe(4);
    // An octave up it is half as long.
    expect(likelyBeats(sound(1.9, null, 12), 120)).toBe(2);
  });

  it('says how long it is, and what it is made', () => {
    expect(fitNote(sound(1.9, null), 120)).toBe('Now 3.8 beats long. 4 is the closest.');
    expect(fitNote(sound(0.5, null), 120)).toBe('Now 1 beat long.');
    expect(fitNote(sound(1.9, 4), 120)).toBe('Lasts 4 beats at any tempo, at the same pitch.');
    expect(fitNote(sound(0.5, 1), 120)).toBe('Lasts 1 beat at any tempo, at the same pitch.');
  });

  it('says the share of a beat that a part of a loop lasts', () => {
    expect(fitNote(sound(0.25, 0.5), 120)).toBe('Lasts 0.5 beats at any tempo, at the same pitch.');
    expect(fitNote(sound(0.7, 1.392), 120)).toBe(
      'Lasts 1.39 beats at any tempo, at the same pitch.',
    );
  });

  it('can be chosen among the others when it lasts such a share', () => {
    const names = (fitBeats: number | null) => fitChoices(fitBeats).map(({ name }) => name);
    expect(names(null)).toEqual(['Off', '1', '2', '4', '8', '16']);
    expect(names(4)).toEqual(names(null));
    expect(names(0.5)).toEqual(['Off', '0.5', '1', '2', '4', '8', '16']);
    expect(fitChoices(1.392)[2]).toEqual({ value: 1.392, name: '1.39' });
  });

  it('says when that is too far', () => {
    expect(fitNote(sound(1, 16), 120)).toBe(
      'Too short for 16 beats: the rest of them stays silent.',
    );
    expect(fitNote(sound(8, 2), 120)).toBe('Too long for 2 beats: its end is cut off.');
  });
});
