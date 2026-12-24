import { describe, expect, it } from 'vitest';
import { firstAtOrAfter, Transport } from './transport';

describe('Transport', () => {
  it('counts in ahead of the place it plays from', () => {
    const transport = new Transport();
    transport.start(10, 4, 2);
    expect(transport.position(10)).toBe(2);
    expect(transport.position(12)).toBe(4);
    expect(transport.runs[0]!.audibleFrom).toBe(4);
    // Before it has begun: not running backwards.
    expect(transport.position(9)).toBe(2);
  });

  it('goes round a cycle, however short, without drifting', () => {
    const transport = new Transport();
    transport.setCycle({ startSec: 1, endSec: 2 });
    transport.start(100, 0);
    transport.extend(104.5);
    expect(transport.runs.map((run) => run.startsAt)).toEqual([100, 102, 103, 104]);
    expect(transport.position(101.5)).toBeCloseTo(1.5);
    expect(transport.position(103.25)).toBeCloseTo(1.25);
    transport.drop(103.5);
    expect(transport.runs).toHaveLength(2);
    expect(transport.position(104.5)).toBeCloseTo(1.5);
  });

  it('counts in once, then goes round and round', () => {
    // Two seconds of clicks ahead of a cycle from 4 s to 7 s, for take after take.
    const transport = new Transport();
    transport.setCycle({ startSec: 4, endSec: 7 });
    transport.start(10, 4, 2);
    transport.extend(14.9);
    expect(transport.runs).toHaveLength(1);
    transport.extend(21.5);
    expect(
      transport.runs.map(({ startsAt, from, audibleFrom, endsAt }) => [
        startsAt,
        from,
        audibleFrom,
        endsAt,
      ]),
    ).toEqual([
      [10, 2, 4, 15],
      [15, 4, 4, 18],
      [18, 4, 4, 21],
      [21, 4, 4, Infinity],
    ]);
    expect(transport.position(11)).toBe(3);
    expect(transport.position(12)).toBe(4);
    expect(transport.position(14.5)).toBe(6.5);
    expect(transport.position(15.5)).toBe(4.5);
    expect(transport.position(20)).toBe(6);
  });

  it('counts in ahead of a cycle at the very top of the song', () => {
    const transport = new Transport();
    transport.setCycle({ startSec: 0, endSec: 2 });
    transport.start(1, 0, 2);
    transport.extend(5.5);
    expect(transport.runs.map((run) => [run.startsAt, run.from])).toEqual([
      [1, -2],
      [5, 0],
    ]);
  });

  it('knows whether the cycle is still to catch it, however little music is in there', () => {
    const transport = new Transport();
    expect(transport.comesRound).toBe(false);
    transport.start(10, 0);
    expect(transport.comesRound).toBe(false);
    transport.setCycle({ startSec: 0, endSec: 8 });
    expect(transport.comesRound).toBe(true);
    // In a later round too, once the one before is forgotten.
    transport.extend(18.1);
    transport.drop(19.5);
    expect(transport.runs).toHaveLength(1);
    expect(transport.comesRound).toBe(true);
    // Started behind it, the song plays to its end.
    transport.start(10, 8);
    expect(transport.comesRound).toBe(false);
    transport.setCycle({ startSec: 0, endSec: 0 });
    transport.start(10, 0);
    expect(transport.comesRound).toBe(false);
  });

  it('plays on when it starts after the cycle, and ignores one with no length', () => {
    const transport = new Transport();
    transport.setCycle({ startSec: 1, endSec: 2 });
    transport.start(0, 2);
    transport.extend(50);
    expect(transport.runs).toHaveLength(1);
    transport.setCycle({ startSec: 60, endSec: 60 });
    transport.extend(100);
    expect(transport.runs).toHaveLength(1);
  });
});

describe('firstAtOrAfter', () => {
  it('finds its place, at the ends too', () => {
    const at = (n: number) => n;
    expect(firstAtOrAfter([1, 2, 2, 3], 2, at)).toBe(1);
    expect(firstAtOrAfter([1, 2], 9, at)).toBe(2);
    expect(firstAtOrAfter([], 0, at)).toBe(0);
  });
});
