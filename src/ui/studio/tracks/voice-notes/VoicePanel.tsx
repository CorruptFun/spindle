import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { isBlackKey, noteName, spokenName } from '@/piano/notes';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { HIGHEST_NOTE, LOWEST_NOTE } from '@/studio/tracks/notes';
import { clipsInARow, findVoice } from '@/studio/tracks/sung';
import { clipEnd } from '@/studio/tracks/time';
import type { AudioClip, AudioTrack } from '@/studio/tracks/types';
import { tunedNotes } from '@/studio/tracks/voice';
import { Cap, WordButton } from '../controls';
import { spokenPosition, ZOOM_STEP } from '../geometry';
import roll from '../roll/PianoRoll.module.css';
import { pitchAt, PITCH_HEIGHT, pitchTop, ROLL_HEIGHT } from '../roll/roll-geometry';
import { Ruler, TimeLines } from '../Ruler';
import { ZoomCaps } from '../ToolRow';
import { trackStyle } from '../track-colors';
import { usePlayhead } from '../use-playhead';
import type { ScreenSize } from '../use-screen-size';
import { useTimelineView } from '../use-timeline-view';
import { useBarDrag } from './use-bar-drag';
import { useBarKeys } from './use-bar-keys';
import { useSungTakes } from './use-sung-takes';
import {
  barsOf,
  noteBeside,
  placeInWords,
  snapPitch,
  soundLine,
  type Allowed,
  type VoiceBar,
} from './voice-geometry';
import styles from './VoicePanel.module.css';

const KEYS_WIDTH = 56;
const START_ZOOM = 64;
/** Where people sing, for a panel with nothing to show yet: the C below the middle one and up. */
const USUAL_MIDDLE = 57;
const PITCHES = Array.from({ length: HIGHEST_NOTE - LOWEST_NOTE + 1 }, (_, i) => HIGHEST_NOTE - i);

/** What was sung in the open clip and those that go on from it, note by note, to be moved by hand. */
export function VoicePanel({ size }: { size: ScreenSize }) {
  const voiceClipId = useTracks((state) => state.voiceClipId);
  const tracks = useTracks((state) => state.song.tracks);
  const bpm = useStudio((state) => state.project.bpm);
  const found = findVoice(tracks, voiceClipId);
  const clips = useMemo(
    () => (found ? clipsInARow(found.track, found.clip.id, bpm) : []),
    [bpm, found],
  );
  if (!found || clips.length === 0) return null;
  return (
    <Panel
      key={clips[0]!.id}
      clips={clips}
      track={found.track}
      row={tracks.indexOf(found.track)}
      size={size}
    />
  );
}

interface PanelProps {
  clips: readonly AudioClip[];
  track: AudioTrack;
  row: number;
  size: ScreenSize;
}

