import { describe, expect, it } from 'vitest';
import { dbToGain } from '@/lib/audio-math';
import { ADVICE, createLevelJudge, type LevelWord } from './level-advice';

/** Feed a level for some seconds, sixty times each, and give what is said at the end. */
function judge() {
  const { hear } = createLevelJudge();
  let now = 0;
  return (db: number, seconds: number): LevelWord => {
    let word: LevelWord = 'waiting';
    for (let n = 0; n < seconds * 60; n += 1) {
      now += 1000 / 60;
      word = hear(db === -Infinity ? 0 : dbToGain(db), now);
    }
    return word;
  };
}

describe('the level of the microphone, in words', () => {
  it('waits for something to be sung', () => {
    const hear = judge();
    expect(hear(-Infinity, 5)).toBe('waiting');
    // A quiet room.
    expect(hear(-55, 5)).toBe('waiting');
  });

  it('tells low, good and high from each other', () => {
    expect(judge()(-32, 1.5)).toBe('low');
    expect(judge()(-14, 1)).toBe('good');
    expect(judge()(-6, 1)).toBe('good');
    expect(judge()(-1.5, 1)).toBe('high');
  });

  it('does not call a loud note too low while it is only beginning', () => {
    const hear = judge();
    const said = [hear(-Infinity, 1), hear(-38, 0.1), hear(-30, 0.3), hear(-26, 0.2), hear(-10, 1)];
    expect(said).toEqual(['waiting', 'waiting', 'waiting', 'waiting', 'good']);
  });

  it('goes by the loudest of the last while, not by every breath', () => {
    const hear = judge();
    hear(-10, 0.3);
    expect(hear(-30, 1)).toBe('good');
    // Sung more softly for longer than that.
    expect(hear(-30, 4)).toBe('low');
  });

  it('keeps what it said while nobody sings, but not for ever', () => {
    const hear = judge();
    hear(-10, 1);
    expect(hear(-60, 6)).toBe('good');
    expect(hear(-60, 10)).toBe('waiting');
  });

  it('holds on to a clip long enough to be read, however softly it goes on', () => {
    const hear = judge();
    hear(-10, 1);
    expect(hear(0, 0.02)).toBe('clipped');
    expect(hear(-12, 4)).toBe('clipped');
    expect(hear(-12, 3)).toBe('good');
  });

  it('has a word and a line of advice for each', () => {
    for (const { word, advice } of Object.values(ADVICE)) {
      expect(word.length).toBeLessThan(14);
      expect(advice).toMatch(/^[A-Z].*\.$/);
    }
    expect(ADVICE.clipped.word).toBe(ADVICE.high.word);
  });
});
