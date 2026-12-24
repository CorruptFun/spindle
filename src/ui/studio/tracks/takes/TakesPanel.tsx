import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react';
import { useStudio } from '@/state/studio';
import { takePart, type BeatRange, type TakeLane, type TakePart } from '@/state/takes';
import { useTracks } from '@/state/tracks';
import { findClip } from '@/studio/tracks/edit';
import { secPerBeat } from '@/studio/tracks/time';
import type { Track } from '@/studio/tracks/types';
import { drawWave } from '../clip-draw';
import { Cap, WordButton } from '../controls';
import { clampZoom, nudgeBeats, snapBeats, ZOOM_STEP, type PxWindow } from '../geometry';
import { Ruler, TimeLines } from '../Ruler';
import { SnapPicker, ZoomCaps } from '../ToolRow';
import { trackStyle } from '../track-colors';
import { usePlayhead } from '../use-playhead';
import { useTall, type ScreenSize } from '../use-screen-size';
import { useTimelineView } from '../use-timeline-view';
import { firstRange, movedRange, pieceAt, resizedRange, spokenRange } from './lane-geometry';
import { useLaneDrag } from './use-lane-drag';
import styles from './TakesPanel.module.css';

const LANE_HEIGHT = 56;
const NAMES_WIDTH: Record<ScreenSize, number> = { phone: 124, tablet: 144, wide: 144 };
const EVERYWHERE: BeatRange = { from: -Infinity, to: Infinity };
/** Where the page turns to when the playhead leaves it, in pixels from its left. */
const TURN_TO_PX = 16;

/** The takes of the open clip, one above the other, to choose the best stretches of each. */
export function TakesPanel({ size }: { size: ScreenSize }) {
  const takesClipId = useTracks((state) => state.takesClipId);
  const tracks = useTracks((state) => state.song.tracks);
  const takes = useTracks((state) => state.song.takes);
  const bpm = useStudio((state) => state.project.bpm);
  const part = useMemo(
    () => takePart(tracks, takesClipId, { bpm, takes }),
    [bpm, takes, takesClipId, tracks],
  );
  const track = findClip(tracks, takesClipId)?.track;
  if (!part || !track) return null;
  return (
    <Lanes
      // Another part is looked at afresh; the same one stays as it is while it is cut up.
      key={`${track.id} ${part.from.toFixed(2)} ${part.to.toFixed(2)}`}
      part={part}
      track={track}
      row={tracks.indexOf(track)}
      size={size}
    />
  );
}

interface LanesProps {
  part: TakePart;
  track: Track;
  row: number;
  size: ScreenSize;
}