function Panel({ clips, track, row, size }: PanelProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const bpm = useStudio((state) => state.project.bpm);
  const scale = useTracks((state) => state.song.scale);
  const still = useTracks((state) => state.recording !== 'off');
  const working = useTracks((state) => state.tuningTracks.has(track.id));
  const { closeVoice, pinNote, unpin, unpinAll, hearPitch } = useTracks.getState();
  const [chosenKey, setChosenKey] = useState<string | null>(null);

  const first = clips[0]!;
  const beats = clipEnd(clips[clips.length - 1]!, bpm) - first.start;
  const takeIds = useMemo(() => [...new Set(clips.map(({ takeId }) => takeId))], [clips]);
  // Cleaned, there is less in a take that could be taken for a note.
  const cleaned = track.clean.on && track.clean.amount > 0;
  const { takes, listening, failed, again } = useSungTakes(takeIds, cleaned ? 'clean' : 'raw');
  const allowed = useMemo(() => tunedNotes(track.tuning, scale), [scale, track.tuning]);
  const bars = useMemo(
    () => barsOf(clips, track, takes, scale, bpm),
    [bpm, clips, scale, takes, track],
  );
  const chosen = bars.find(({ key }) => key === chosenKey) ?? null;
  const moved = bars.flatMap(({ pin }) => (pin ? [pin.id] : []));

  /* ---- Moving notes ---- */

  const choose = useCallback((bar: VoiceBar | null) => setChosenKey(bar?.key ?? null), []);
  const put = useCallback(
    (bar: VoiceBar, midi: number) => pinNote(track.id, bar.takeId, bar.span, midi),
    [pinNote, track.id],
  );
  const putBack = useCallback(
    (bar: VoiceBar) => {
      if (bar.pin) unpin(track.id, bar.takeId, bar.pin.id);
    },
    [track.id, unpin],
  );
  const move = (bar: VoiceBar, way: 1 | -1, octave: boolean) => {
    if (still) return;
    const to = octave
      ? snapPitch(bar.goes, allowed) + 12 * way
      : noteBeside(bar.goes, allowed, way);
    if (to < LOWEST_NOTE || to > HIGHEST_NOTE || to === bar.goes) return;
    put(bar, to);
    hearPitch(to);
  };
  useBarKeys({ bars, chosen, choose, move, putBack });

  /* ---- Looking at it, and dragging ---- */

  const cancelDrag = useRef<() => void>(() => undefined);
  const onPinch = useCallback(() => cancelDrag.current(), []);
  const {
    pxPerBeat,
    window: view,
    zoomBy,
  } = useTimelineView(scroller, KEYS_WIDTH, onPinch, START_ZOOM);
  const { held, onPointerDown, cancel, wasDrag } = useBarDrag({
    scroller,
    sheet,
    bars,
    chosen: chosen?.key ?? null,
    allowed,
    choose,
    put,
  });
  useEffect(() => {
    cancelDrag.current = cancel;
  }, [cancel]);

  // Open where the voice is, once that is known: in height as well as at the clip that was chosen.
  const placed = useRef(false);
  const openAt = useTracks((state) => state.voiceClipId);
  useLayoutEffect(() => {
    const panel = scroller.current;
    if (!panel || placed.current) return;
    if (bars.length === 0) {
      panel.scrollTop = pitchTop(USUAL_MIDDLE) - panel.clientHeight / 2;
      return;
    }
    placed.current = true;
    const pitches = bars.map(({ goes }) => goes);
    const middle = (Math.min(...pitches) + Math.max(...pitches)) / 2;
    panel.scrollTop = pitchTop(middle) - panel.clientHeight / 2 + 1.5 * PITCH_HEIGHT;
    const clip = clips.find(({ id }) => id === openAt);
    if (clip) panel.scrollLeft = Math.max(0, (clip.start - first.start) * pxPerBeat - PITCH_HEIGHT);
  }, [bars, clips, first.start, openAt, pxPerBeat]);
  useEffect(() => {
    // What was pressed to come here may be gone from the page, and the focus with it.
    if (document.activeElement === document.body) scroller.current?.focus({ preventScroll: true });
  }, []);

  /** The playhead was in view when last drawn: when it leaves by itself, the page turns. */
  const inView = useRef(false);
  const drawPlayhead = useCallback(
    (beat: number) => {
      const panel = scroller.current;
      if (!line.current || !panel) return;
      const at = beat - first.start;
      const inside = at >= 0 && at <= beats;
      line.current.style.visibility = inside ? 'visible' : 'hidden';
      line.current.style.transform = `translateX(${(at * pxPerBeat).toFixed(2)}px)`;
      const across = at * pxPerBeat - panel.scrollLeft;
      const seen = inside && across >= 0 && across <= panel.clientWidth - KEYS_WIDTH;
      const turns = inside && inView.current && !seen && useTracks.getState().playing;
      if (turns) panel.scrollLeft = Math.max(0, at * pxPerBeat - PITCH_HEIGHT);
      inView.current = seen || turns;
    },
    [beats, first.start, pxPerBeat],
  );
  usePlayhead(drawPlayhead);

  /* ---- Drawing ---- */

  const width = beats * pxPerBeat;
  const startPx = first.start * pxPerBeat;
  const songView = {
    from: startPx + Math.min(view.from, width),
    to: startPx + Math.min(view.to, width),
  };
  const sound = useMemo(
    () => soundLine(clips, takes, bpm, pxPerBeat, view),
    [bpm, clips, pxPerBeat, takes, view],
  );
  const near = (bar: VoiceBar) =>
    bar.to * pxPerBeat >= view.from && bar.from * pxPerBeat <= view.to;
  const heardAny = takeIds.some((id) => takes.has(id));

  return (
    <section
      className={roll.roll}
      data-size={size}
      aria-label={`Sung notes of ${track.name}`}
      aria-busy={listening || working}
      style={{ ...trackStyle(row), '--keys-width': `${KEYS_WIDTH}px` } as CSSProperties}
    >
      <div className={roll.tools}>
        <div className={roll.group}>
          <Cap icon="close" label="Close the sung notes" onPress={closeVoice} />
          <Readout
            bar={chosen}
            going={held?.key === chosen?.key ? held?.midi : undefined}
            any={bars.length > 0}
          />
          <span className={styles.working} role="status">
            {listening && heardAny ? 'Listening…' : working ? 'Working…' : ''}
          </span>
        </div>
        <div className={roll.group} data-place="end">
          <span className={styles.back}>
            <WordButton
              enabled={chosen?.pin != null && !still}
              onClick={() => chosen && putBack(chosen)}
            >
              Put back
            </WordButton>
            <WordButton
              enabled={moved.length > 0 && !still}
              onClick={() => unpinAll(track.id, moved)}
            >
              Put all back
            </WordButton>
          </span>
          <ZoomCaps onZoom={(by) => zoomBy(by > 0 ? ZOOM_STEP : 1 / ZOOM_STEP)} />
        </div>
      </div>

      <div className={styles.frame}>
        <div
          ref={scroller}
          className={roll.scroller}
          tabIndex={0}
          role="region"
          aria-label="Sung notes. Left and right choose a note, up and down move it"
        >
          <div className={roll.content} style={{ width: KEYS_WIDTH + width }}>
            <div className={roll.rulerRow} data-ruler>
              <div className={roll.corner} />
              <div className={roll.rulerWindow} style={{ width }}>
                <div className={roll.shifted} style={{ left: -startPx }}>
                  <Ruler pxPerBeat={pxPerBeat} beats={first.start + beats} window={songView} />
                </div>
              </div>
            </div>
            <div className={roll.body} style={{ height: ROLL_HEIGHT }}>
              <SideKeys allowed={allowed} />
              <div
                ref={sheet}
                className={`${roll.sheet} ${styles.sheet}`}
                style={{ width }}
                onPointerDown={onPointerDown}
                onClick={(event) => {
                  if (wasDrag() || !(event.target instanceof Element)) return;
                  const key = event.target.closest<HTMLElement>('[data-bar]')?.dataset.bar;
                  const bar = bars.find((each) => each.key === key) ?? null;
                  choose(bar);
                  if (bar) hearPitch(bar.goes);
                }}
              >
                <Rows allowed={allowed} root={scale?.root ?? 0} />
                <div className={roll.rulerWindow} style={{ width, height: ROLL_HEIGHT }}>
                  <div className={roll.shifted} style={{ left: -startPx }}>
                    <TimeLines pxPerBeat={pxPerBeat} window={songView} />
                  </div>
                </div>
                {clips.slice(1).map((clip) => (
                  <span
                    key={clip.id}
                    className={styles.seam}
                    style={{ left: (clip.start - first.start) * pxPerBeat }}
                    aria-hidden="true"
                  />
                ))}
                {bars.map((bar) =>
                  near(bar) || bar.key === chosenKey ? (
                    <Bar
                      key={bar.key}
                      bar={bar}
                      midi={held?.key === bar.key ? held.midi : bar.goes}
                      pxPerBeat={pxPerBeat}
                      chosen={bar.key === chosenKey}
                      held={held?.key === bar.key}
                    />
                  ) : null,
                )}
                <svg className={styles.sound} width={width} height={ROLL_HEIGHT} aria-hidden="true">
                  <path className={styles.under} d={sound} />
                  <path className={styles.voice} d={sound} />
                </svg>
                <div ref={line} className={roll.playhead} aria-hidden="true" />
              </div>
            </div>
          </div>
        </div>
        <Message
          listening={listening}
          failed={failed}
          heard={heardAny}
          empty={bars.length === 0}
          onAgain={again}
        />
      </div>
    </section>
  );
}

