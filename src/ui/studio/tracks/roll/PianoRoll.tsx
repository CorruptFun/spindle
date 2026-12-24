import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { INSTRUMENT_IDS } from '@/engine/keys/types';
import { isBlackKey, noteName, spokenName } from '@/piano/notes';
import { onOutsideKey } from '@/state/piano';
import { useTracks } from '@/state/tracks';
import { findClip, instrumentName } from '@/studio/tracks/edit';
import { HIGHEST_NOTE, heardNotes, inScale, LOWEST_NOTE, toScale } from '@/studio/tracks/notes';
import { isNoteClip } from '@/studio/tracks/time';
import {
  BEATS_PER_BAR,
  type Note,
  type NoteClip,
  type NoteTrack,
  type Scale,
} from '@/studio/tracks/types';
import { useIsDesktop } from '@/ui/layouts/use-desktop';
import { Cap } from '../controls';
import { spokenLength, spokenPosition, ZOOM_STEP } from '../geometry';
import { Ruler, TimeLines } from '../Ruler';
import { NO_SCALE, readScale, SCALE_GROUPS, scaleValue } from '../scale-options';
import { Pick, ZoomCaps } from '../ToolRow';
import { trackStyle } from '../track-colors';
import { usePlayhead } from '../use-playhead';
import type { ScreenSize } from '../use-screen-size';
import { useTimelineView } from '../use-timeline-view';
import {
  gridBeats,
  GRIDS,
  homeKey,
  middleOf,
  pitchAt,
  PITCH_HEIGHT,
  pitchTop,
  ROLL_HEIGHT,
  seeing,
  startAt,
  upFrom,
  type GridName,
} from './roll-geometry';
import { RollKeyboard } from './RollKeyboard';
import { bringIntoView, roomForRows } from './rows-in-view';
import { useNoteDrag } from './use-note-drag';
import { useRollKeys } from './use-roll-keys';
import styles from './PianoRoll.module.css';

const KEYS_WIDTH = 56;
const START_ZOOM = 64;
/** A note that is only being tried out sounds for this long. */
const HEAR_MS = 220;
const PITCHES = Array.from({ length: HIGHEST_NOTE - LOWEST_NOTE + 1 }, (_, i) => HIGHEST_NOTE - i);

const NO_KEY = [{ value: NO_SCALE, name: 'All notes' }];
const FROM_SINGING = { value: 'sung', name: 'Find it from my singing' };
const VOICES = INSTRUMENT_IDS.map((value) => ({ value, name: instrumentName(value) }));
/** Stands for the sound of one's own that the track plays instead. */
const OWN = 'own';

/** The open clip's notes: time across, pitch up. */
export function PianoRoll({ size }: { size: ScreenSize }) {
  const openClipId = useTracks((state) => state.openClipId);
  const tracks = useTracks((state) => state.song.tracks);
  const found = findClip(tracks, openClipId);
  if (!found || found.track.kind !== 'notes' || !isNoteClip(found.clip)) return null;
  return (
    <Roll
      key={found.clip.id}
      clip={found.clip}
      track={found.track}
      row={tracks.indexOf(found.track)}
      size={size}
    />
  );
}

interface RollProps {
  clip: NoteClip;
  track: NoteTrack;
  row: number;
  size: ScreenSize;
}

/** Kept while the app is open, so that the next clip opens the way the last one was left. */
let lastGrid: GridName = '1/16';
let lastLength = 0.5;
let lastVelocity = 0.8;
/** The recording whose first note has been brought into view. */
let lastRecorded: object | null = null;

