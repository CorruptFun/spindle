import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import type { ClipEdit } from '@/state/tracks-types';
import { findClip } from '@/studio/tracks/edit';
import type { Clip, Tracks } from '@/studio/tracks/types';
import { editForDrag, rowAt, type ClipPart } from './geometry';

/** A press becomes a drag once it has moved this far; less is a tap with an unsteady hand. */
const SLOP_PX = 4;
/** Holding a clip this close to the side of the timeline scrolls it, faster the further out. */
const EDGE_PX = 28;
const EDGE_SPEED = 0.35;
const EDGE_MAX_PX = 18;

export interface ClipDrag {
  readonly clipId: string;
  /** The tracks as they would be if the clip were let go now. */
  readonly tracks: Tracks;
}

interface Gesture {
  readonly pointerId: number;
  readonly clip: Clip;
  readonly part: ClipPart;
  /** The beat that was taken hold of. */
  readonly grabbed: number;
  readonly startX: number;
  readonly startY: number;
  trackId: string;
  x: number;
  y: number;
  free: boolean;
  dragging: boolean;
  /** The edit last drawn, committed on release. */
  edit: ClipEdit | null;
  frame: number;
}

interface ClipDragOptions {
  /** The panel that scrolls. */
  scroller: RefObject<HTMLDivElement | null>;
  /** The layer the clips lie in; its left edge is bar 1. */
  lanes: RefObject<HTMLDivElement | null>;
  headWidth: number;
  pxPerBeat: number;
}

/**
 * Dragging clips, their edges and their fades. While the pointer is down the
 * result is only drawn (`drag.tracks`); letting go makes it so, Escape or the
 * browser taking the pointer away forgets it. On a touch screen only the chosen
 * clip can be dragged, so that a finger anywhere else scrolls.
 */
export function useClipDrag({ scroller, lanes, headWidth, pxPerBeat }: ClipDragOptions) {
  const [drag, setDrag] = useState<ClipDrag | null>(null);
  const gesture = useRef<Gesture | null>(null);
  /** The last press turned into a drag, so the click that ends it is not a tap. */
  const dragged = useRef(false);
  const scale = useRef({ headWidth, pxPerBeat });

  useLayoutEffect(() => {
    scale.current = { headWidth, pxPerBeat };
  });

  const update = useCallback(() => {
    const now = gesture.current;
    const box = lanes.current?.getBoundingClientRect();
    if (!now?.dragging || !box) return;
    const { previewEdit, song, snap } = useTracks.getState();
    const delta = (now.x - box.left) / scale.current.pxPerBeat - now.grabbed;
    if (now.part === 'body') {
      const under = song.tracks[rowAt(now.y - box.top, song.tracks.length)];
      const own = findClip(song.tracks, now.clip.id)?.track;
      if (under && own && under.kind === own.kind) now.trackId = under.id;
    }
    const { bpm } = useStudio.getState().project;
    const edit = editForDrag(now.clip, now.part, delta, now.trackId, {
      bpm,
      snap,
      free: now.free,
    });
    if (now.edit && JSON.stringify(edit) === JSON.stringify(now.edit)) return;
    now.edit = edit;
    setDrag({ clipId: now.clip.id, tracks: previewEdit(now.clip.id, edit) });
  }, [lanes]);

  const finish = useCallback((keep: boolean) => {
    const now = gesture.current;
    if (!now) return;
    gesture.current = null;
    cancelAnimationFrame(now.frame);
    if (now.dragging) {
      if (keep && now.edit) useTracks.getState().editClip(now.clip.id, now.edit);
      setDrag(null);
    }
  }, []);

  const cancel = useCallback(() => finish(false), [finish]);

  useEffect(() => {
    /** While a clip is held: follow the pointer once a frame, and scroll when it is held at a side. */
    const tick = () => {
      const now = gesture.current;
      const panel = scroller.current;
      if (!now || !panel) return;
      const box = panel.getBoundingClientRect();
      const speed = (past: number) =>
        past > 0 ? Math.min(EDGE_MAX_PX, Math.ceil(past * EDGE_SPEED)) : 0;
      if (now.part === 'body' || now.part === 'start' || now.part === 'end') {
        // Only on the side it is being taken to: a clip can be picked up right beside the edge.
        if (now.x > now.startX) panel.scrollLeft += speed(now.x - (box.right - EDGE_PX));
        else {
          panel.scrollLeft -= speed(box.left + scale.current.headWidth + EDGE_PX - now.x);
        }
      }
      if (now.part === 'body') {
        if (now.y > now.startY) panel.scrollTop += speed(now.y - (box.bottom - EDGE_PX));
        else panel.scrollTop -= speed(box.top + 2 * EDGE_PX - now.y);
      }
      update();
      now.frame = requestAnimationFrame(tick);
    };

    const onMove = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      now.x = event.clientX;
      now.y = event.clientY;
      now.free = event.altKey;
      if (now.dragging) return;
      if (Math.hypot(now.x - now.startX, now.y - now.startY) < SLOP_PX) return;
      now.dragging = true;
      dragged.current = true;
      now.frame = requestAnimationFrame(tick);
    };
    const onUp = (event: PointerEvent) => {
      const now = gesture.current;
      if (!now || event.pointerId !== now.pointerId) return;
      now.x = event.clientX;
      now.y = event.clientY;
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
      // Nothing else may change the song under a clip that is being held.
      event.preventDefault();
      event.stopPropagation();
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

  /** A press anywhere in the lanes. */
  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      dragged.current = false;
      if (gesture.current || !event.isPrimary || event.button !== 0) return;
      if (!(event.target instanceof Element) || !lanes.current) return;
      const clipId = event.target.closest<HTMLElement>('[data-clip-id]')?.dataset.clipId;
      if (!clipId) return;
      const { recording, selectedClipId, selectClip, song } = useTracks.getState();
      const found = findClip(song.tracks, clipId);
      if (!found) return;
      if (clipId !== selectedClipId) {
        // A finger may be about to scroll: only its tap chooses the clip.
        if (event.pointerType === 'touch') return;
        selectClip(clipId);
      }
      if (recording !== 'off') return;
      const part = event.target.closest<HTMLElement>('[data-part]')?.dataset.part;
      const box = lanes.current.getBoundingClientRect();
      gesture.current = {
        pointerId: event.pointerId,
        clip: found.clip,
        part: (part as ClipPart | undefined) ?? 'body',
        grabbed: (event.clientX - box.left) / scale.current.pxPerBeat,
        startX: event.clientX,
        startY: event.clientY,
        trackId: found.track.id,
        x: event.clientX,
        y: event.clientY,
        free: event.altKey,
        dragging: false,
        edit: null,
        frame: 0,
      };
    },
    [lanes],
  );

  /** Whether the press that has just ended was a drag. */
  const wasDrag = useCallback(() => dragged.current, []);

  return { drag, onPointerDown, cancel, wasDrag };
}
