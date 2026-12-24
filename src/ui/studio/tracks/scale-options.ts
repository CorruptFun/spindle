import type { Scale } from '@/studio/tracks/types';

const ROOTS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

/** Every scale a song can have, for a list. The value of each is what `scaleValue` gives. */
export const SCALES: readonly { value: string; name: string }[] = [
  { value: 'off', name: 'All notes' },
  ...(['major', 'minor'] as const).flatMap((mode) =>
    ROOTS.map((root, index) => ({ value: `${index} ${mode}`, name: `${root} ${mode}` })),
  ),
];

export function scaleValue(scale: Scale | null): string {
  return scale ? `${scale.root} ${scale.mode}` : 'off';
}

export function readScale(value: string): Scale | null {
  const [root, mode] = value.split(' ');
  return value === 'off' ? null : { root: Number(root), mode: mode as Scale['mode'] };
}
