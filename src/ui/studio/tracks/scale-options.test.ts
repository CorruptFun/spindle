import { describe, expect, it } from 'vitest';
import { MODES, readScale, ROOTS, SCALE_GROUPS, scaleValue } from './scale-options';

describe('the list of scales', () => {
  const all = SCALE_GROUPS.flatMap(({ options }) => options);

  it('has every scale once, by a name of its own', () => {
    expect(all).toHaveLength(12 * 8);
    expect(new Set(all.map(({ name }) => name)).size).toBe(96);
    expect(SCALE_GROUPS.map(({ name }) => name)).toEqual(MODES.map(({ name }) => name));
    expect(ROOTS).toHaveLength(12);
    expect(MODES.map(({ name }) => name)).toContain('Harmonic minor');
  });

  it('reads back what it wrote', () => {
    for (const { value } of all) expect(scaleValue(readScale(value))).toBe(value);
    expect(readScale(scaleValue(null))).toBeNull();
    expect(readScale('9 minor-pentatonic')).toEqual({ root: 9, mode: 'minor-pentatonic' });
  });
});
