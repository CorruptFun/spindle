import { useEffect } from 'react';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { findClip } from '@/studio/tracks/edit';
import { isDrumClip } from '@/studio/tracks/time';
import { toggleAutomation } from './automation-switch';
import { nudgeBeats } from './geometry';
import { keepsKey, tracksKey, worksBeside, type TracksKey } from './tracks-keys';

/** An arrow key on a clip that has the focus: along by the snap unit, or to the next track of its kind. */
function nudgeClip(clipId: string, key: TracksKey): void {
  const { song, snap, editClip } = useTracks.getState();
  const found = findClip(song.tracks, clipId);
  if (!found) return;
  const { clip, track } = found;

  if (key === 'left' || key === 'right') {
    const step = nudgeBeats(snap, isDrumClip(clip), useStudio.getState().project.bpm);
    const start = Math.max(0, clip.start + (key === 'right' ? step : -step));
    if (start !== clip.start) editClip(clipId, { type: 'move', start, trackId: track.id });
  } else {
    const target = song.tracks[song.tracks.indexOf(track) + (key === 'down' ? 1 : -1)];
    if (!target || target.kind !== track.kind) return;
    editClip(clipId, { type: 'move', start: clip.start, trackId: target.id });
  }

  // Moving past its neighbour moves the clip in the page too, which costs it the focus.
  requestAnimationFrame(() => {
    const face = document.querySelector<HTMLElement>(
      `[data-clip-id="${CSS.escape(clipId)}"] > button`,
    );
    if (face && document.activeElement !== face) face.focus();
    else face?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
}

/**
 * The Tracks view's keys on a computer keyboard (the map is in `tracks-keys.ts`),
 * for as long as it is on screen. As in the Beat view, a key that is ours is
 * ours alone: Space on a button that has the focus plays the song and does not
 * also press the button.
 */
export function useTracksKeys(): void {
  useEffect(() => {
    /** Keys that went down as ours, so that their coming up can be kept from the page as well. */
    const down = new Set<string>();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const key = tracksKey(event);
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (!key || keepsKey(target, key)) return;
      const sheets = [...document.querySelectorAll<HTMLElement>('dialog[open]')];
      if (sheets.length > 0) {
        // One in the middle of the screen has the keyboard to itself.
        const beside = sheets.every((sheet) => sheet.dataset.side === 'true');
        if (!beside || !worksBeside(target, key)) return;
      }

      const { openClipId, takesClipId, voiceClipId } = useTracks.getState();
      const { keyboardOpen: letters } = useTracks.getState();
      const keyboardOpen = letters && openClipId !== null;
      if (openClipId !== null || takesClipId !== null || voiceClipId !== null) {
        // S and A are notes while the letters are a piano, and only the timeline deletes clips.
        if ((key === 'split' || key === 'automation') && keyboardOpen) return;
        if (
          (key === 'split' || key === 'duplicate') &&
          document.querySelector('[data-timeline][data-away="true"]')
        ) {
          // The clip is out of sight: nothing is done to it unseen.
          event.preventDefault();
          return;
        }
        if (key === 'delete' && !target?.closest('[data-timeline]')) return;
      }
      const clipId = target?.closest<HTMLElement>('[data-clip-id]')?.dataset.clipId;
      const arrow = key === 'left' || key === 'right' || key === 'up' || key === 'down';
      // Without a clip under them the arrows scroll the timeline, which the browser does itself.
      if (arrow && !clipId) return;

      event.preventDefault();
      down.add(event.code);
      const state = useTracks.getState();
      if (arrow && clipId) {
        nudgeClip(clipId, key);
        return;
      }
      if (event.repeat && key !== 'undo' && key !== 'redo') return;
      if (state.automation !== null) {
        // The clips are only there to see, whichever is chosen.
        if (key === 'split' || key === 'duplicate') return;
        if (key === 'delete') {
          const lane = target?.closest<HTMLElement>('[data-line-track]');
          state.removePoint();
          // Its focus would go with it: leave the keyboard on the line.
          lane?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
          return;
        }
      }

      switch (key) {
        case 'play':
          state.togglePlay();
          break;
        case 'record':
          state.toggleRecord();
          break;
        case 'automation':
          // Not while the timeline is out of sight behind the notes or the takes.
          if (!document.querySelector('[data-timeline][data-away="true"]')) toggleAutomation();
          break;
        case 'split':
          if (state.selectedClipId) state.splitSelected();
          break;
        case 'delete':
          if (!state.selectedClipId) return;
          state.deleteSelected();
          // Its focus would go with it: leave the keyboard in the timeline.
          if (clipId) document.querySelector<HTMLElement>('[data-timeline]')?.focus();
          break;
        case 'undo':
          if (state.canUndo) state.undo();
          break;
        case 'redo':
          if (state.canRedo) state.redo();
          break;
        case 'duplicate':
          if (state.selectedClipId) state.duplicateSelected();
          break;
        case 'home':
          if (state.recording === 'off') state.setCursor(0);
          break;
      }
    };

    // Some browsers press a focused button when Space comes up, not when it goes down.
    const onKeyUp = (event: KeyboardEvent) => {
      if (down.delete(event.code)) event.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);
}
