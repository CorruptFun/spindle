import { describe, expect, it } from 'vitest';
import { eqIsHeard } from './TrackEq';
import { NO_EFFECTS, type Equaliser } from './types';

const eq = (change: Partial<Equaliser>): Equaliser => ({ ...NO_EFFECTS.eq, on: true, ...change });

describe('eqIsHeard', () => {
  it('says whether any band does something', () => {
    expect(eqIsHeard(eq({}))).toBe(false);
    for (const change of [
      { lowCutHz: 80 },
      { lowDb: 1 },
      { bodyDb: -3 },
      { midDb: 2 },
      { highDb: -1 },
    ]) {
      expect(eqIsHeard(eq(change))).toBe(true);
      expect(eqIsHeard(eq({ ...change, on: false }))).toBe(false);
    }
    // Where a band is does not count while it does nothing.
    expect(eqIsHeard(eq({ bodyHz: 500, midHz: 3000 }))).toBe(false);
  });
});
