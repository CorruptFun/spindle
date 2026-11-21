import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ModeDefinition } from '@/config/modes';
import { KEYS_VOICES, PIANO_MODES } from '@/config/piano';
import { midiSupported } from '@/controllers';
import { useBooth } from '@/state/booth';
import { onOutsideKey, usePiano } from '@/state/piano';
import {
  findLesson,
  fingerFor,
  keyboardWindow,
  LESSONS,
  lessonFitsOctaves,
  noteName,
  octavesThatFit,
  PLAY_LESSONS,
  SHIFT_LIMIT,
  stepBeats,
  timelineOf,
  typingBase,
  upcomingNotes,
  waitingNotes,
  type LessonNote,
} from '@/piano';
import { Keyboard, type KeyboardHandle, type LitKey } from '@/ui/piano/Keyboard';
import { keyCapsFrom } from '@/ui/piano/keys';
import { LessonSheet } from '@/ui/piano/LessonSheet';
import { NoteLane } from '@/ui/piano/NoteLane';
import { PianoBar } from '@/ui/piano/PianoBar';
import { LessonStrip, SongTiles, SoundTiles } from '@/ui/piano/Shelf';
import { usePianoKeys } from '@/ui/piano/use-piano-keys';
import styles from './Piano.module.css';
import { useIsDesktop } from './use-desktop';

/** In Play mode a finished song starts again by itself after this long: there is no button to find. */
const PLAY_AGAIN_AFTER_MS = 2800;
/** The app goes on showing the tune for this long after its last note, so the last key is seen to come up. */
const LISTEN_TAIL_SEC = 0.4;

const NO_KEYS: readonly LitKey[] = [];
const NO_NOTES: readonly LessonNote[] = [];
/** Whether this browser can listen to MIDI keyboards at all. It cannot change while the app runs. */
const CAN_MIDI = midiSupported();

const MIDI_REFUSED =
  'The browser did not allow MIDI keyboards. Allow MIDI for this site in the browser settings, then press MIDI again.';
const MIDI_NOTHING_YET = 'No MIDI keyboard found yet. Plug one in and it will work straight away.';

/**
 * The Piano room: a keyboard to play, and lessons that light the keys one
 * after another and wait for each to be pressed. The same keyboard takes
 * fingers, a computer keyboard and a MIDI keyboard.
 */