/** What stands over the grid when there is nothing on it. */
function Message({
  listening,
  failed,
  heard,
  empty,
  onAgain,
}: {
  listening: boolean;
  failed: boolean;
  heard: boolean;
  empty: boolean;
  onAgain: () => void;
}) {
  if (!empty) return null;
  if (listening && !heard) {
    return (
      <div className={styles.message} role="status" data-busy="true">
        <p>Listening to the voice…</p>
      </div>
    );
  }
  if (listening) return null;
  if (failed) {
    return (
      <div className={styles.message} role="status">
        <p>This recording could not be listened to.</p>
        <WordButton onClick={onAgain}>Try again</WordButton>
      </div>
    );
  }
  return (
    <div className={styles.message} role="status">
      <p>No sung notes were found here. It takes one voice at a time, near the microphone.</p>
    </div>
  );
}

interface ReadoutProps {
  bar: VoiceBar | null;
  going: number | undefined;
  /** There are notes to choose from. */
  any: boolean;
}

/** The chosen note in words: how it was sung, and where it goes. */
function Readout({ bar, going, any }: ReadoutProps) {
  if (!bar) {
    return (
      <p className={styles.readout}>
        <span className={styles.hint}>{any ? 'Choose a note, then drag it up or down.' : ''}</span>
      </p>
    );
  }
  const to = going ?? bar.goes;
  const byHand = going !== undefined || bar.pin !== null;
  return (
    <p className={styles.readout} aria-live="polite">
      <span className={styles.hint}>
        {bar.sung === null ? 'Not heard any more' : `Sung ${placeInWords(bar.sung)}`}
      </span>
      <strong className={styles.goes}>
        {byHand ? `Goes to ${placeInWords(to)}` : `Heard as ${placeInWords(to)}`}
      </strong>
    </p>
  );
}

