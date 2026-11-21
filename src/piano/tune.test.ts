import { describe, expect, it } from 'vitest';
import { parseTune } from './tune';

describe('parseTune', () => {
  it('reads notes that last one beat unless they say otherwise', () => {
    expect(parseTune('C4 D4:2 E4:.5 F4:2/3')).toEqual([
      { notes: [{ midi: 60, hand: 'right' }], beats: 1 },
      { notes: [{ midi: 62, hand: 'right' }], beats: 2 },
      { notes: [{ midi: 64, hand: 'right' }], beats: 0.5 },
      { notes: [{ midi: 65, hand: 'right' }], beats: 2 / 3 },
    ]);
  });

  it('ignores bar lines and the way the text is laid out', () => {
    expect(parseTune('C4 | D4 |\n   E4  ')).toHaveLength(3);
    expect(parseTune('')).toEqual([]);
  });

  it('reads chords, the left hand and rests', () => {
    expect(parseTune('<C3+E4:2 _:.5 _')).toEqual([
      {
        notes: [
          { midi: 48, hand: 'left' },
          { midi: 64, hand: 'right' },
        ],
        beats: 2,
      },
      { notes: [], beats: 0.5 },
      { notes: [], beats: 1 },
    ]);
  });

  it('counts a key written twice in a chord once', () => {
    expect(parseTune('C4+C4+E4')[0]!.notes).toHaveLength(2);
  });

  it('fails loudly on anything it cannot read', () => {
    for (const text of ['H4', 'C4:0', 'C4:x', 'C4:1:2', 'C4+', ':2', 'C4:-1', 'C4:1/0']) {
      expect(() => parseTune(text), text).toThrow();
    }
  });
});
