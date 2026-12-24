import { useEffect, useLayoutEffect, useRef } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { MAX_BPM, MAX_SWING, MIN_BPM } from '@/engine/sequencer/types';
import { useStudio } from '@/state/studio';
import { Mark, type MarkName } from '@/ui/components/TrackGlyph';
import { describeSwing, nudgeTempo, tempoForKey } from './tempo';
import styles from './TransportBar.module.css';

interface TransportBarProps {
  playing: boolean;
  recording: boolean;
  bpm: number;
  /** 0..MAX_SWING. */
  swing: number;
  /** Which extras this skill mode shows. */
  showRecord: boolean;
  showTempo: boolean;
  showSwing: boolean;
  /** Undo, Redo, Clear and Reset. */
  showLoopTools: boolean;
  /** There is a change to take back. */
  canUndo: boolean;
  /** The current loop has something in it. */
  canClear: boolean;
  /** The current loop differs from the one it shipped with, so Reset has something to do. */
  canReset: boolean;
  onTogglePlay: () => void;
  onToggleRecord: () => void;
  onTempoChange: (bpm: number) => void;
  onSwingChange: (swing: number) => void;
  onUndo: () => void;
  onClear: () => void;
  onReset: () => void;
}

/**
 * The Studio's transport: play and stop, and for the older hands record,
 * tempo, swing and the loop tools (undo, redo, clear, reset). Anything a
 * mode does not show is not rendered at all, so in Play mode this is one big
 * button.
 */
