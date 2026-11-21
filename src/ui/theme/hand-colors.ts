import type { CSSProperties } from 'react';
import type { Hand } from '@/piano/types';

const HAND_COLOR: Record<Hand, string> = {
  right: 'var(--hand-right)',
  left: 'var(--hand-left)',
};

/** Inline style that hands a hand's colour to everything drawn inside the element as `--hand`. */
export function handStyle(hand: Hand): CSSProperties {
  return { '--hand': HAND_COLOR[hand] } as CSSProperties;
}