function Lanes({ part, track, row, size }: LanesProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const tall = useTall();
  const namesWidth = NAMES_WIDTH[size];
  const beats = part.to - part.from;

  const bpm = useStudio((state) => state.project.bpm);
  const playing = useTracks((state) => state.playing);
  const still = useTracks((state) => state.recording !== 'off');
  const snap = useTracks((state) => state.snap);
  const { chooseLayer, removeLayer, keepChosen, closeTakes } = useTracks.getState();

  /** The lane the Tab key comes to, and the stretch the arrow keys have marked. */
  const [lane, setLane] = useState(0);
  const step = nudgeBeats(snap, false, bpm);
  const [range, setRange] = useState(() => firstRange(Math.max(step, 1), part));

  const choose = useCallback(
    (index: number, wanted: BeatRange) => {
      const layerId = part.lanes[index]?.layerIds[0];
      if (!layerId) return;
      chooseLayer(layerId, wanted.from, wanted.to);
      setLane(index);
      if (wanted !== EVERYWHERE) setRange(wanted);
    },
    [chooseLayer, part.lanes],
  );

  /* ---- Looking at it, and dragging ---- */

  const cancelDrag = useRef<() => void>(() => undefined);
  const onPinch = useCallback(() => cancelDrag.current(), []);
  const {
    pxPerBeat,
    window: view,
    laneWidth,
    zoomBy,
  } = useTimelineView(scroller, namesWidth, onPinch);
  const { marked, onPointerDown, cancel, wasDrag, beatAt } = useLaneDrag({
    scroller,
    sheet,
    namesWidth,
    pxPerBeat,
    part,
    onChoose: choose,
  });
  useEffect(() => {
    cancelDrag.current = cancel;
  }, [cancel]);

  // All of the part is in view, as close as that allows, until it is zoomed by hand.
  const fitted = useRef<number | null>(null);
  useLayoutEffect(() => {
    const panel = scroller.current;
    if (!panel) return;
    if (fitted.current !== null && Math.abs(fitted.current - pxPerBeat) > 0.01) return;
    const fit = clampZoom((panel.clientWidth - namesWidth) / beats);
    fitted.current = fit;
    zoomBy(fit / pxPerBeat, 0);
    // `laneWidth` is not used, but it is what changes when there is more or less room.
  }, [beats, laneWidth, namesWidth, pxPerBeat, zoomBy]);

  useEffect(() => {
    // What was pressed to come here is gone from the page, or is the clip: the keyboard goes on from here.
    const from = document.activeElement;
    if (from === document.body || from?.closest('[data-clip-id]')) {
      scroller.current?.focus({ preventScroll: true });
    }
  }, []);

  const inView = useRef(false);
  const drawPlayhead = useCallback(
    (beat: number) => {
      const panel = scroller.current;
      if (!line.current || !panel) return;
      const at = beat - part.from;
      const inside = at >= 0 && at <= beats;
      line.current.style.visibility = inside ? 'visible' : 'hidden';
      line.current.style.transform = `translateX(${(at * pxPerBeat).toFixed(2)}px)`;
      const across = at * pxPerBeat - panel.scrollLeft;
      const seen = inside && across >= 0 && across <= panel.clientWidth - namesWidth;
      const turns = inside && inView.current && !seen && useTracks.getState().playing;
      if (turns) panel.scrollLeft = Math.max(0, at * pxPerBeat - TURN_TO_PX);
      inView.current = seen || turns;
    },
    [beats, namesWidth, part.from, pxPerBeat],
  );
  usePlayhead(drawPlayhead);

  const togglePlay = () => {
    const state = useTracks.getState();
    const outside = state.cursor < part.from || state.cursor >= part.to;
    if (!state.playing && outside) state.setCursor(part.from);
    state.togglePlay();
  };

  /* ---- Choosing ---- */

  const onLaneClick = (event: MouseEvent, index: number) => {
    if (wasDrag() || still) return;
    const piece = pieceAt(beatAt(event.clientX), part.pieces);
    if (piece) choose(index, piece);
  };

  const remove = (index: number) => {
    const { layerIds } = part.lanes[index]!;
    removeLayer(layerIds[0]!);
    setLane((now) => Math.max(0, Math.min(now, part.lanes.length - 2)));
  };

  const onLaneKey = (event: KeyboardEvent<HTMLElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const by = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
    const next =
      event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1 : index;
    const known = by !== 0 || next !== index || event.key === 'Enter' || event.key === 'Delete';
    if (!known) return;
    event.preventDefault();
    if (by !== 0) {
      const along = event.shiftKey ? resizedRange : movedRange;
      setRange(along(range, by, snapBeats(snap, false), part));
    } else if (event.key === 'Enter') {
      if (!still) choose(index, range);
    } else if (event.key === 'Delete') {
      if (!still) remove(index);
    } else if (part.lanes[next]) {
      setLane(next);
      sheet.current?.querySelector<HTMLElement>(`[data-lane="${next}"]`)?.focus();
    }
  };

  const width = beats * pxPerBeat;
  const height = part.lanes.length * LANE_HEIGHT;
  const startPx = part.from * pxPerBeat;
  // The ruler and the lines are the timeline's own, moved so that the start of the part is at the left.
  const songView = {
    from: startPx + Math.min(view.from, width),
    to: startPx + Math.min(view.to, width),
  };
  const everywhere = (each: TakeLane) =>
    each.heard.length === 1 && each.heard[0]!.to - each.heard[0]!.from > beats - 0.001;

  return (
    <section
      className={styles.takes}
      data-size={size}
      aria-label={`Takes on ${track.name}`}
      style={
        {
          ...trackStyle(row),
          '--names-width': `${namesWidth}px`,
          '--lane-height': `${LANE_HEIGHT}px`,
        } as CSSProperties
      }
    >
      <div className={styles.tools}>
        <div className={styles.group}>
          <Cap icon="close" label="Close the takes" onPress={closeTakes} />
          <Cap
            icon={playing ? 'stop' : 'play'}
            label="Play this part"
            pressed={playing}
            enabled={!still}
            onPress={togglePlay}
          />
          <WordButton enabled={!still} onClick={keepChosen}>
            Keep only what is chosen
          </WordButton>
        </div>
        <div className={styles.group} data-place="end">
          {size !== 'phone' && !tall && <SnapPicker />}
          <ZoomCaps onZoom={(by) => zoomBy(by > 0 ? ZOOM_STEP : 1 / ZOOM_STEP)} />
        </div>
      </div>

      <p id={hintId} hidden>
        Arrows move the marked stretch, Shift and arrows change its length, Enter chooses it, Delete
        removes the take.
      </p>
      <div
        ref={scroller}
        className={styles.scroller}
        tabIndex={0}
        role="region"
        aria-label="Takes, the newest last"
      >
        <div className={styles.content} style={{ width: namesWidth + width }}>
          <div className={styles.rulerRow}>
            <div className={styles.corner} />
            <div className={styles.rulerWindow} style={{ width }}>
              <div className={styles.shifted} style={{ left: -startPx }}>
                <Ruler pxPerBeat={pxPerBeat} beats={part.to} window={songView} />
              </div>
            </div>
          </div>
          <div className={styles.body} style={{ height }}>
            <div className={styles.names}>
              {part.lanes.map((each, index) => (
                <div key={each.layerIds[0]} className={styles.nameRow}>
                  <button
                    type="button"
                    className={styles.name}
                    aria-pressed={everywhere(each)}
                    aria-disabled={still}
                    aria-label={`Take ${index + 1}. Choose it for the whole part`}
                    title="Choose it for the whole part"
                    onClick={() => {
                      if (!still) choose(index, EVERYWHERE);
                    }}
                  >
                    Take {index + 1}
                  </button>
                  <Cap
                    icon="bin"
                    label={
                      each.heard.length > 0
                        ? `Take ${index + 1} is heard and cannot be removed`
                        : `Remove take ${index + 1}`
                    }
                    enabled={!still && each.heard.length === 0}
                    onPress={() => remove(index)}
                  />
                </div>
              ))}
            </div>
            <div ref={sheet} className={styles.sheet} style={{ width }}>
              <div className={styles.lines} style={{ width, height }}>
                <div className={styles.shifted} style={{ left: -startPx }}>
                  <TimeLines pxPerBeat={pxPerBeat} window={songView} />
                </div>
              </div>
              {part.lanes.map((each, index) => (
                <div
                  key={each.layerIds[0]}
                  className={styles.lane}
                  data-lane={index}
                  role="slider"
                  tabIndex={index === Math.min(lane, part.lanes.length - 1) ? 0 : -1}
                  aria-label={`Take ${index + 1}`}
                  aria-describedby={hintId}
                  aria-disabled={still}
                  aria-valuemin={part.from}
                  aria-valuemax={part.to}
                  aria-valuenow={range.from}
                  aria-valuetext={`${spokenRange(range)}${isHeard(each, range) ? ', chosen' : ''}`}
                  style={{ top: index * LANE_HEIGHT, height: LANE_HEIGHT }}
                  onFocus={() => setLane(index)}
                  onKeyDown={(event) => onLaneKey(event, index)}
                  onPointerDown={(event) => onPointerDown(event, index)}
                  onClick={(event) => onLaneClick(event, index)}
                >
                  <LaneWave
                    lane={each}
                    part={part}
                    pxPerBeat={pxPerBeat}
                    beatSec={secPerBeat(bpm)}
                    view={{ from: view.from, to: Math.min(view.to, width) }}
                  />
                  <Mark range={range} kind="keys" part={part} pxPerBeat={pxPerBeat} />
                  {marked?.lane === index && (
                    <Mark range={marked.range} kind="drag" part={part} pxPerBeat={pxPerBeat} />
                  )}
                </div>
              ))}
              {part.pieces.slice(1).map(({ from }) => (
                <div
                  key={from}
                  className={styles.cut}
                  style={{ left: (from - part.from) * pxPerBeat }}
                />
              ))}
              <div ref={line} className={styles.playhead} aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Whether a stretch plays this take from its beginning to its end. */
function isHeard({ heard }: TakeLane, range: BeatRange): boolean {
  return heard.some(({ from, to }) => from < range.from + 0.001 && to > range.to - 0.001);
}

interface MarkProps {
  range: BeatRange;
  kind: 'keys' | 'drag' | 'heard';
  part: BeatRange;
  pxPerBeat: number;
}

/** A box around a stretch of a lane. */
function Mark({ range, kind, part, pxPerBeat }: MarkProps) {
  return (
    <span
      className={styles.mark}
      data-kind={kind}
      style={{
        left: (range.from - part.from) * pxPerBeat,
        width: Math.max(2, (range.to - range.from) * pxPerBeat),
      }}
    />
  );
}

interface LaneWaveProps {
  lane: TakeLane;
  part: BeatRange;
  pxPerBeat: number;
  beatSec: number;
  view: PxWindow;
}

const WAVE_HEIGHT = LANE_HEIGHT - 12;

/** What a take sounds like along the part: quiet, and bright where it is the one that is heard. */
function LaneWave({ lane, part, pxPerBeat, beatSec, view }: LaneWaveProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const peaks = useTracks((state) => state.peaks.get(lane.takeId));
  const width = Math.max(1, view.to - view.from);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const ratio = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.ceil(width * ratio);
    canvas.height = Math.ceil(WAVE_HEIGHT * ratio);
    if (!peaks || peaks.peaks.length === 0) return;
    const look = getComputedStyle(canvas);
    const pxPerSec = pxPerBeat / beatSec;

    const draw = (range: BeatRange, color: string) => {
      const from = Math.max(view.from, Math.round((range.from - part.from) * pxPerBeat));
      const to = Math.min(view.to, Math.round((range.to - part.from) * pxPerBeat));
      if (to <= from) return;
      ctx.setTransform(ratio, 0, 0, ratio, (from - view.from) * ratio, 0);
      ctx.clearRect(0, 0, to - from, WAVE_HEIGHT);
      const area = { from, width: to - from, height: WAVE_HEIGHT, ratio, color };
      // The part begins this far into the recording. Before 0, the recording begins later.
      const offsetSec = part.from * beatSec - lane.beginsSec;
      const shape = { offsetSec, lengthSec: Infinity, fadeInSec: 0, fadeOutSec: 0 };
      drawWave(ctx, area, peaks, shape, pxPerSec);
    };
    draw(lane.sound, look.outlineColor);
    for (const range of lane.heard) draw(range, look.color);
  });

  return (
    <>
      {lane.heard.map((range) => (
        <Mark key={range.from} range={range} kind="heard" part={part} pxPerBeat={pxPerBeat} />
      ))}
      <canvas
        ref={canvasRef}
        className={styles.wave}
        style={{ left: view.from, width, height: WAVE_HEIGHT }}
        aria-hidden="true"
      />
      {peaks?.peaks.length === 0 && <span className={styles.state}>No sound found</span>}
      {!peaks && <span className={styles.state}>Loading</span>}
    </>
  );
}
