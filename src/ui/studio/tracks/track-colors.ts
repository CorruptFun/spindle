import type { CSSProperties } from 'react';

const COLORS = ['var(--deck-a)', 'var(--deck-b)', 'var(--deck-c)', 'var(--deck-d)'] as const;

/**
 * Inline style that hands a track's colour to everything drawn inside the
 * element as `--track`. The four colours take turns down the song, so the
 * track's name always stands beside its colour.
 */
export function trackStyle(index: number): CSSProperties {
  return { '--track': COLORS[index % COLORS.length] } as CSSProperties;
}