function Roll({ clip, track, row, size }: RollProps) {
  const desk = useIsDesktop();
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const [gridName, setGridName] = useState(lastGrid);
  const grid = gridBeats(gridName);
  const [freshVelocity, setFreshVelocity] = useState(lastVelocity);

  const scale = useTracks((state) => state.song.scale);
  const sung = useTracks(({ song }) =>
    song.tracks.some((each) => each.kind === 'audio' && each.clips.length > 0),
  );
  const noteIds = useTracks((state) => state.noteIds);
  const still = useTracks((state) => state.recording !== 'off');
  const keyboardOpen = useTracks((state) => state.keyboardOpen);
  const { setVoice, setScale, findScale, closeNotes, setKeyboardOpen, selectNotes, addNote } =
    useTracks.getState();
  const { changeNotes, removeNotes, tidyNotes, playNote, releaseNote } = useTracks.getState();

  /* ---- Hearing a note that is being written ---- */

  const heard = useRef<{ midi: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const hush = useCallback(() => {
    if (!heard.current) return;
    clearTimeout(heard.current.timer);
    releaseNote(heard.current.midi);
    heard.current = null;
  }, [releaseNote]);
  const hear = useCallback(
    (midi: number, velocity: number) => {
      hush();
      const { recording, playing } = useTracks.getState();
      // Not over the song, where it would be one note too many, and never into a recording.
      if (recording !== 'off' || playing) return;
      playNote(midi, velocity);
      heard.current = { midi, timer: setTimeout(hush, HEAR_MS) };
    },
    [hush, playNote],
  );
  useEffect(() => hush, [hush]);

  /* ---- Looking at it, and dragging ---- */

  const cancelDrag = useRef<() => void>(() => undefined);
  const onPinch = useCallback(() => cancelDrag.current(), []);
  const {
    pxPerBeat,
    window: view,
    zoomBy,
  } = useTimelineView(scroller, KEYS_WIDTH, onPinch, START_ZOOM);
  const { drawn, onPointerDown, cancel, wasDrag } = useNoteDrag({
    scroller,
    sheet,
    keysWidth: KEYS_WIDTH,
    pxPerBeat,
    grid,
    hear,
  });
  useEffect(() => {
    cancelDrag.current = cancel;
  }, [cancel]);

  // Open where the notes are, the first of them always in view, or where this sound is usually played.
  useLayoutEffect(() => {
    const panel = scroller.current;
    if (!panel) return;
    const room = roomForRows(panel);
    const notes = heardNotes(clip);
    const pitches = notes.map((note) => note.midi);
    if (notes[0]) panel.scrollTop = seeing(notes[0].midi, middleOf(pitches, room), room);
    else if (keyboardOpen) panel.scrollTop = upFrom(homeKey(track), room);
    else panel.scrollTop = middleOf([homeKey(track) + 8], room);
    // What was pressed to come here may be gone from the page, and the focus with it.
    if (document.activeElement === document.body) panel.focus({ preventScroll: true });
    // Only when it opens: after that it stays where the person put it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- The keys that are played ---- */

  /** The first key of the keyboard, once it is there. */
  const firstKey = useRef<number | null>(keyboardOpen ? homeKey(track) : null);
  const showFirst = useCallback(
    (midi: number) => {
      const panel = scroller.current;
      const was = firstKey.current;
      firstKey.current = midi;
      if (!panel || midi === was) return;
      // It has just been brought out beside notes: those stay in view as far as they can.
      if (was === null && heardNotes(clip).length > 0) bringIntoView(panel, midi);
      else panel.scrollTop = upFrom(midi, roomForRows(panel));
    },
    [clip],
  );
  useEffect(() => {
    if (!keyboardOpen) firstKey.current = null;
  }, [keyboardOpen]);

  const keysDown = useRef(new Set<number>());
  const follow = useCallback((midi: number, down: boolean) => {
    const keys = keysDown.current;
    if (!down) {
      keys.delete(midi);
      return;
    }
    keys.add(midi);
    const panel = scroller.current;
    if (!panel) return;
    const room = roomForRows(panel);
    const top = seeing(midi, panel.scrollTop, room);
    // Of a chord that is too wide for the panel, what was struck first stays in view.
    if ([...keys].every((key) => seeing(key, top, room) === top)) panel.scrollTop = top;
  }, []);
  useEffect(() => onOutsideKey(follow), [follow]);

  // After a recording, where it begins.
  const recorded = useTracks((state) => state.recorded);
  useLayoutEffect(() => {
    const panel = scroller.current;
    if (!panel || !recorded || recorded === lastRecorded || recorded.trackId !== track.id) return;
    const at = recorded.start - clip.start;
    if (at < 0 || at >= clip.length) return;
    lastRecorded = recorded;
    bringIntoView(panel, recorded.midi);
    const across = at * pxPerBeat - panel.scrollLeft;
    if (across < 0 || across > panel.clientWidth - KEYS_WIDTH - PITCH_HEIGHT) {
      panel.scrollLeft = Math.max(0, at * pxPerBeat - PITCH_HEIGHT);
    }
  }, [clip.length, clip.start, pxPerBeat, recorded, track.id]);

  /**
   * As far as the clip goes, or while it is recorded into, as far as it will: what
   * is played past its end is added to it.
   */
  const grows = useTracks(
    (state) =>
      state.recordingTrackId === track.id && state.recordingStart <= clip.start + clip.length,
  );
  const [reached, setReached] = useState(0);
  const length = grows ? Math.max(clip.length, reached - clip.start) : clip.length;

  /** The playhead was in view when last drawn: when it leaves by itself, the page turns. */
  const inView = useRef(false);
  useEffect(() => {
    // A recording is followed wherever it begins.
    if (grows) inView.current = true;
  }, [grows]);
  const drawPlayhead = useCallback(
    (beat: number) => {
      const panel = scroller.current;
      if (!line.current || !panel) return;
      // The bar after this one is there before it is needed.
      if (grows) setReached(Math.ceil((beat + 1) / BEATS_PER_BAR) * BEATS_PER_BAR);
      const at = beat - clip.start;
      const inside = at >= 0 && at <= length;
      line.current.style.visibility = inside ? 'visible' : 'hidden';
      line.current.style.transform = `translateX(${(at * pxPerBeat).toFixed(2)}px)`;
      const across = at * pxPerBeat - panel.scrollLeft;
      const seen = inside && across >= 0 && across <= panel.clientWidth - KEYS_WIDTH;
      const turns = inside && inView.current && !seen && useTracks.getState().playing;
      if (turns) panel.scrollLeft = Math.max(0, at * pxPerBeat - PITCH_HEIGHT);
      // Counting in before the clip begins, it is still to come.
      inView.current = seen || turns || (inView.current && grows && at < 0);
    },
    [clip.start, grows, length, pxPerBeat],
  );
  usePlayhead(drawPlayhead);

  /* ---- Notes ---- */

  const shown = heardNotes(drawn ?? clip);
  const chosen = clip.notes.filter((note) => noteIds.has(note.id));
  const velocity = chosen.length > 0 ? Math.max(...chosen.map((n) => n.velocity)) : freshVelocity;

  const write = (beat: number, midi: number) => {
    const at = startAt(beat, clip, grid);
    const pitch = toScale(midi, scale);
    if (addNote({ midi: pitch, start: at, length: lastLength, velocity: freshVelocity })) {
      hear(pitch, freshVelocity);
    }
  };
  useRollKeys(grid, () => {
    const { readPosition } = useTracks.getState();
    const near = chosen[0]?.midi ?? homeKey(track) + 12;
    write(Math.min(Math.max(0, readPosition() - clip.start), clip.length - 1 / 16), near);
  });

  // The next note is as long as the one last written or changed.
  const only = chosen.length === 1 ? chosen[0] : undefined;
  useEffect(() => {
    if (only) lastLength = only.length;
  }, [only]);

  /** Where a press began, so that a finger that scrolled or a mouse that slid does not write a note. */
  const pressed = useRef({ x: 0, y: 0 });
  const onClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (wasDrag() || !(event.target instanceof Element) || !sheet.current) return;
    const id = event.target.closest<HTMLElement>('[data-note-id]')?.dataset.noteId;
    if (id) {
      const note = clip.notes.find((each) => each.id === id);
      if (event.shiftKey) {
        const next = new Set(noteIds);
        if (!next.delete(id)) next.add(id);
        selectNotes(next);
      } else {
        if (!noteIds.has(id) && note) hear(note.midi, note.velocity);
        selectNotes([id]);
      }
      return;
    }
    const slid = Math.hypot(event.clientX - pressed.current.x, event.clientY - pressed.current.y);
    if (event.shiftKey || still || slid > PITCH_HEIGHT / 2) return;
    const box = sheet.current.getBoundingClientRect();
    write((event.clientX - box.left) / pxPerBeat, pitchAt(event.clientY - box.top));
  };

  const width = length * pxPerBeat;
  const startPx = clip.start * pxPerBeat;
  // The ruler and the lines are the timeline's own, moved so that the clip's start is at the left.
  const songView = {
    from: startPx + Math.min(view.from, width),
    to: startPx + Math.min(view.to, width),
  };
  const words = size === 'wide';

  return (
    <section
      className={styles.roll}
      data-size={size}
      data-playing={keyboardOpen}
      aria-label={`Notes of ${track.name}`}
      style={{ ...trackStyle(row), '--keys-width': `${KEYS_WIDTH}px` } as CSSProperties}
    >
      <div className={styles.tools}>
        <div className={styles.group}>
          <Cap icon="close" label="Close the notes" onPress={closeNotes} />
          <Pick
            label="Sound"
            wide
            options={
              track.sample ? [{ value: OWN, name: track.sample.sound.name }, ...VOICES] : VOICES
            }
            value={track.sample ? OWN : track.voice}
            enabled={!still}
            onChange={(voice) => voice !== OWN && setVoice(track.id, voice)}
          />
          <Pick
            label="Scale"
            wide
            options={sung ? [...NO_KEY, FROM_SINGING] : NO_KEY}
            groups={SCALE_GROUPS}
            value={scaleValue(scale)}
            onChange={(value) => {
              if (value === FROM_SINGING.value) void findScale();
              else setScale(readScale(value));
            }}
          />
          <Pick
            label="Grid"
            options={GRIDS}
            value={gridName}
            onChange={(name) => {
              lastGrid = name;
              setGridName(name);
            }}
          />
        </div>
        <div className={styles.group} data-place="end">
          <Cap
            icon="tidy"
            label={chosen.length > 0 ? 'Tidy the chosen notes' : 'Tidy all the notes'}
            word={words ? 'Tidy' : undefined}
            enabled={!still && grid > 0 && clip.notes.length > 0}
            onPress={() => tidyNotes(grid)}
          />
          <label className={styles.velocity}>
            <span aria-hidden="true">Force</span>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={velocity}
              aria-label={chosen.length > 0 ? 'Force of the chosen notes' : 'Force of new notes'}
              aria-valuetext={`${Math.round(velocity * 100)}%`}
              onChange={(event) => {
                const next = event.currentTarget.valueAsNumber;
                lastVelocity = next;
                setFreshVelocity(next);
                if (chosen.length > 0) changeNotes({ type: 'velocity', velocity: next });
              }}
            />
          </label>
          <Cap
            icon="bin"
            label="Delete the chosen notes"
            enabled={!still && chosen.length > 0}
            onPress={removeNotes}
          />
          <ZoomCaps onZoom={(by) => zoomBy(by > 0 ? ZOOM_STEP : 1 / ZOOM_STEP)} />
          <Cap
            icon="keyboard"
            label="Keyboard"
            word={words ? 'Keyboard' : undefined}
            pressed={keyboardOpen}
            onPress={() => setKeyboardOpen(!keyboardOpen)}
          />
        </div>
      </div>

      <div
        ref={scroller}
        className={styles.scroller}
        tabIndex={0}
        role="region"
        data-roll=""
        aria-label="Piano roll. Enter adds a note at the playhead"
      >
        <div className={styles.content} style={{ width: KEYS_WIDTH + width }}>
          <div className={styles.rulerRow} data-ruler="">
            <div className={styles.corner} />
            <div className={styles.rulerWindow} style={{ width }}>
              <div className={styles.shifted} style={{ left: -startPx }}>
                <Ruler pxPerBeat={pxPerBeat} beats={clip.start + length} window={songView} />
              </div>
            </div>
          </div>
          <div className={styles.body} style={{ height: ROLL_HEIGHT }}>
            <SideKeys scale={scale} />
            <div
              ref={sheet}
              className={styles.sheet}
              style={{ width }}
              onPointerDown={(event) => {
                pressed.current = { x: event.clientX, y: event.clientY };
                onPointerDown(event);
              }}
              onClick={onClick}
            >
              <Rows scale={scale} />
              <div className={styles.rulerWindow} style={{ width, height: ROLL_HEIGHT }}>
                <div className={styles.shifted} style={{ left: -startPx }}>
                  <TimeLines pxPerBeat={pxPerBeat} window={songView} />
                </div>
              </div>
              {shown.map((note) => {
                const x = (note.start - clip.offset) * pxPerBeat;
                const near = x + note.length * pxPerBeat >= view.from && x <= view.to;
                return near || noteIds.has(note.id) ? (
                  <NoteView
                    key={note.id}
                    note={note}
                    x={x}
                    // It is not heard past the end of its clip, so it is not drawn there.
                    width={Math.min(note.length * pxPerBeat, width - x)}
                    at={clip.start + note.start - clip.offset}
                    chosen={noteIds.has(note.id)}
                    outside={!inScale(note.midi, scale)}
                  />
                ) : null;
              })}
              <NewNotes trackId={track.id} from={clip.start} pxPerBeat={pxPerBeat} />
              <div ref={line} className={styles.playhead} aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>

      {keyboardOpen && (
        <RollKeyboard home={homeKey(track)} letters={desk} onFirst={showFirst} onKey={follow} />
      )}
    </section>
  );
}

interface NewNotesProps {
  trackId: string;
  /** Where the clip begins, in beats from the start of the song. */
  from: number;
  pxPerBeat: number;
}

/** The notes of a recording that is going on, drawn straight to the page. When it ends they are in the clip. */
function NewNotes({ trackId, from, pxPerBeat }: NewNotesProps) {
  const layer = useRef<HTMLDivElement>(null);
  const draw = useCallback(() => {
    const into = layer.current;
    if (!into) return;
    const notes = useTracks.getState().readNewNotes(trackId);
    while (into.childElementCount > notes.length) into.lastElementChild?.remove();
    notes.forEach((note, n) => {
      const bar = into.children[n] ?? into.appendChild(document.createElement('span'));
      if (!(bar instanceof HTMLElement)) return;
      const left = `${((note.start - from) * pxPerBeat).toFixed(1)}px`;
      const top = `${pitchTop(note.midi)}px`;
      const width = `${Math.max(6, note.length * pxPerBeat - 1).toFixed(1)}px`;
      if (bar.style.left !== left) bar.style.left = left;
      if (bar.style.top !== top) bar.style.top = top;
      if (bar.style.width !== width) bar.style.width = width;
    });
  }, [from, pxPerBeat, trackId]);
  usePlayhead(draw);
  return (
    <div
      ref={layer}
      className={styles.new}
      style={{ '--row': `${PITCH_HEIGHT - 1}px` } as CSSProperties}
      aria-hidden="true"
    />
  );
}

interface NoteViewProps {
  note: Note;
  x: number;
  width: number;
  /** Where it sounds, in beats from the start of the song. */
  at: number;
  chosen: boolean;
  outside: boolean;
}

const NoteView = memo(function NoteView({ note, x, width, at, chosen, outside }: NoteViewProps) {
  const name = `${spokenName(note.midi)}, ${spokenPosition(at)}, ${spokenLength(note.length)}`;
  return (
    <button
      type="button"
      className={styles.note}
      data-note-id={note.id}
      data-outside={outside}
      aria-pressed={chosen}
      aria-label={outside ? `${name}, outside the scale` : name}
      style={
        {
          left: x,
          top: pitchTop(note.midi),
          width: Math.max(6, width - 1),
          height: PITCH_HEIGHT - 1,
          '--force': 0.35 + 0.65 * note.velocity,
        } as CSSProperties
      }
    >
      <span className={styles.end} data-part="end" />
    </button>
  );
});

/** A band for every pitch: darker where the scale does not go, or, without one, for the black keys. */
const Rows = memo(function Rows({ scale }: { scale: Scale | null }) {
  return PITCHES.map((midi) => (
    <div
      key={midi}
      className={styles.row}
      data-dark={scale ? !inScale(midi, scale) : isBlackKey(midi)}
      data-c={midi % 12 === (scale?.root ?? 0)}
      style={{ top: pitchTop(midi), height: PITCH_HEIGHT }}
    />
  ));
});

/** The piano on its side, down the left. A press sounds the key, and sliding plays along. */
const SideKeys = memo(function SideKeys({ scale }: { scale: Scale | null }) {
  const playNote = useTracks((state) => state.playNote);
  const releaseNote = useTracks((state) => state.releaseNote);
  const held = useRef<number | null>(null);

  const letGo = useCallback(() => {
    if (held.current !== null) releaseNote(held.current);
    held.current = null;
  }, [releaseNote]);
  useEffect(() => letGo, [letGo]);

  const play = (event: PointerEvent<HTMLDivElement>) => {
    const midi = pitchAt(event.clientY - event.currentTarget.getBoundingClientRect().top);
    if (midi === held.current) return;
    letGo();
    playNote(midi);
    held.current = midi;
  };

  return (
    // The keyboard below and the notes themselves are there for those who do not use a pointer.
    <div
      className={styles.side}
      aria-hidden="true"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        play(event);
      }}
      onPointerMove={(event) => {
        if (held.current !== null && event.isPrimary) play(event);
      }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
    >
      {PITCHES.map((midi) => (
        <span
          key={midi}
          className={styles.sideKey}
          data-black={isBlackKey(midi)}
          style={{ top: pitchTop(midi), height: PITCH_HEIGHT }}
        >
          {midi % 12 === (scale?.root ?? 0) || midi % 12 === 0 ? noteName(midi) : ''}
        </span>
      ))}
    </div>
  );
});
