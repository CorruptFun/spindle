import type { ReactNode } from 'react';
import { Mark } from '@/ui/components/TrackGlyph';
import { PianoMark } from './LessonGlyph';
import styles from './PianoBar.module.css';
import { Stars } from './Shelf';

interface PianoBarProps {
  /** There is a lesson to hear and to start again. */
  hasLesson: boolean;
  /** The app is playing the lesson. */
  listening: boolean;
  /** Stars for the lesson just finished, or null. Shown only where the mode keeps score. */
  earned: number | null;
  showStars: boolean;
  /** The printed names above the caps. Play mode manages without. */
  showLabels: boolean;

  showSustain: boolean;
  sustain: boolean;
  showNoteNames: boolean;
  noteNames: boolean;
  showOctave: boolean;
  /** The name of the lowest key on screen, for the window between minus and plus. */
  lowKey: string;
  canGoDown: boolean;
  canGoUp: boolean;
  /** The MIDI switch, where the mode shows it and the browser can do it. */
  showMidi: boolean;
  midiOn: boolean;
  midiBusy: boolean;
  /** How many MIDI keyboards are being listened to. */
  midiDevices: number;

  onToggleListen: () => void;
  onRestart: () => void;
  onToggleSustain: () => void;
  onToggleNoteNames: () => void;
  onOctave: (by: -1 | 1) => void;
  onToggleMidi: () => void;
}

/**
 * The Piano room's controls: hear the lesson, start it again, and for the
 * older hands the stars, sustain, the letters on the keys, the octave and a
 * MIDI keyboard. Anything a mode does not show is not rendered at all, so in
 * Play mode this is two buttons.
 */
export function PianoBar({
  hasLesson,
  listening,
  earned,
  showStars,
  showLabels,
  showSustain,
  sustain,
  showNoteNames,
  noteNames,
  showOctave,
  lowKey,
  canGoDown,
  canGoUp,
  showMidi,
  midiOn,
  midiBusy,
  midiDevices,
  onToggleListen,
  onRestart,
  onToggleSustain,
  onToggleNoteNames,
  onOctave,
  onToggleMidi,
}: PianoBarProps) {
  const options = showSustain || showNoteNames || showOctave || showMidi;

  return (
    <div className={styles.bar} role="group" aria-label="Piano controls" data-labels={showLabels}>
      <div className={styles.buttons}>
        <button
          type="button"
          className={styles.play}
          aria-pressed={listening}
          aria-disabled={!hasLesson}
          aria-label="Hear the lesson"
          onClick={() => {
            if (hasLesson) onToggleListen();
          }}
        >
          {/* Drawn like the Studio's play button. Stop, not pause: the tune starts again from the top. */}
          <svg viewBox="0 0 24 24" aria-hidden="true">
            {listening ? (
              <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />
            ) : (
              <path d="M8.5 5.6v12.8a.6.6 0 0 0 .92.5l9.9-6.4a.6.6 0 0 0 0-1L9.42 5.1a.6.6 0 0 0-.92.5Z" />
            )}
          </svg>
        </button>

        <Cap
          name="Again"
          label="Start the lesson again"
          enabled={hasLesson}
          showLabel={showLabels}
          onPress={onRestart}
        >
          <Mark name="start" />
        </Cap>
      </div>

      {showStars && hasLesson && (
        <div
          className={styles.score}
          role="img"
          aria-label={earned === null ? 'No stars yet' : `${earned} of 3 stars`}
        >
          <Stars earned={earned ?? 0} />
        </div>
      )}

      {options && (
        <div className={styles.caps}>
          {showSustain && (
            <Cap
              name="Hold"
              label="Sustain: notes ring on after the key is let go"
              enabled
              pressed={sustain}
              showLabel={showLabels}
              onPress={onToggleSustain}
            >
              <PianoMark name="pedal" />
            </Cap>
          )}

          {showNoteNames && (
            <Cap
              name="Names"
              label="Letters on the keys"
              enabled
              pressed={noteNames}
              showLabel={showLabels}
              text
              onPress={onToggleNoteNames}
            >
              ABC
            </Cap>
          )}

          {showOctave && (
            <div className={styles.control}>
              {showLabels && (
                <span className={styles.label} aria-hidden="true">
                  Octave
                </span>
              )}
              <div className={styles.octave} role="group" aria-label="Octave">
                <button
                  type="button"
                  className={styles.tool}
                  aria-label="Lower keys"
                  aria-disabled={!canGoDown}
                  onClick={() => {
                    if (canGoDown) onOctave(-1);
                  }}
                >
                  <span className={styles.mark} aria-hidden="true">
                    <Mark name="minus" />
                  </span>
                </button>
                <span className={styles.readout} aria-live="polite" aria-label={`From ${lowKey}`}>
                  {lowKey}
                </span>
                <button
                  type="button"
                  className={styles.tool}
                  aria-label="Higher keys"
                  aria-disabled={!canGoUp}
                  onClick={() => {
                    if (canGoUp) onOctave(1);
                  }}
                >
                  <span className={styles.mark} aria-hidden="true">
                    <Mark name="add" />
                  </span>
                </button>
              </div>
            </div>
          )}

          {showMidi && (
            <Cap
              name="MIDI"
              label={
                midiOn
                  ? `MIDI keyboards: ${midiDevices} connected. Stop listening`
                  : 'Listen for a MIDI keyboard'
              }
              enabled={!midiBusy}
              pressed={midiOn}
              showLabel={showLabels}
              badge={midiOn ? midiDevices : undefined}
              onPress={onToggleMidi}
            >
              <PianoMark name="plug" />
            </Cap>
          )}
        </div>
      )}
    </div>
  );
}

interface CapProps {
  /** Printed above the button, as on hardware. */
  name: string;
  label: string;
  /** With nothing to do the cap stays in place, faded, and does nothing. */
  enabled: boolean;
  /** Lit, for a switch that is on. Left out for a cap that is not a switch. */
  pressed?: boolean;
  showLabel: boolean;
  /** A small count at the corner of the cap. */
  badge?: number;
  /** What is on the cap is a few letters, not a drawn mark. */
  text?: boolean;
  onPress: () => void;
  children: ReactNode;
}

/** A round cap under its printed name: the Studio's loop tools, in this room. */
function Cap({
  name,
  label,
  enabled,
  pressed,
  showLabel,
  badge,
  text = false,
  onPress,
  children,
}: CapProps) {
  return (
    <div className={styles.control}>
      {showLabel && (
        <span className={styles.label} aria-hidden="true">
          {name}
        </span>
      )}
      <button
        type="button"
        className={styles.tool}
        aria-disabled={!enabled}
        aria-pressed={pressed}
        aria-label={label}
        onClick={() => {
          if (enabled) onPress();
        }}
      >
        <span className={text ? styles.letters : styles.mark} aria-hidden="true">
          {children}
        </span>
        {badge !== undefined && (
          <span className={styles.badge} aria-hidden="true">
            {badge}
          </span>
        )}
      </button>
    </div>
  );
}