export function Piano({ mode }: { mode: ModeDefinition }) {
  const features = PIANO_MODES[mode.id];
  const desktop = useIsDesktop();
  const engine = useBooth((state) => state.engine);
  const engineFailed = useBooth((state) => state.engineFailed);
  const notify = useBooth((state) => state.notify);

  const voice = usePiano((state) => state.voice);
  const sustain = usePiano((state) => state.sustain);
  const noteNames = usePiano((state) => state.noteNames);
  const shift = usePiano((state) => state.shift);
  const stars = usePiano((state) => state.stars);
  const lessonId = usePiano((state) => state.lessonId);
  const follow = usePiano((state) => state.follow);
  const listenStart = usePiano((state) => state.listenStart);
  const finished = usePiano((state) => state.finished);
  const midi = usePiano((state) => state.midi);
  const midiDevices = usePiano((state) => state.midiDevices);

  const keyDown = usePiano((state) => state.keyDown);
  const keyUp = usePiano((state) => state.keyUp);
  const pickLesson = usePiano((state) => state.pickLesson);
  const restart = usePiano((state) => state.restart);
  const toggleListen = usePiano((state) => state.toggleListen);
  const endListen = usePiano((state) => state.endListen);
  const setVoice = usePiano((state) => state.setVoice);
  const toggleSustain = usePiano((state) => state.toggleSustain);
  const toggleNoteNames = usePiano((state) => state.toggleNoteNames);
  const shiftOctave = usePiano((state) => state.shiftOctave);
  const toggleMidi = usePiano((state) => state.toggleMidi);
  const dropSustain = usePiano((state) => state.dropSustain);

  const [sheetOpen, setSheetOpen] = useState(false);
  const keys = useRef<KeyboardHandle>(null);

  // How wide the keyboard is decides how many octaves it shows. null until it has been measured.
  const keysBox = useRef<HTMLDivElement>(null);
  const [keysWidth, setKeysWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    const box = keysBox.current;
    if (!box) return;
    setKeysWidth(box.clientWidth);
    const observer = new ResizeObserver(() => setKeysWidth(box.clientWidth));
    observer.observe(box);
    return () => observer.disconnect();
  }, [engineFailed]);

  const octaves = octavesThatFit(keysWidth ?? 0, features.octaves);
  const picked = findLesson(lessonId);

  // What there is to learn here: the children's songs or everything, less what needs more
  // keys than this screen shows.
  const offered = useMemo(
    () =>
      (features.lessons === 'tiles' ? PLAY_LESSONS : LESSONS).filter((lesson) =>
        lessonFitsOctaves(lesson, octaves),
      ),
    [features.lessons, octaves],
  );
  const lesson = picked && offered.includes(picked) ? picked : null;

  // A lesson this mode or this screen cannot show is put away, so its keys are not lit off screen.
  useEffect(() => {
    if (keysWidth !== null && picked && !lesson) pickLesson(null);
  }, [keysWidth, picked, lesson, pickLesson]);

  // Sustain must never stay on in a mode that shows no switch for it.
  useEffect(() => {
    if (!features.sustain) dropSustain();
  }, [features.sustain, dropSustain]);

  const range = useMemo(
    () => keyboardWindow(octaves, features.octaveShift ? shift : 0, lesson),
    [octaves, features.octaveShift, shift, lesson],
  );

  const listening = listenStart !== null;
  const lit = useMemo(
    () =>
      !lesson || !follow || listening
        ? NO_KEYS
        : waitingNotes(lesson, follow).map((note) => ({
            midi: note.midi,
            hand: note.hand,
            finger: features.fingers ? fingerFor(lesson, note) : null,
          })),
    [lesson, follow, listening, features.fingers],
  );
  const upcoming = useMemo(
    () =>
      features.upcoming && lesson && follow && !listening
        ? upcomingNotes(lesson, follow)
        : NO_NOTES,
    [features.upcoming, lesson, follow, listening],
  );

  // Only a desk-sized screen is likely to have a keyboard in front of it.
  const base = typingBase(range);
  const keyCaps = useMemo(
    () => (desktop ? keyCapsFrom(base, range.low, range.high) : undefined),
    [desktop, base, range],
  );

  // A key played on a MIDI keyboard goes down on screen too.
  useEffect(() => onOutsideKey((midiKey, down) => keys.current?.setDown(midiKey, down)), []);

  usePianoKeys(!engineFailed, {
    features: { listen: lesson !== null, octaveShift: features.octaveShift },
    base,
    onNoteDown: (midiKey) => {
      keys.current?.setDown(midiKey, true);
      keyDown(midiKey);
    },
    onNoteUp: (midiKey) => {
      keys.current?.setDown(midiKey, false);
      keyUp(midiKey);
    },
    onListen: toggleListen,
    onOctave: shiftOctave,
  });

  /** Seconds into the tune the app is playing, as it is heard: the speakers run a little behind the clock. */
  const heardSec = useCallback((): number => {
    if (!engine || listenStart === null) return 0;
    const lag = engine.context.outputLatency || 0;
    return engine.context.currentTime - lag - listenStart;
  }, [engine, listenStart]);

  // While the app plays the tune, its keys go down and come up on screen in time with the sound.
  useEffect(() => {
    if (listenStart === null || !lesson || !engine) return;
    const { notes, totalSec } = timelineOf(lesson, lesson.bpm);
    const board = keys.current;
    let next = 0;
    const down: { midi: number; until: number }[] = [];
    let frame = 0;

    const tick = () => {
      const now = heardSec();
      for (let note = notes[next]; note && note.atSec <= now; note = notes[next]) {
        board?.setDown(note.midi, true, note.hand);
        down.push({ midi: note.midi, until: note.atSec + note.holdSec });
        next += 1;
      }
      for (let index = down.length - 1; index >= 0; index -= 1) {
        const held = down[index]!;
        if (held.until > now) continue;
        // The same key may already be down again for a later note: that one keeps it down.
        if (!down.some((other) => other !== held && other.midi === held.midi)) {
          board?.setDown(held.midi, false);
        }
        down.splice(index, 1);
      }
      if (now >= totalSec + LISTEN_TAIL_SEC) {
        endListen();
        return;
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      board?.releaseAll();
    };
  }, [listenStart, lesson, engine, heardSec, endListen]);

  // A finished lesson: light runs up the keys. In Play mode the song then starts again by itself.
  useEffect(() => {
    if (!finished) return;
    keys.current?.sweep();
    if (features.stars) return;
    const timer = window.setTimeout(restart, PLAY_AGAIN_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [finished, features.stars, restart]);

  const starts = useMemo(() => (lesson ? stepBeats(lesson) : []), [lesson]);
  const waitingBeat = follow ? (starts[follow.step] ?? starts[starts.length - 1] ?? 0) : 0;
  const liveBeat = useMemo(
    () => (listening && lesson ? () => (heardSec() * lesson.bpm) / 60 : null),
    [listening, lesson, heardSec],
  );

  const chooseFromSheet = useCallback(
    (id: string | null) => {
      pickLesson(id);
      setSheetOpen(false);
    },
    [pickLesson],
  );

  // The switch was pressed: say so if the browser said no, or if there is nothing plugged in yet.
  const pressMidi = useCallback(() => {
    void toggleMidi().then(() => {
      const now = usePiano.getState();
      if (now.midi === 'refused') notify(MIDI_REFUSED);
      else if (now.midi === 'on' && now.midiDevices.length === 0) notify(MIDI_NOTHING_YET);
    });
  }, [toggleMidi, notify]);

  if (engineFailed) {
    return (
      <section className={styles.unavailable} role="alert">
        <h2>The Piano cannot start in this browser</h2>
        <p>Try a current version of Chrome, Edge, Safari or Firefox.</p>
      </section>
    );
  }

  return (
    <section
      className={styles.piano}
      data-mode={mode.id}
      data-lesson={lesson !== null}
      aria-label="Piano"
    >
      <div className={styles.shelf}>
        <SoundTiles
          voices={KEYS_VOICES}
          active={voice}
          showNames={features.names}
          onPick={setVoice}
        />
        {features.lessons === 'tiles' ? (
          <SongTiles songs={offered} active={lesson?.id ?? null} onPick={pickLesson} />
        ) : (
          <LessonStrip
            lesson={lesson}
            best={lesson ? (stars[lesson.id] ?? 0) : 0}
            onChoose={() => setSheetOpen(true)}
          />
        )}
      </div>

      <div className={styles.bar}>
        <PianoBar
          hasLesson={lesson !== null}
          listening={listening}
          earned={finished?.stars ?? null}
          showStars={features.stars}
          showLabels={features.names}
          showSustain={features.sustain}
          sustain={sustain}
          showNoteNames={features.noteNames}
          noteNames={noteNames}
          showOctave={features.octaveShift}
          lowKey={noteName(range.low)}
          canGoDown={shift > -SHIFT_LIMIT}
          canGoUp={shift < SHIFT_LIMIT}
          showMidi={features.midi && CAN_MIDI}
          midiOn={midi === 'on'}
          midiBusy={midi === 'asking'}
          midiDevices={midiDevices.length}
          onToggleListen={toggleListen}
          onRestart={restart}
          onToggleSustain={toggleSustain}
          onToggleNoteNames={toggleNoteNames}
          onOctave={shiftOctave}
          onToggleMidi={pressMidi}
        />
      </div>

      <div className={styles.stage}>
        {lesson && (
          <div className={styles.lane}>
            <NoteLane range={range} lesson={lesson} target={waitingBeat} readLive={liveBeat} />
          </div>
        )}
        <div className={styles.keys} ref={keysBox}>
          <Keyboard
            ref={keys}
            range={range}
            lit={lit}
            upcoming={upcoming}
            showNames={features.noteNames && noteNames}
            keyCaps={keyCaps}
            onDown={keyDown}
            onUp={keyUp}
          />
        </div>
      </div>

      {features.lessons === 'list' && (
        <LessonSheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          lessons={offered}
          someLeftOut={offered.length < LESSONS.length}
          active={lesson?.id ?? null}
          stars={stars}
          onPick={chooseFromSheet}
        />
      )}
    </section>
  );
}
