import { describe, expect, it } from 'vitest';
import { BACKING_PRESETS } from '@/studio/tracks/voice';
import { backingName, presetVoices, stepChoices } from './backing-words';

const voices = (...ids: string[]) =>
  ids
    .flatMap((id) => BACKING_PRESETS.find((preset) => preset.id === id)!.voices(7))
    .map((voice, n) => ({ id: `${n}`, ...voice }));

describe('the name of a voice beside another', () => {
  it('goes by the steps between them in a scale of seven notes', () => {
    expect([0, 1, 2, 4, 7].map((steps) => backingName(steps, 7))).toEqual([
      'Double',
      'Second above',
      'Third above',
      'Fifth above',
      'Octave above',
    ]);
    expect(backingName(-2, 7)).toBe('Third below');
    expect(backingName(-7, 7)).toBe('Octave below');
  });

  it('counts steps or semitones where there are no such names', () => {
    expect(backingName(2, 5)).toBe('2 steps above');
    expect(backingName(-1, 5)).toBe('1 step below');
    expect(backingName(-5, 5)).toBe('Octave below');
    expect(backingName(3, 12)).toBe('3 semitones above');
    expect(backingName(-1, 12)).toBe('1 semitone below');
  });

  it('offers every step there is, highest first', () => {
    const choices = stepChoices(7);
    expect(choices).toHaveLength(15);
    expect(choices[0]).toEqual({ value: 7, name: 'Octave above' });
    expect(new Set(choices.map(({ name }) => name)).size).toBe(15);
  });
});

describe('which presets a track has', () => {
  const lit = (...ids: string[]) => [...presetVoices(voices(...ids), 7).keys()];

  it('knows each by its voices, however loud they are', () => {
    for (const { id } of BACKING_PRESETS) expect(lit(id)).toEqual([id]);
    expect(lit('double', 'third-above')).toEqual(['double', 'third-above']);
    const softer = voices('third-above').map((voice) => ({ ...voice, level: 0.1, pan: -1 }));
    expect([...presetVoices(softer, 7).keys()]).toEqual(['third-above']);
  });

  it('gives every voice to one preset only', () => {
    // A choir has a double and a third in it.
    const found = presetVoices(voices('choir'), 7);
    expect(found.get('choir')).toEqual(['0', '1', '2', '3']);
    expect(found.size).toBe(1);
  });

  it('knows none in voices of one’s own', () => {
    expect(presetVoices([{ id: 'a', steps: 3, level: 0.5, pan: 0 }], 7).size).toBe(0);
    expect(presetVoices([], 7).size).toBe(0);
  });
});
