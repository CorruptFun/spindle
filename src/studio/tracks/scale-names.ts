import type { Scale, ScaleMode } from './types';

/** C to B, the black keys by the names that keys mostly go by. */
export const ROOT_NAMES: readonly string[] = [
  'C',
  'C♯',
  'D',
  'E♭',
  'E',
  'F',
  'F♯',
  'G',
  'A♭',
  'A',
  'B♭',
  'B',
];

export const MODE_NAMES: Readonly<Record<ScaleMode, string>> = {
  major: 'major',
  minor: 'minor',
  'harmonic-minor': 'harmonic minor',
  dorian: 'dorian',
  mixolydian: 'mixolydian',
  'major-pentatonic': 'major pentatonic',
  'minor-pentatonic': 'minor pentatonic',
  blues: 'blues',
};

/** "A minor", "B♭ major pentatonic". */
export function scaleName({ root, mode }: Scale): string {
  return `${ROOT_NAMES[root] ?? ''} ${MODE_NAMES[mode]}`.trim();
}

export function sameScale(a: Scale | null, b: Scale | null): boolean {
  return a === b || (a?.root === b?.root && a?.mode === b?.mode);
}