export function TransportBar({
  playing,
  recording,
  bpm,
  swing,
  showRecord,
  showTempo,
  showSwing,
  showLoopTools,
  canUndo,
  canClear,
  canReset,
  onTogglePlay,
  onToggleRecord,
  onTempoChange,
  onSwingChange,
  onUndo,
  onClear,
  onReset,
}: TransportBarProps) {
  return (
    <div className={styles.bar} data-tools={showLoopTools} role="group" aria-label="Transport">
      <div className={styles.buttons}>
        <button
          type="button"
          className={styles.play}
          aria-pressed={playing}
          aria-label="Play the loop"
          onClick={onTogglePlay}
        >
          {/* Drawn like the decks' play button. Stop, not pause: the loop starts again from the top. */}
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {playing ? (
              <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />
            ) : (
              <path d="M8.5 5.6v12.8a.6.6 0 0 0 .92.5l9.9-6.4a.6.6 0 0 0 0-1L9.42 5.1a.6.6 0 0 0-.92.5Z" />
            )}
          </svg>
        </button>

        {showRecord && (
          <button
            type="button"
            className={styles.record}
            aria-pressed={recording}
            aria-label="Record"
            onClick={onToggleRecord}
          >
            <span className={styles.mark} aria-hidden="true">
              <Mark name="record" />
            </span>
          </button>
        )}
      </div>

      {showTempo && <Tempo bpm={bpm} onChange={onTempoChange} />}

      {showSwing && (
        <label className={styles.control}>
          <span className={styles.label}>Swing</span>
          <input
            className={styles.swing}
            type="range"
            min={0}
            max={MAX_SWING}
            step={0.01}
            value={swing}
            aria-valuetext={describeSwing(swing)}
            onChange={(event) => onSwingChange(event.currentTarget.valueAsNumber)}
            onDoubleClick={() => onSwingChange(0)}
          />
        </label>
      )}

      {showLoopTools && (
        <div className={styles.caps}>
          <div className={styles.tools}>
            <LoopTool
              mark="undo"
              name="Undo"
              label="Undo the last change to the beat"
              enabled={canUndo}
              onPress={onUndo}
            />
            <Redo />
            <LoopTool
              mark="clear"
              name="Clear"
              label="Clear the loop"
              enabled={canClear}
              onPress={onClear}
            />
          </div>
          <div className={styles.last}>
            <LoopTool
              mark="reset"
              name="Reset"
              label="Reset the loop to how it came"
              enabled={canReset}
              onPress={onReset}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** It asks the beat itself: the layouts know of Undo alone. */
function Redo() {
  const canRedo = useStudio((state) => state.canRedo);
  const redo = useStudio((state) => state.redoLoop);
  return (
    <LoopTool
      mark="redo"
      name="Redo"
      label="Redo what was undone"
      enabled={canRedo}
      onPress={redo}
    />
  );
}

interface LoopToolProps {
  mark: MarkName;
  /** Printed above the button, as on hardware. */
  name: string;
  label: string;
  /** With nothing to do the cap stays in place, faded, and does nothing. */
  enabled: boolean;
  onPress: () => void;
}

/** One of the loop tools: a round cap under its printed name. */
function LoopTool({ mark, name, label, enabled, onPress }: LoopToolProps) {
  return (
    <div className={styles.control}>
      <span className={styles.label} aria-hidden="true">
        {name}
      </span>
      <button
        type="button"
        className={styles.tool}
        aria-disabled={!enabled}
        aria-label={label}
        onClick={() => {
          if (enabled) onPress();
        }}
      >
        <span className={styles.mark} aria-hidden="true">
          <Mark name={mark} />
        </span>
      </button>
    </div>
  );
}

/** A held minus or plus waits this long before it starts to repeat, like a key on a keyboard. */
const REPEAT_DELAY_MS = 420;
const REPEAT_EVERY_MS = 70;
/** After this many repeats a held button moves in round fives. */
const REPEATS_BEFORE_COARSE = 12;

interface TempoProps {
  bpm: number;
  onChange: (bpm: number) => void;
}

/**
 * Tempo: a readout in whole beats per minute between minus and plus. The
 * buttons step once on the press and repeat while held, speeding up to round
 * fives; a finger's single step waits until it is lifted, for it may be there to
 * push the line along. The readout is a spin button, so arrows, Page Up/Down, Home and End
 * work on it from the keyboard.
 */
function Tempo({ bpm, onChange }: TempoProps) {
  const bpmRef = useRef(bpm);
  const onChangeRef = useRef(onChange);
  /** The tempo last asked for, so a fast repeat does not have to wait for the parent to re-render. */
  const asked = useRef(bpm);
  const timer = useRef(0);
  /** What a finger that is lifted without having held on will do. */
  const tapped = useRef<-1 | 1 | null>(null);
  const shown = Math.round(bpm);

  useLayoutEffect(() => {
    bpmRef.current = bpm;
    asked.current = bpm;
    onChangeRef.current = onChange;
  }, [bpm, onChange]);

  const stopRepeat = () => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    tapped.current = null;
  };

  useEffect(() => stopRepeat, []);

  const step = (direction: -1 | 1, coarse: boolean) => {
    const next = nudgeTempo(asked.current, direction, coarse);
    if (next === Math.round(asked.current)) return false;
    asked.current = next;
    onChangeRef.current(next);
    return true;
  };

  const startRepeat = (direction: -1 | 1, event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    stopRepeat();
    asked.current = bpmRef.current;
    if (event.pointerType === 'touch') tapped.current = direction;
    else step(direction, false);
    let repeats = 0;
    const again = () => {
      tapped.current = null;
      repeats += 1;
      const moved = step(direction, repeats > REPEATS_BEFORE_COARSE);
      timer.current = moved ? window.setTimeout(again, REPEAT_EVERY_MS) : 0;
    };
    timer.current = window.setTimeout(again, REPEAT_DELAY_MS);
  };

  const release = () => {
    if (tapped.current !== null) step(tapped.current, false);
    stopRepeat();
  };

  // Keyboard and assistive technology press the button without a pointer: one step per press.
  const onClick = (direction: -1 | 1, event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail !== 0) return;
    asked.current = bpmRef.current;
    step(direction, false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = tempoForKey(bpm, event.key);
    if (next === null) return;
    event.preventDefault();
    if (next !== shown) onChange(next);
  };

  const pressHandlers = (direction: -1 | 1) => ({
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => startRepeat(direction, event),
    onPointerUp: release,
    onPointerCancel: stopRepeat,
    onLostPointerCapture: stopRepeat,
    onClick: (event: MouseEvent<HTMLButtonElement>) => onClick(direction, event),
    onContextMenu: (event: MouseEvent<HTMLButtonElement>) => event.preventDefault(),
  });

  return (
    <div className={styles.control}>
      <span className={styles.label} aria-hidden="true">
        Tempo
      </span>
      <div className={styles.tempo}>
        <button
          type="button"
          className={styles.nudge}
          aria-label="Slower"
          aria-disabled={shown <= MIN_BPM}
          {...pressHandlers(-1)}
        >
          <span className={styles.mark} aria-hidden="true">
            <Mark name="minus" />
          </span>
        </button>
        <div
          className={styles.readout}
          role="spinbutton"
          tabIndex={0}
          aria-label="Tempo"
          aria-valuemin={MIN_BPM}
          aria-valuemax={MAX_BPM}
          aria-valuenow={shown}
          aria-valuetext={`${shown} beats per minute`}
          onKeyDown={onKeyDown}
        >
          <span className={styles.number}>{shown}</span>
          <span className={styles.unit} aria-hidden="true">
            BPM
          </span>
        </div>
        <button
          type="button"
          className={styles.nudge}
          aria-label="Faster"
          aria-disabled={shown >= MAX_BPM}
          {...pressHandlers(1)}
        >
          <span className={styles.mark} aria-hidden="true">
            <Mark name="add" />
          </span>
        </button>
      </div>
    </div>
  );
}
