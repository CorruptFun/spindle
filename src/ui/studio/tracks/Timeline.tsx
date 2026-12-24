import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { CSSProperties, DragEvent, Ref } from 'react';
import { useStudio } from '@/state/studio';
import { hasTakes, takeCounts } from '@/state/takes';
import { useTracks } from '@/state/tracks';
import { audibleTracks } from '@/studio/tracks/score';
import { findClip } from '@/studio/tracks/edit';
import { clipEnd, isAudioClip, isDrumClip, isNoteClip, songEnd } from '@/studio/tracks/time';
import { MAX_ADDED_TRACKS, type Clip, type Tracks } from '@/studio/tracks/types';
import { LevelMeter } from '@/ui/components/LevelMeter';
import { AutomationLanes, type AutomationLanesHandle } from './AutomationLanes';
import { ClipView } from './ClipView';
import {
  CLIP_HEIGHT,
  LANE_INSET,
  ROW_HEIGHT,
  rowAt,
  snapBeats,
  snapTo,
  timelineBeats,
  ZOOM_STEP,
  type PxWindow,
} from './geometry';
import { Icon } from './icons';
import { loopName } from './loop-mix';
import { Ruler, TimeLines } from './Ruler';
import { ZoomCaps } from './ToolRow';
import { TrackHead } from './TrackHead';
import { useClipDrag } from './use-clip-drag';
import { useMoving, usePlayhead } from './use-playhead';
import type { ScreenSize } from './use-screen-size';
import { useTimelineView } from './use-timeline-view';
import styles from './Timeline.module.css';

/** Three keys side by side on a phone; a strip of the mixer on anything larger. */
const HEAD_WIDTH: Record<ScreenSize, number> = { phone: 149, tablet: 248, wide: 264 };
/** While playing, the timeline turns the page when the playhead gets this far across, and starts it here. */
const TURN_AT = 0.92;
const TURN_TO = 0.08;
/** How much longer the timeline gets at a time when a recording runs off its end, in beats. */
const GROW_BEATS = 64;

export interface TimelineHandle {
  zoom: (direction: -1 | 1) => void;
}

interface TimelineProps {
  ref?: Ref<TimelineHandle>;
  size: ScreenSize;
  /** Out of sight behind the piano roll or the takes. It stays on the page, to come back as it was left. */
  away: boolean;
  onOpenTrack: (trackId: string) => void;
  /** What can be made of the chosen clip of a recording. */
  onOpenClip: () => void;
  onAddTrack: () => void;
}

interface Placed {
  readonly clip: Clip;
  readonly row: number;
}

function placeAll(tracks: Tracks): Placed[] {
  return tracks.flatMap((track, row) => track.clips.map((clip: Clip) => ({ clip, row })));
}

/**
 * The clips to put on the page: those in view, the chosen one wherever it is,
 * and the next one along on either side of each track, so that the Tab key can
 * walk through a song that is mostly out of sight.
 */
function inView(
  placed: readonly Placed[],
  view: PxWindow,
  pxPerBeat: number,
  bpm: number,
  keep: readonly (string | null | undefined)[],
): Placed[] {
  const before = new Map<number, Placed>();
  const after = new Map<number, Placed>();
  const shown = new Set<Placed>();
  for (const one of placed) {
    const { clip, row } = one;
    if (keep.includes(clip.id)) shown.add(one);
    if (clipEnd(clip, bpm) * pxPerBeat < view.from) before.set(row, one);
    else if (clip.start * pxPerBeat <= view.to) shown.add(one);
    else if (!after.has(row)) after.set(row, one);
  }
  for (const one of [...before.values(), ...after.values()]) shown.add(one);
  return placed.filter((one) => shown.has(one));
}

