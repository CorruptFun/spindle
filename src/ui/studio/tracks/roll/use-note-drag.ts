import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { useTracks } from '@/state/tracks';
import { findClip } from '@/studio/tracks/edit';
import type { NoteChange } from '@/studio/tracks/notes';
import { isNoteClip } from '@/studio/tracks/time';
import type { Note, NoteClip } from '@/studio/tracks/types';
import { changeForDrag, pitchAt, type NotePart } from './roll-geometry';

const SLOP_PX = 4;
const EDGE_PX = 24;
const EDGE_SPEED = 0.35;
const EDGE_MAX_PX = 14;

interface Gesture {
  readonly pointerId: number;
  readonly note: Note;
  readonly clip: NoteClip;
  readonly part: NotePart;
  readonly grabbedBeat: number;
  readonly grabbedPitch: number;
  readonly startX: number;
  readonly startY: number;
  x: number;
  y: number;
  free: boolean;
  dragging: boolean;
  change: NoteChange | null;
  frame: number;
}

interface NoteDragOptions {
  scroller: RefObject<HTMLDivElement | null>;
  /** The layer the notes lie in; its left edge is the clip's start. */
  sheet: RefObject<HTMLDivElement | null>;
  keysWidth: number;
  pxPerBeat: number;
  grid: number;
  /** Let a note be heard: it was taken hold of, or has moved to another pitch. */
  hear: (midi: number, velocity: number) => void;
}

/**
 * Dragging notes and their right edges, in the manner of `use-clip-drag`: only
 * drawn until it is let go, forgotten on Escape, and with a finger only for a
 * note that is already chosen, so that a finger anywhere else scrolls.
 */
export function useNoteDrag(options: NoteDragOptions) {
  const { scroller, sheet } = options;
  /** The open clip as it would be if the notes were let go now. */
  const [drawn, setDrawn] = useState<NoteClip | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const dragged = useRef(false);
  const latest = useRef(options);

  useLayoutEffect(() => {
    latest.current = options;
  });

  const update = useCallback(() => {
    const now = gesture.current;
    const box = sheet.current?.getBoundingClientRect();
    if (!now?.dragging || !box) return;
    const { pxPerBeat, grid, hear } = latest.current;
    const delta = {
      beats: (now.x - box.left) / pxPerBeat - now.grabbedBeat,
      semitones: now.part === 'body' ? pitchAt(now.y - box.top) - now.grabbedPitch : 0,
    };
    const change = changeForDrag(now.note, now.part, now.clip, delta, now.free ? 0 : grid);
    if (now.change && JSON.stringify(change) === JSON.stringify(now.change)) return;
    now.change = change;
    const { previewNotes } = useTracks.getState();
    const clip = findClip(previewNotes(change), now.clip.id)?.clip;
    if (!clip || !isNoteClip(clip)) return;
    setDrawn((before) => {
      const midi = (of: NoteClip) => of.notes.find((note) => note.id === now.note.id)?.midi;
      const to = midi(clip);
      if (to !== undefined && to !== midi(before ?? now.clip)) hear(to, now.note.velocity);
      return clip;
    });
  }, [sheet]);

  const finish = useCallback((keep: boolean) => {
    const now = gesture.current;
    if (!now) return;
    gesture.current = null;
    cancelAnimationFrame(now.frame);
    if (!now.dragging) return;
    if (keep && now.change) useTracks.getState().changeNotes(now.change);
    setDrawn(null);
  }, []);

  useEffect(() => {
    const tick = () => {
      const now = gesture.current;
      const panel = scroller.current;
      if (!now || !panel) return;
      const box = panel.getBoundingClientRect();
      const speed = (past: number) =>
        past > 0 ? Math.min(EDGE_MAX_PX, Math.ceil(past * EDGE_SPEED)) : 0;
      if (now.x > now.startX) panel.scrollLeft += speed(now.x - (box.right - EDGE_PX));
      else panel.scrollLeft -= speed(box.left + latest.current.keysWidth + EDGE_PX - now.x);
      if (now.part === 'body') {
        if (now.y > now.startY) panel.scrollTop += speed(now.y - (box.bottom - EDGE_PX));
        else panel.scrollTop -= speed(box.top + 2 * EDGE_PX - now.y);
      }
      update();
      now.frame = requestAnimationFrame(tick);
    };
    const follow = (now: Gesture, event: PointerEvent) => {
      now.x = event.clientX;
      now.y = event.clientY;
      now.free = event.altKey;
    };
    const onMove = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      follow(now, event);
      if (now.dragging || Math.hypot(now.x - now.startX, now.y - now.startY) < SLOP_PX) return;
      now.dragging = true;
      dragged.current = true;
      now.frame = requestAnimationFrame(tick);
    };
    const onUp = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      follow(now, event);
      update();
      finish(true);
    };
    const onCancel = (event: PointerEvent) => {
      if (event.pointerId === gesture.current?.pointerId) finish(false);
    };
    const onKey = (event: KeyboardEvent) => {
      const now = gesture.current;
      if (!now) return;
      now.free = event.altKey;
      if (event.type !== 'keydown' || !now.dragging) return;
      // Nothing else may change the song under a note that is being held.
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === 'Escape') finish(false);
    };
    const onBlur = () => finish(false);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', onBlur);
      finish(false);
    };
  }, [finish, scroller, update]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      dragged.current = false;
      if (gesture.current || !event.isPrimary || event.button !== 0 || event.shiftKey) return;
      if (!(event.target instanceof Element) || !sheet.current) return;
      const id = event.target.closest<HTMLElement>('[data-note-id]')?.dataset.noteId;
      const { song, openClipId, noteIds, selectNotes, recording } = useTracks.getState();
      const clip = findClip(song.tracks, openClipId)?.clip;
      if (!id || !clip || !isNoteClip(clip)) return;
      const note = clip.notes.find((each) => each.id === id);
      if (!note) return;
      if (!noteIds.has(id)) {
        // A finger may be about to scroll: only its tap chooses the note.
        if (event.pointerType === 'touch') return;
        selectNotes([id]);
        latest.current.hear(note.midi, note.velocity);
      }
      if (recording !== 'off') return;
      const box = sheet.current.getBoundingClientRect();
      gesture.current = {
        pointerId: event.pointerId,
        note,
        clip,
        part: event.target.closest('[data-part="end"]') ? 'end' : 'body',
        grabbedBeat: (event.clientX - box.left) / latest.current.pxPerBeat,
        grabbedPitch: pitchAt(event.clientY - box.top),
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        free: event.altKey,
        dragging: false,
        change: null,
        frame: 0,
      };
    },
    [sheet],
  );

  const cancel = useCallback(() => finish(false), [finish]);
  const wasDrag = useCallback(() => dragged.current, []);
  return { drawn, onPointerDown, cancel, wasDrag };
}
