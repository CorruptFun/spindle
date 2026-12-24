import { describe, expect, it } from 'vitest';
import type { Loudness } from '@/engine/master/types';
import { NO_MASTER } from '@/engine/master/types';
import { chosenTarget, peakWords, readingWords, type Choice } from './words';

const loud = (integrated: number, truePeakDb = -1): Loudness => ({
  integrated,
  truePeakDb,
  range: 6,
});
const on = { ...NO_MASTER, on: true };

describe('what was measured, in plain words', () => {
  it('says what a loudness is good for', () => {
    expect(readingWords(loud(-14.02), null)).toBe('−14.0 LUFS, right for streaming');
    expect(readingWords(loud(-9.3), null)).toBe('−9.3 LUFS, loud');
    expect(readingWords(loud(-19), null)).toBe('−19.0 LUFS, quieter than streaming');
    expect(readingWords(loud(-11.5), null)).toBe('−11.5 LUFS, louder than streaming needs');
    expect(readingWords(loud(-7), null)).toBe('−7.0 LUFS, very loud');
  });

  it('says so when the loudness asked for could not be reached', () => {
    const result = loud(-10.6);
    const choice: Choice = { id: 'loud', gainDb: 24, result };
    expect(readingWords(result, choice)).toBe('−10.6 LUFS, as near to Loud as it gets');
    // Another measurement is not the one that was made to be loud.
    expect(readingWords(loud(-10.6), choice)).toBe('−10.6 LUFS, louder than streaming needs');
  });

  it('says where the peaks are', () => {
    expect(peakWords(loud(-14, -1.02), on)).toBe('Peaks at −1.0 dB, touching the ceiling');
    expect(peakWords(loud(-14, -4.2), on)).toBe('Peaks at −4.2 dB');
    expect(peakWords(loud(-14, 0.3), NO_MASTER)).toBe('Peaks at +0.3 dB, over the top');
    expect(peakWords(loud(-14, -3), NO_MASTER)).toBe('Peaks at −3.0 dB');
  });
});

describe('which loudness is lit', () => {
  it('is As mixed with the master off, whatever it was set to', () => {
    expect(chosenTarget({ ...NO_MASTER, gainDb: 6 }, null, null)).toBe('mixed');
  });

  it('goes by what was measured', () => {
    expect(chosenTarget({ ...on, gainDb: 6 }, loud(-14.2), null)).toBe('streaming');
    expect(chosenTarget({ ...on, gainDb: 9 }, loud(-8.9), null)).toBe('loud');
    expect(chosenTarget({ ...on, gainDb: 3 }, loud(-17), null)).toBeNull();
  });

  it('remembers the choice while the gain is as it was left', () => {
    const choice: Choice = { id: 'loud', gainDb: 9, result: loud(-10.5) };
    expect(chosenTarget({ ...on, gainDb: 9 }, null, choice)).toBe('loud');
    expect(chosenTarget({ ...on, gainDb: 8 }, null, choice)).toBeNull();
  });

  it('is As mixed with no gain and nothing else to go by', () => {
    expect(chosenTarget(on, null, null)).toBe('mixed');
  });
});
