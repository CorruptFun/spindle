import { describe, expect, it } from 'vitest';
import type { Loudness } from '@/engine/master/types';
import { NO_MASTER } from '@/engine/master/types';
import {
  chosenTarget,
  exportWords,
  heldMatch,
  matchAgain,
  peakWords,
  readingWords,
  sinceWords,
  type Choice,
} from './words';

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
    expect(readingWords(result, heldMatch(result, [choice]))).toBe(
      '−10.6 LUFS, as near to Loud as it gets',
    );
    // Its file has another rate, and is as loud to a hair.
    expect(readingWords(loud(-10.5), choice)).toBe('−10.5 LUFS, as near to Loud as it gets');
    // Another measurement is not the one that was made to be loud.
    expect(readingWords(loud(-10.6), heldMatch(loud(-10.6), [choice]))).toBe(
      '−10.6 LUFS, louder than streaming needs',
    );
  });

  it('says where the peaks are', () => {
    expect(peakWords(loud(-14, -1.02), on)).toBe('Peaks at −1.0 dB, touching the ceiling');
    expect(peakWords(loud(-14, -1.2), on)).toBe('Peaks at −1.2 dB');
    expect(peakWords(loud(-14, -4.2), on)).toBe('Peaks at −4.2 dB');
    expect(peakWords(loud(-14, 0.3), NO_MASTER)).toBe('Peaks at +0.3 dB, over the top');
    expect(peakWords(loud(-14, -3), NO_MASTER)).toBe('Peaks at −3.0 dB');
  });
});

describe('which loudness is lit', () => {
  const streaming: Choice = { id: 'streaming', gainDb: 6, result: loud(-14.1) };
  const matched = { ...on, gainDb: 6 };

  it('is As mixed with the master off, whatever it was set to', () => {
    expect(chosenTarget({ ...NO_MASTER, gainDb: 6 }, null, [streaming])).toBe('mixed');
  });

  it('goes by what was measured', () => {
    expect(chosenTarget(matched, loud(-14.2), [])).toBe('streaming');
    expect(chosenTarget({ ...on, gainDb: 9 }, loud(-8.9), [])).toBe('loud');
    expect(chosenTarget({ ...on, gainDb: 3 }, loud(-17), [])).toBeNull();
  });

  it('is the one that was asked for, as near to it as it gets', () => {
    const near: Choice = { id: 'loud', gainDb: 9, result: loud(-10.5) };
    expect(chosenTarget({ ...on, gainDb: 9 }, near.result, [near, streaming])).toBe('loud');
    expect(matchAgain({ ...on, gainDb: 9 }, near.result, [near, streaming])).toBeNull();
  });

  it('is none once the song has changed, and that one can be matched again', () => {
    expect(chosenTarget(matched, null, [streaming])).toBeNull();
    expect(matchAgain(matched, null, [streaming])?.name).toBe('Streaming');
    // Measured, or exported, as it is now.
    expect(chosenTarget(matched, loud(-18.7), [streaming])).toBeNull();
    expect(matchAgain(matched, loud(-18.7), [streaming])?.id).toBe('streaming');
    // It came out as loud all the same.
    expect(matchAgain(matched, loud(-13.9), [streaming])).toBeNull();
  });

  it('can be matched again to what this gain was found for, not to what was undone', () => {
    const undone: Choice = { id: 'loud', gainDb: 11, result: loud(-9) };
    expect(matchAgain(matched, null, [undone, streaming])?.id).toBe('streaming');
    // Turned by hand, it was not left at either.
    expect(matchAgain({ ...on, gainDb: 8 }, null, [undone, streaming])).toBeNull();
    expect(matchAgain({ ...matched, on: false }, null, [streaming])).toBeNull();
  });

  it('is As mixed with no gain and nothing else to go by', () => {
    expect(chosenTarget(on, null, [])).toBe('mixed');
  });
});

describe('a song whose loudness is not known', () => {
  it('says why', () => {
    const target = matchAgain({ ...on, gainDb: 6 }, null, [
      { id: 'streaming', gainDb: 6, result: loud(-14) },
    ]);
    expect(sinceWords(target, true)).toBe(
      'The song has changed since it was matched to Streaming.',
    );
    expect(sinceWords(null, true)).toBe('The song has changed since it was measured.');
    expect(sinceWords(null, false)).toBe('Not measured yet.');
  });
});

describe('what the export sheet says', () => {
  const matched = { ...on, gainDb: 6 };
  const streaming: Choice = { id: 'streaming', gainDb: 6, result: loud(-14) };
  const of = (song: Partial<Parameters<typeof exportWords>[0]>) =>
    exportWords({ master: matched, loudness: null, file: null, choices: [], ...song });

  it('offers to make a song loud that has no master', () => {
    expect(of({ master: NO_MASTER })).toEqual({
      words: [],
      offer: { id: 'streaming', label: 'Make it loud enough for streaming' },
    });
    expect(of({ master: NO_MASTER, file: loud(-20.1, -3) }).words).toEqual([
      'The file is −20.1 LUFS, quieter than streaming. Peaks at −3.0 dB.',
    ]);
  });

  it('is content with a song that is as loud as it was made', () => {
    expect(of({ loudness: streaming.result, choices: [streaming] })).toEqual({
      words: [
        'The master is on: the file is made with it.',
        'The song is −14.0 LUFS, right for streaming. Peaks at −1.0 dB, touching the ceiling.',
      ],
      offer: null,
    });
    // Nor does it ask for more of one that cannot be had louder.
    const near: Choice = { id: 'streaming', gainDb: 6, result: loud(-20) };
    const exported = of({ loudness: near.result, file: loud(-20.02), choices: [near] });
    expect(exported.offer).toBeNull();
    expect(exported.words[0]).toMatch(/as near to Streaming as it gets/);
  });

  it('says before the export that the song has changed, and how to mend it', () => {
    expect(of({ choices: [streaming] })).toEqual({
      words: [
        'The master is on: the file is made with it.',
        'The song has changed since it was matched to Streaming.',
      ],
      offer: { id: 'streaming', label: 'Match again' },
    });
  });

  it('says it after the export too, with how loud the file came out', () => {
    const file = loud(-17.3, -3.5);
    expect(of({ loudness: file, file, choices: [streaming] })).toEqual({
      words: [
        'The file is −17.3 LUFS, quieter than streaming. Peaks at −3.5 dB.',
        'The song has changed since it was matched to Streaming.',
      ],
      offer: { id: 'streaming', label: 'Match again' },
    });
  });

  it('does not keep quiet about a song nobody has measured since the app was opened', () => {
    const { words, offer } = of({});
    expect(words[1]).toBe('How loud the song is now is not known.');
    expect(offer?.label).toBe('Make it loud enough for streaming');
    const file = loud(-18);
    expect(of({ loudness: file, file }).offer?.id).toBe('streaming');
    const loudFile = loud(-9);
    expect(of({ loudness: loudFile, file: loudFile }).offer).toBeNull();
  });
});