interface BarProps {
  bar: VoiceBar;
  midi: number;
  pxPerBeat: number;
  chosen: boolean;
  held: boolean;
}

const Bar = memo(function Bar({ bar, midi, pxPerBeat, chosen, held }: BarProps) {
  const left = bar.from * pxPerBeat;
  const width = Math.max(6, (bar.to - bar.from) * pxPerBeat - 1);
  const byHand = bar.pin !== null || held;
  const sung = bar.sung === null ? '' : `, sung ${placeInWords(bar.sung)}`;
  const name = `${spokenName(Math.round(midi))}${sung}, ${spokenPosition(bar.at)}`;
  return (
    <>
      {byHand && bar.sung !== null && (
        <span
          className={styles.ghost}
          style={{ left, top: pitchTop(bar.sung), width, height: PITCH_HEIGHT - 1 }}
          aria-hidden="true"
        />
      )}
      <button
        type="button"
        className={styles.bar}
        data-bar={bar.key}
        data-hand={byHand}
        aria-pressed={chosen}
        aria-label={bar.pin ? `${name}, moved by hand` : name}
        style={{ left, top: pitchTop(midi), width, height: PITCH_HEIGHT - 1 }}
      >
        {byHand && width > 30 && (
          <span className={styles.barName}>{noteName(Math.round(midi))}</span>
        )}
      </button>
    </>
  );
});

const isAllowed = (midi: number, allowed: Allowed) =>
  allowed === null || allowed.includes(midi % 12);

/** A band for every pitch: darker where the voice is not to go, or, with nowhere closed to it, for the black keys. */
const Rows = memo(function Rows({ allowed, root }: { allowed: Allowed; root: number }) {
  return PITCHES.map((midi) => (
    <div
      key={midi}
      className={roll.row}
      data-dark={allowed ? !isAllowed(midi, allowed) : isBlackKey(midi)}
      data-c={midi % 12 === root}
      style={{ top: pitchTop(midi), height: PITCH_HEIGHT }}
    />
  ));
});

/** The piano on its side, down the left, to hear the notes by. */
const SideKeys = memo(function SideKeys({ allowed }: { allowed: Allowed }) {
  const last = useRef<number | null>(null);
  const play = (event: PointerEvent<HTMLDivElement>) => {
    const midi = pitchAt(event.clientY - event.currentTarget.getBoundingClientRect().top);
    if (midi === last.current) return;
    last.current = midi;
    useTracks.getState().hearPitch(midi);
  };
  const letGo = () => {
    last.current = null;
  };
  return (
    // The bars sound as they are moved: these are for a pointer only.
    <div
      className={roll.side}
      aria-hidden="true"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        play(event);
      }}
      onPointerMove={(event) => {
        if (last.current !== null && event.isPrimary) play(event);
      }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
    >
      {PITCHES.map((midi) => (
        <span
          key={midi}
          className={roll.sideKey}
          data-black={isBlackKey(midi)}
          style={{ top: pitchTop(midi), height: PITCH_HEIGHT }}
        >
          {!isBlackKey(midi) && isAllowed(midi, allowed) ? noteName(midi) : ''}
        </span>
      ))}
    </div>
  );
});