/** The song, laid out: a ruler along the top, the tracks' heads down the side, and the clips between them. */
export function Timeline({ ref, size, away, onOpenTrack, onOpenClip, onAddTrack }: TimelineProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const lanes = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const flag = useRef<HTMLDivElement>(null);
  const headWidth = HEAD_WIDTH[size];

  const tracks = useTracks((state) => state.song.tracks);
  const takes = useTracks((state) => state.song.takes);
  const cycle = useTracks((state) => state.song.cycle);
  const cursor = useTracks((state) => state.cursor);
  const selectedClipId = useTracks((state) => state.selectedClipId);
  const selectClip = useTracks((state) => state.selectClip);
  const selectTrack = useTracks((state) => state.selectTrack);
  const bpm = useStudio((state) => state.project.bpm);
  const moving = useMoving();
  /** The line being drawn over the clips. They rest while there is one. */
  const automation = useTracks((state) => state.automation);
  const lines = useRef<AutomationLanesHandle>(null);

  const cancelDrag = useRef<() => void>(() => undefined);
  const onPinch = useCallback(() => {
    cancelDrag.current();
    lines.current?.cancel();
  }, []);
  const {
    pxPerBeat,
    window: view,
    laneWidth,
    zoomBy,
  } = useTimelineView(scroller, headWidth, onPinch);
  const { drag, onPointerDown, cancel, wasDrag } = useClipDrag({
    scroller,
    lanes,
    headWidth,
    pxPerBeat,
  });
  useEffect(() => {
    cancelDrag.current = cancel;
  }, [cancel]);

  /** How far a recording has run past the end of the timeline. */
  const [grown, setGrown] = useState(0);
  const shownTracks = drag?.tracks ?? tracks;
  // A line can go on after the last clip, and all of it can be reached.
  const lineEnds = automation
    ? tracks.map((track) => track.automation[automation]?.at(-1)?.beat ?? 0)
    : [];
  const beats = timelineBeats(
    Math.max(songEnd(tracks, bpm), grown, ...lineEnds),
    bpm,
    laneWidth / pxPerBeat,
  );

  /* ---- The playhead, and following it ---- */

  /** False once the person has scrolled away from the playhead, until it is in view again. */
  const following = useRef(true);
  /** Where this component itself last scrolled to, to tell its own scrolling from a person's. */
  const ownScroll = useRef(-1);

  const playheadInView = useCallback(
    (beat: number) => {
      const panel = scroller.current;
      if (!panel) return true;
      const x = beat * pxPerBeat - panel.scrollLeft;
      return x >= 0 && x <= panel.clientWidth - headWidth;
    },
    [headWidth, pxPerBeat],
  );

  const turnTo = useCallback(
    (beat: number) => {
      const panel = scroller.current;
      if (!panel) return;
      panel.scrollLeft = Math.max(0, beat * pxPerBeat - (panel.clientWidth - headWidth) * TURN_TO);
      ownScroll.current = panel.scrollLeft;
    },
    [headWidth, pxPerBeat],
  );

  const drawPlayhead = useCallback(
    (beat: number) => {
      const x = Math.max(0, beat * pxPerBeat);
      const transform = `translateX(${x.toFixed(2)}px)`;
      if (line.current) line.current.style.transform = transform;
      if (flag.current) flag.current.style.transform = transform;

      const { playing, recording } = useTracks.getState();
      const panel = scroller.current;
      // Not during the count-in: the playhead is on its way to where the timeline already is.
      if (!panel || !(recording === 'on' || (playing && recording === 'off'))) return;
      if (beat > beats - 4) setGrown(beats + GROW_BEATS);
      if (!following.current || drag) return;
      const across = x - panel.scrollLeft;
      const width = panel.clientWidth - headWidth;
      if (across > width * TURN_AT || across < 0) turnTo(beat);
    },
    [beats, drag, headWidth, pxPerBeat, turnTo],
  );
  usePlayhead(drawPlayhead);

  useEffect(() => {
    following.current = true;
    if (!moving) setGrown(0);
  }, [moving]);

  // The cursor has been put somewhere (back to the start, a key): bring it into view.
  useEffect(() => {
    following.current = true;
    if (!playheadInView(cursor)) turnTo(cursor);
    // Only when the cursor itself moves: zooming or scrolling away from it is allowed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor]);

  const onScroll = () => {
    const panel = scroller.current;
    if (!panel || Math.abs(panel.scrollLeft - ownScroll.current) < 1) return;
    ownScroll.current = -1;
    following.current = playheadInView(useTracks.getState().readPosition());
  };

  /* ---- Zoom ---- */

  useImperativeHandle(
    ref,
    () => ({
      zoom(direction) {
        // Around the playhead when it can be seen, else around the middle.
        const panel = scroller.current;
        const beat = useTracks.getState().readPosition();
        const at = panel && playheadInView(beat) ? beat * pxPerBeat - panel.scrollLeft : undefined;
        zoomBy(direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP, at);
      },
    }),
    [playheadInView, pxPerBeat, zoomBy],
  );

  /* ---- Clips ---- */

  const takeNames = useMemo(() => new Map(takes.map((take) => [take.id, take.name])), [takes]);
  const audible = useMemo(() => audibleTracks(tracks), [tracks]);
  const takesOf = useMemo(() => takeCounts(tracks, { bpm, takes }), [bpm, takes, tracks]);

  const placed = useMemo(() => {
    if (!drag) return placeAll(tracks);
    // While a clip is held the page keeps its order, so that the one being held stays put in it.
    const now = new Map(placeAll(drag.tracks).map((one) => [one.clip.id, one]));
    const kept = placeAll(tracks).flatMap(({ clip }) => {
      const one = now.get(clip.id);
      now.delete(clip.id);
      return one ? [one] : [];
    });
    return [...kept, ...now.values()];
  }, [drag, tracks]);
  const shown = inView(placed, view, pxPerBeat, bpm, [selectedClipId, drag?.clipId]);

  const chooseClip = useCallback(
    (clipId: string) => {
      if (!wasDrag()) selectClip(clipId);
    },
    [selectClip, wasDrag],
  );

  /** A tap on an empty part of a track chooses the track and lets go of the clip. */
  const onLanesClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (wasDrag() || !(event.target instanceof Element)) return;
    if (event.target.closest('[data-clip-id]')) return;
    const top = event.currentTarget.getBoundingClientRect().top;
    const row = Math.floor((event.clientY - top) / ROW_HEIGHT);
    selectClip(null);
    const track = tracks[row];
    if (track) selectTrack(track.id);
  };

  const openSheet = useRef(onOpenClip);
  useEffect(() => {
    openSheet.current = onOpenClip;
  });
  const openClip = useCallback(
    (clipId: string) => {
      if (wasDrag()) return;
      const state = useTracks.getState();
      const { tracks: now } = state.song;
      const clip = findClip(now, clipId)?.clip;
      if (!clip || isDrumClip(clip)) return;
      if (isNoteClip(clip)) state.openNotes(clipId);
      else if (hasTakes(now, clipId, useStudio.getState().project.bpm)) state.openTakes(clipId);
      else if (state.recording === 'off') {
        state.selectClip(clipId);
        openSheet.current();
      }
    },
    [wasDrag],
  );
  /** A double click on an empty stretch of an instrument track makes a clip there. */
  const onLanesDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element) || event.target.closest('[data-clip-id]')) return;
    const box = event.currentTarget.getBoundingClientRect();
    const track = tracks[Math.floor((event.clientY - box.top) / ROW_HEIGHT)];
    if (track?.kind !== 'notes') return;
    useTracks.getState().newNoteClip(track.id, (event.clientX - box.left) / pxPerBeat);
  };

  /* ---- Files dropped on it ---- */

  /** The row a file would land on, or 'new' for a track of its own. */
  const [dropAt, setDropAt] = useState<number | 'new' | null>(null);

  const dropPlace = (event: DragEvent) => {
    const box = lanes.current?.getBoundingClientRect();
    if (!box) return { row: 'new' as const, beat: 0 };
    const y = event.clientY - box.top;
    const row = rowAt(y, tracks.length);
    const onAudio = y < tracks.length * ROW_HEIGHT && tracks[row]?.kind === 'audio';
    const grid = snapBeats(useTracks.getState().snap, false, event.altKey);
    const beat = Math.max(0, snapTo((event.clientX - box.left) / pxPerBeat, grid));
    return { row: onAudio ? row : ('new' as const), beat };
  };
  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDropAt(dropPlace(event).row);
  };
  const onDrop = (event: DragEvent) => {
    setDropAt(null);
    const files = [...event.dataTransfer.files];
    if (files.length === 0) return;
    event.preventDefault();
    const { row, beat } = dropPlace(event);
    const { importFiles, openProject } = useTracks.getState();
    // A song file opens as a song of its own.
    const songFile = files.find((file) => file.name.toLowerCase().endsWith('.spindle'));
    if (songFile) {
      void openProject(songFile);
      return;
    }
    const track = row === 'new' ? undefined : tracks[row];
    if (track) void importFiles(files, track.id, beat);
    else void importFiles(files);
  };

  const still = useTracks((state) => state.recording !== 'off');
  const full = still || tracks.length > MAX_ADDED_TRACKS;
  const width = beats * pxPerBeat;

  return (
    <div
      ref={scroller}
      className={styles.timeline}
      style={{ '--head-width': `${headWidth}px` } as CSSProperties}
      data-size={size}
      // Reachable by keyboard, so that the arrow keys can scroll it.
      tabIndex={0}
      role="region"
      data-timeline=""
      data-away={away}
      inert={away}
      aria-label="Timeline"
      onScroll={onScroll}
      onDragOver={onDragOver}
      onDragLeave={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setDropAt(null);
      }}
      onDrop={onDrop}
    >
      <div className={styles.content} style={{ width: headWidth + width }}>
        <div className={styles.rulerRow}>
          <div className={styles.corner}>
            {size === 'phone' ? (
              <ZoomCaps onZoom={(direction) => zoomBy(direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP)} />
            ) : (
              <SongMeter />
            )}
          </div>
          <Ruler pxPerBeat={pxPerBeat} beats={beats} window={view} />
          <div ref={flag} className={styles.flag} aria-hidden="true" />
        </div>

        <div className={styles.body}>
          <div className={styles.heads}>
            {tracks.map((track, row) => (
              <TrackHead
                key={track.id}
                track={track}
                row={row}
                small={size === 'phone'}
                onOpen={onOpenTrack}
              />
            ))}
            <button
              type="button"
              className={styles.addTrack}
              aria-disabled={full}
              aria-haspopup="dialog"
              onClick={() => {
                if (!full) onAddTrack();
              }}
            >
              <span className={styles.addMark}>
                <Icon name="add" />
              </span>
              Track
            </button>
          </div>

          <div
            ref={lanes}
            className={styles.lanes}
            style={{ width }}
            onPointerDown={automation ? undefined : onPointerDown}
            onClick={automation ? undefined : onLanesClick}
            onDoubleClick={automation ? undefined : onLanesDoubleClick}
          >
            <TimeLines
              pxPerBeat={pxPerBeat}
              window={{ from: view.from, to: Math.min(view.to, width) }}
            />
            {tracks.map((track, row) => (
              <div
                key={track.id}
                className={styles.lane}
                data-drop={dropAt === row}
                style={{ top: row * ROW_HEIGHT, height: ROW_HEIGHT }}
              />
            ))}
            {dropAt === 'new' && (
              <div
                className={styles.lane}
                data-drop="true"
                style={{ top: tracks.length * ROW_HEIGHT, height: ROW_HEIGHT }}
              />
            )}
            {cycle.on && cycle.end > cycle.start && (
              <div
                className={styles.cycleShade}
                style={{
                  left: cycle.start * pxPerBeat,
                  width: (cycle.end - cycle.start) * pxPerBeat,
                }}
              />
            )}
            {/* While a line is drawn they are only there to see. */}
            <div data-quiet={automation !== null} inert={automation !== null}>
              {shown.map(({ clip, row }) => (
                <ClipView
                  key={clip.id}
                  clip={clip}
                  name={
                    isAudioClip(clip)
                      ? (takeNames.get(clip.takeId) ?? 'Recording')
                      : isDrumClip(clip)
                        ? loopName(clip.slot)
                        : (shownTracks[row]?.name ?? '')
                  }
                  trackName={shownTracks[row]?.name ?? ''}
                  row={row}
                  pxPerBeat={pxPerBeat}
                  bpm={bpm}
                  from={view.from}
                  to={view.to}
                  selected={clip.id === selectedClipId && !automation}
                  dragging={clip.id === drag?.clipId}
                  audible={audible.has(shownTracks[row]?.id ?? '')}
                  lost={isAudioClip(clip) && !takeNames.has(clip.takeId)}
                  takes={takesOf.get(clip.id) ?? 0}
                  onChoose={chooseClip}
                  onOpen={openClip}
                />
              ))}
            </div>
            {automation && (
              <AutomationLanes
                ref={lines}
                param={automation}
                scroller={scroller}
                lanes={lanes}
                headWidth={headWidth}
                pxPerBeat={pxPerBeat}
                beats={beats}
                view={view}
              />
            )}
            <RecordingClip pxPerBeat={pxPerBeat} />
            <div ref={line} className={styles.playhead} aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>
  );
}

