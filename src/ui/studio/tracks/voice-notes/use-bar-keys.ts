import { useEffect, useLayoutEffect, useRef } from 'react';
import { keepsKey, tracksKey } from '../tracks-keys';
import type { VoiceBar } from './voice-geometry';

interface BarKeysOptions {
  bars: readonly VoiceBar[];
  chosen: VoiceBar | null;
  choose: (bar: VoiceBar | null) => void;
  /** Up or down by a note, or by an octave. */
  move: (bar: VoiceBar, way: 1 | -1, octave: boolean) => void;
  putBack: (bar: VoiceBar) => void;
}

/**
 * The voice panel's keys: up and down move a sung note, left and right go from
 * one to the next, Delete puts it back. Heard before the Tracks view does, and
 * taken only when they mean something here, as in `use-roll-keys`.
 */
export function useBarKeys(options: BarKeysOptions): void {
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('dialog[open]')) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[data-timeline]')) return;
      const { bars, choose, move, putBack } = latest.current;
      const focused = target?.closest<HTMLElement>('[data-bar]')?.dataset.bar;
      const bar = bars.find(({ key }) => key === focused) ?? latest.current.chosen;
      const take = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      if (event.key === 'Escape' && latest.current.chosen) {
        take();
        choose(null);
        return;
      }
      const key = tracksKey(event);
      if (!key || keepsKey(target, key)) return;
      const along = key === 'left' || key === 'right';
      if (!along && key !== 'up' && key !== 'down' && key !== 'delete') return;
      if (!bar && !along) return;
      if (bars.length === 0) return;
      take();
      if (key === 'delete') {
        if (bar) putBack(bar);
        return;
      }
      let next = bar;
      if (along) {
        const at = bar ? bars.indexOf(bar) : key === 'right' ? -1 : bars.length;
        next = bars[Math.min(bars.length - 1, Math.max(0, at + (key === 'right' ? 1 : -1)))]!;
        choose(next);
      } else if (bar) {
        if (latest.current.chosen !== bar) choose(bar);
        move(bar, key === 'up' ? 1 : -1, event.shiftKey);
      }
      if (!next) return;
      const { key: id } = next;
      requestAnimationFrame(() => {
        const face = document.querySelector<HTMLElement>(`[data-bar="${CSS.escape(id)}"]`);
        if (face && document.activeElement !== face) face.focus({ preventScroll: true });
        face?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
}
