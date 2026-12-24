import { memo, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { STEPS_PER_BAR } from '@/engine/sequencer/types';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import type { ClipEdit } from '@/state/tracks-types';
import { heardNotes } from '@/studio/tracks/notes';
import {
  clipBeats,
  clipEnd,
  isAudioClip,
  isDrumClip,
  isNoteClip,
  secPerBeat,
} from '@/studio/tracks/time';
import type { AudioClip, Clip, DrumClip, NoteClip } from '@/studio/tracks/types';
import { drawHits, drawNotes, drawWave, type DrawArea } from './clip-draw';
import {
  CLIP_HEIGHT,
  LANE_INSET,
  nudgeBeats,
  ROW_HEIGHT,
  spokenLength,
  spokenPosition,
  type ClipPart,
  type PxWindow,
} from './geometry';
import { loopMix } from './loop-mix';
import { trackStyle } from './track-colors';
import styles from './ClipView.module.css';

/** The strip along the top that carries the name. */
const TITLE_HEIGHT = 20;
const PICTURE_HEIGHT = CLIP_HEIGHT - TITLE_HEIGHT - 2;
/** A handle is a full touch target around its edge, half of it inside the clip where there is room. */
const HANDLE_REACH = 24;
/** On a clip that is not chosen only a mouse can take an edge, and it needs less. */
const EDGE_REACH = 8;
/** The mark that says how many takes there are, and the narrowest clip that has room for it: a bar as it first looks. */
const TAKES_WIDTH = 64;
const LEAST_TAKES_WIDTH = 88;
/** An arrow key on a fade. */
const FADE_KEY_SEC = 0.1;

interface ClipViewProps {
  clip: Clip;
  /** The loop's or the recording's name. */
  name: string;
  trackName: string;
  row: number;
  pxPerBeat: number;
  bpm: number;
  /** The stretch of the lanes worth drawing. */
  from: number;
  to: number;
  selected: boolean;
  dragging: boolean;
  /** Its track can be heard: not muted, and no other track is soloed. */
  audible: boolean;
  /** The recording it plays is not in the song any more. */
  lost: boolean;
  /** How many takes there are of the part, on the one clip of it that says so. 0 on any other. */
  takes: number;
  onChoose: (clipId: string) => void;
  /** A double click on it, or Enter once it is chosen. */
  onOpen: (clipId: string) => void;
}

/** One clip: a button with the picture of what it plays, and a handle on each edge and fade. */
export const ClipView = memo(function ClipView({
  clip,
  name,
  trackName,
  row,
  pxPerBeat,
  bpm,
  from,
  to,
  selected,
  dragging,
  audible,
  lost,
  takes,
  onChoose,
  onOpen,
}: ClipViewProps) {
  const left = clip.start * pxPerBeat;
  const beats = clipBeats(clip, bpm);
  const width = Math.max(2, beats * pxPerBeat);
  // What of the clip is worth drawing, in pixels from its left edge.
  const view: PxWindow = {
    from: Math.max(0, Math.floor(from - left)),
    to: Math.min(width, Math.ceil(to - left)),
  };

  return (
    <div
      className={styles.clip}
      data-clip-id={clip.id}
      data-selected={selected}
      data-dragging={dragging}
      data-audible={audible}
      style={{
        ...trackStyle(row),
        left,
        width,
        top: row * ROW_HEIGHT + LANE_INSET,
        height: CLIP_HEIGHT,
      }}
    >
      <button
        type="button"
        className={styles.face}
        aria-pressed={selected}
        aria-label={`${name}, on ${trackName}, ${spokenPosition(clip.start)}, ${spokenLength(beats)}`}
        onClick={(event) => {
          // A click without a pointer is the Enter key.
          if (event.detail === 0 && selected) onOpen(clip.id);
          else onChoose(clip.id);
        }}
        onDoubleClick={() => onOpen(clip.id)}
      >
        <span className={styles.title} style={{ height: TITLE_HEIGHT }}>
          {/* The name stays in sight while the start of a long clip is scrolled away. */}
          <span className={styles.name}>{name}</span>
        </span>
        {view.to > view.from &&
          (isAudioClip(clip) ? (
            <WavePicture
              clip={clip}
              view={view}
              pxPerSec={pxPerBeat / secPerBeat(bpm)}
              lost={lost}
            />
          ) : isNoteClip(clip) ? (
            <NotesPicture clip={clip} view={view} pxPerBeat={pxPerBeat} />
          ) : (
            <HitsPicture clip={clip} view={view} pxPerBeat={pxPerBeat} />
          ))}
      </button>
      <Handles clip={clip} bpm={bpm} pxPerBeat={pxPerBeat} width={width} selected={selected} />
      {takes > 1 && width >= LEAST_TAKES_WIDTH && (
        <div
          className={styles.takesPlace}
          // Clear of the two handles where there is room for all three.
          style={{ insetInline: Math.min(HANDLE_REACH, (width - TAKES_WIDTH) / 2) }}
        >
          <button
            type="button"
            className={styles.takes}
            aria-label={`${takes} takes of ${name}. Choose between them`}
            onClick={() => onOpen(clip.id)}
          >
            <span className={styles.takesMark}>{takes} takes</span>
          </button>
        </div>
      )}
    </div>
  );
});

/** Draws on a canvas that covers the part of the clip in view. */
function usePicture(view: PxWindow, draw: (ctx: CanvasRenderingContext2D, area: DrawArea) => void) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const width = view.to - view.from;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.ceil(width * ratio);
    canvas.height = Math.ceil(PICTURE_HEIGHT * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(ctx, {
      from: view.from,
      width,
      height: PICTURE_HEIGHT,
      ratio,
      color: getComputedStyle(canvas).color,
    });
  });

  return (
    <canvas
      ref={canvasRef}
      className={styles.picture}
      style={{ left: view.from, width, top: TITLE_HEIGHT, height: PICTURE_HEIGHT }}
      aria-hidden="true"
    />
  );
}

