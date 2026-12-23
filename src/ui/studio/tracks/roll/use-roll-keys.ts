import { useEffect, useRef, useLayoutEffect } from 'react';
import { useTracks } from '@/state/tracks';
import { findClip } from '@/studio/tracks/edit';
import { heardNotes } from '@/studio/tracks/notes';
import { isNoteClip } from '@/studio/tracks/time';
import { keepsKey, tracksKey } from '../tracks-keys';

/** What an arrow moves a note by when there is no grid. */
const FINE_BEATS = 1 / 16;

/**
 * The piano roll's keys: choosing, moving, lengthening and removing notes. It
 * hears a key before the Tracks view does and takes it only when it means
 * something here, so Space still plays and Ctrl+Z still undoes.
 */
export function useRollKeys(grid: number, addAtPlayhead: () => void): void {
  const latest = useRef({ grid, addAtPlayhead });
  useLayoutEffect(() => {
    latest.current = { grid, addAtPlayhead };
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (document.querySelector('dialog[open]')) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[data-timeline]')) return;
      const state = useTracks.getState();
      const clip = findClip(state.song.tracks, state.openClipId)?.clip;
      if (!clip || !isNoteClip(clip)) return;
      const take = () => {
        event.preventDefault();
        event.stopPropagation();
      };

      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'a') {
        if (keepsKey(target, 'play')) return;
        take();
        state.selectNotes(heardNotes(clip).map((note) => note.id));
        return;
      }
      if (event.key === 'Escape' && state.noteIds.size > 0) {
        take();
        state.selectNotes([]);
        return;
      }
      if (event.key === 'Enter' && target?.matches('[data-roll]')) {
        take();
        latest.current.addAtPlayhead();
        return;
      }

      const key = tracksKey(event);
      if (!key || keepsKey(target, key)) return;
      const focused = target?.closest<HTMLElement>('[data-note-id]')?.dataset.noteId;
      const arrow = key === 'left' || key === 'right' || key === 'up' || key === 'down';
      if (!arrow && key !== 'delete') return;
      // On the keyboard to play, arrows go from key to key.
      if (arrow && target?.closest('[data-roll-keyboard]')) return;
      if (focused && !state.noteIds.has(focused)) state.selectNotes([focused]);
      if (useTracks.getState().noteIds.size === 0) return;
      take();
      if (key === 'delete') {
        state.removeNotes();
        // Its focus would go with it: leave the keyboard in the roll.
        if (focused) document.querySelector<HTMLElement>('[data-roll]')?.focus();
        return;
      }
      const by = key === 'right' || key === 'up' ? 1 : -1;
      const beats = by * (latest.current.grid || FINE_BEATS);
      if (key === 'up' || key === 'down') {
        const semitones = by * (event.shiftKey ? 12 : 1);
        state.changeNotes({ type: 'move', beats: 0, semitones });
      } else if (event.shiftKey) state.changeNotes({ type: 'length', beats });
      else state.changeNotes({ type: 'move', beats, semitones: 0 });

      // Moving past another moves the note in the page too, which costs it the focus.
      if (!focused) return;
      requestAnimationFrame(() => {
        const note = document.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(focused)}"]`);
        if (note && document.activeElement !== note) note.focus();
        note?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);
}
