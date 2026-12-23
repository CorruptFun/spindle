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