function HitsPicture({
  clip,
  view,
  pxPerBeat,
}: {
  clip: DrumClip;
  view: PxWindow;
  pxPerBeat: number;
}) {
  const loop = useStudio((state) => state.project.slots[clip.slot]);
  return usePicture(view, (ctx, area) => {
    if (loop) drawHits(ctx, area, loopMix(loop), clip.offset, pxPerBeat);
  });
}

function NotesPicture({
  clip,
  view,
  pxPerBeat,
}: {
  clip: NoteClip;
  view: PxWindow;
  pxPerBeat: number;
}) {
  return usePicture(view, (ctx, area) => {
    drawNotes(ctx, area, heardNotes(clip), clip.offset, pxPerBeat);
  });
}

function WavePicture({
  clip,
  view,
  pxPerSec,
  lost,
}: {
  clip: AudioClip;
  view: PxWindow;
  pxPerSec: number;
  lost: boolean;
}) {
  const peaks = useTracks((state) => state.peaks.get(clip.takeId));
  const silent = lost || peaks?.peaks.length === 0;
  const picture = usePicture(view, (ctx, area) => {
    if (peaks && !silent) drawWave(ctx, area, peaks, clip, pxPerSec);
  });
  if (silent) return <span className={styles.state}>No sound found</span>;
  if (!peaks) return <span className={styles.state}>Loading</span>;
  return (
    <>
      {picture}
      <Fades clip={clip} pxPerSec={pxPerSec} />
    </>
  );
}

/** The two slopes, drawn over the waveform they shape. */
function Fades({ clip, pxPerSec }: { clip: AudioClip; pxPerSec: number }) {
  const slope = (side: 'in' | 'out', sec: number) =>
    sec > 0 && (
      <svg
        className={styles.fade}
        data-side={side}
        style={{ width: sec * pxPerSec, top: TITLE_HEIGHT, height: PICTURE_HEIGHT }}
        viewBox="0 0 1 1"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path className={styles.shade} d={side === 'in' ? 'M0 0H1L0 1z' : 'M1 0H0L1 1z'} />
        <path className={styles.slope} d={side === 'in' ? 'M0 1 1 0' : 'M0 0 1 1'} />
      </svg>
    );
  return (
    <>
      {slope('in', clip.fadeInSec)}
      {slope('out', clip.fadeOutSec)}
    </>
  );
}