/** What the whole song sounds like together, after the limiter's input. */
function SongMeter() {
  const read = useTracks((state) => state.readMasterLevel);
  return <LevelMeter read={read} label="Song level" orientation="horizontal" />;
}

/** The take being recorded, growing from where it began to the playhead. */
function RecordingClip({ pxPerBeat }: { pxPerBeat: number }) {
  const clipRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const start = useTracks((state) => state.recordingStart);
  const round = useTracks((state) => state.recordingRound);
  const sung = useTracks((state) =>
    state.song.tracks.some(({ id, kind }) => id === state.recordingTrackId && kind === 'audio'),
  );
  const row = useTracks((state) =>
    state.recording === 'on' || state.recording === 'finishing'
      ? state.song.tracks.findIndex((track) => track.id === state.recordingTrackId)
      : -1,
  );

  const write = useCallback(
    (beat: number) => {
      // Once it has stopped the playhead goes elsewhere; the clip keeps its length until it is a real one.
      const { recording, readRound } = useTracks.getState();
      if (!clipRef.current || recording !== 'on') return;
      // Once it has been round, all of the stretch is filled.
      const turn = round ? readRound() : 1;
      const to = round && turn > 1 ? round.end : beat;
      clipRef.current.style.width = `${Math.max(0, (to - start) * pxPerBeat).toFixed(1)}px`;
      const name = round && sung ? `Take ${round.before + turn}` : 'Recording';
      if (nameRef.current && nameRef.current.textContent !== name) {
        nameRef.current.textContent = name;
      }
    },
    [pxPerBeat, round, start, sung],
  );
  usePlayhead(write);

  if (row < 0) return null;
  return (
    <div
      ref={clipRef}
      className={styles.recording}
      style={{ left: start * pxPerBeat, top: row * ROW_HEIGHT + LANE_INSET, height: CLIP_HEIGHT }}
    >
      <span ref={nameRef} className={styles.recordingName} />
    </div>
  );
}