interface HandlesProps {
  clip: Clip;
  bpm: number;
  pxPerBeat: number;
  width: number;
  selected: boolean;
}

/**
 * What an edge or a corner is taken by. On the chosen clip each is a full touch
 * target and a slider for the keyboard; on any other, a mouse can take the very
 * edge and a finger goes past them to scroll.
 */
function Handles({ clip, bpm, pxPerBeat, width, selected }: HandlesProps) {
  const editClip = useTracks((state) => state.editClip);
  const inside = Math.min(selected ? HANDLE_REACH : EDGE_REACH, width / 4);
  const outside = selected ? HANDLE_REACH : 0;
  const size = inside + outside;
  const audio = isAudioClip(clip);
  const pxPerSec = pxPerBeat / secPerBeat(bpm);

  const handle = (
    part: Exclude<ClipPart, 'body'>,
    left: number,
    label: string,
    value: { now: number; min: number; max: number; text: string },
    move: (direction: -1 | 1) => ClipEdit,
  ) => (
    <span
      className={styles.handle}
      data-part={part}
      data-split={audio}
      style={{ left, width: size }}
      {...(selected
        ? {
            role: 'slider',
            tabIndex: 0,
            'aria-label': label,
            'aria-valuemin': value.min,
            'aria-valuemax': value.max,
            'aria-valuenow': value.now,
            'aria-valuetext': value.text,
            onKeyDown: (event: KeyboardEvent<HTMLSpanElement>) => {
              if (event.altKey || event.ctrlKey || event.metaKey) return;
              const forward = event.key === 'ArrowRight' || event.key === 'ArrowUp';
              const back = event.key === 'ArrowLeft' || event.key === 'ArrowDown';
              if (!forward && !back) return;
              event.preventDefault();
              editClip(clip.id, move(forward ? 1 : -1));
            },
          }
        : { 'aria-hidden': true })}
    >
      <span className={styles.grip} />
    </span>
  );

  const nudge = () => nudgeBeats(useTracks.getState().snap, isDrumClip(clip), bpm);
  const end = clipEnd(clip, bpm);

  return (
    <>
      {handle(
        'start',
        -outside,
        'Start of the clip',
        { now: clip.start, min: 0, max: end, text: spokenPosition(clip.start) },
        (by) => ({ type: 'trim-start', start: clip.start + by * nudge() }),
      )}
      {handle(
        'end',
        width - inside,
        'End of the clip',
        { now: end, min: clip.start, max: end + STEPS_PER_BAR, text: spokenPosition(end) },
        (by) => ({ type: 'trim-end', end: end + by * nudge() }),
      )}
      {audio &&
        handle(
          'fade-in',
          clip.fadeInSec * pxPerSec - outside,
          'Fade in',
          {
            now: clip.fadeInSec,
            min: 0,
            max: clip.lengthSec,
            text: `${clip.fadeInSec.toFixed(1)} seconds`,
          },
          (by) => ({ type: 'fade', fadeInSec: Math.max(0, clip.fadeInSec + by * FADE_KEY_SEC) }),
        )}
      {audio &&
        handle(
          'fade-out',
          width - clip.fadeOutSec * pxPerSec - inside,
          'Fade out',
          {
            now: clip.fadeOutSec,
            min: 0,
            max: clip.lengthSec,
            text: `${clip.fadeOutSec.toFixed(1)} seconds`,
          },
          (by) => ({ type: 'fade', fadeOutSec: Math.max(0, clip.fadeOutSec + by * FADE_KEY_SEC) }),
        )}
    </>
  );
}
