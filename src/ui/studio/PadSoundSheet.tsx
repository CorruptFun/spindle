import { useEffect, useId, useRef, useState } from 'react';
import { formatClock } from '@/lib/format-time';
import { usePads } from '@/state/pads';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { MAX_PAD_NAME, MAX_PAD_SEC } from '@/studio/pads';
import { takeSeconds } from '@/studio/tracks/types';
import type { OwnPad } from '@/studio/types';
import { LevelMeter } from '@/ui/components/LevelMeter';
import { Sheet } from '@/ui/components/Sheet';
import { familyStyle } from '@/ui/theme/family-colors';
import { PadChoice } from './PadChoice';
import styles from './PadSoundSheet.module.css';
import { PadTrimmer } from './PadTrimmer';
import { Cap, WordButton } from './tracks/controls';
import { NameField } from './tracks/NameField';
import sheet from './tracks/sheets.module.css';
import { SheetNotice } from './tracks/SheetNotice';
import { Slide } from './tracks/Slide';
import { useNamedPads } from './use-named-pads';

interface PadSoundSheetProps {
  open: boolean;
  onClose: () => void;
}

/** What each pad sounds like: the kit's sound, or one of the person's own. */
export function PadSoundSheet({ open, onClose }: PadSoundSheetProps) {
  return (
    <Sheet open={open} onClose={onClose} heading="Sounds">
      <PadSounds />
    </Sheet>
  );
}

function PadSounds() {
  const [pad, setPad] = useState(() => useStudio.getState().selectedPad);
  const own = useStudio((state) => state.project.pads?.[pad] ?? null);
  const pads = useNamedPads();
  const recordingPad = usePads((state) => state.recordingPad);
  const busyPad = usePads((state) => state.busyPad);
  const hearPad = usePads((state) => state.hearPad);
  const free = recordingPad === null && busyPad === null;

  // With the sheet gone there is nothing left on screen that stops them.
  useEffect(
    () => () => {
      void usePads.getState().stopRecordingPad();
      const { auditioning, auditionTake } = useTracks.getState();
      if (auditioning) auditionTake(auditioning);
    },
    [],
  );

  const shown = pads[pad];
  if (!shown) return null;
  return (
    <div className={sheet.stack} style={familyStyle(shown.family)}>
      <SheetNotice />
      <PadChoice
        label="Pad"
        chosen={pad}
        enabled={free}
        onChoose={(next) => {
          setPad(next);
          void hearPad(next);
        }}
      />
      <SoundSources key={`from-${pad}`} pad={pad} isOwn={own !== null} />
      {own && (
        <div className={styles.own} data-away={recordingPad !== null} inert={recordingPad !== null}>
          <OwnSound key={`${pad}-${own.takeId}`} pad={pad} own={own} />
        </div>
      )}
    </div>
  );
}

/** Where a sound can come from. */
function SoundSources({ pad, isOwn }: { pad: number; isOwn: boolean }) {
  const recordingPad = usePads((state) => state.recordingPad);
  const busyPad = usePads((state) => state.busyPad);
  const recordPad = usePads((state) => state.recordPad);
  const stopRecordingPad = usePads((state) => state.stopRecordingPad);
  const importPad = usePads((state) => state.importPad);
  const clearPad = usePads((state) => state.clearPad);
  const hasTakes = useTracks((state) => state.song.takes.length > 0);
  const [listing, setListing] = useState(false);
  /** Undo does not reach the pads, so this is asked first. */
  const [clearing, setClearing] = useState(false);
  const recording = recordingPad !== null;
  const free = !recording && busyPad === null;

  return (
    <div className={styles.sources}>
      <button
        type="button"
        className={styles.record}
        aria-pressed={recording}
        aria-disabled={busyPad !== null}
        onClick={() => {
          if (recording) void stopRecordingPad();
          else if (free) {
            setListing(false);
            void recordPad(pad);
          }
        }}
      >
        <span className={styles.lamp} aria-hidden="true" />
        {recording ? 'Stop' : 'Record'}
      </button>
      <div className={styles.others}>
        {recording && <Listening />}
        <div className={sheet.line} data-away={recording}>
          <WordButton enabled={free} onClick={() => void importPad(pad)}>
            From a file
          </WordButton>
          {hasTakes && (
            <WordButton enabled={free} aria-expanded={listing} onClick={() => setListing(!listing)}>
              From a recording
            </WordButton>
          )}
          {isOwn && (
            <WordButton
              enabled={free}
              onClick={() => {
                if (clearing) clearPad(pad);
                setClearing(!clearing);
              }}
              onBlur={() => setClearing(false)}
            >
              {clearing ? 'Take mine off' : 'Kit’s sound'}
            </WordButton>
          )}
        </div>
      </div>
      {busyPad !== null && (
        <p className={`${sheet.note} ${styles.wide}`} role="status">
          Reading the sound…
        </p>
      )}
      {listing && (
        <div className={styles.wide}>
          <Recordings pad={pad} onChosen={() => setListing(false)} />
        </div>
      )}
    </div>
  );
}

/** How loud the microphone hears it, and how long it has been. */
function Listening() {
  const readInputLevel = usePads((state) => state.readInputLevel);
  const readRecorded = usePads((state) => state.readRecorded);
  const count = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let frame = 0;
    let shown = '';
    const tick = () => {
      const seconds = readRecorded();
      const text =
        seconds > 0
          ? `${seconds.toFixed(1)} of ${MAX_PAD_SEC} seconds`
          : 'Waiting for the microphone';
      if (text !== shown && count.current) {
        shown = text;
        count.current.textContent = text;
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [readRecorded]);

  return (
    <div className={styles.listening}>
      <LevelMeter read={readInputLevel} label="Microphone level" orientation="horizontal" />
      <p ref={count} className={styles.count} />
    </div>
  );
}

/** The takes and files of the song, newest first. */
function Recordings({ pad, onChosen }: { pad: number; onChosen: () => void }) {
  const takes = useTracks((state) => state.song.takes);
  const auditioning = useTracks((state) => state.auditioning);
  const auditionTake = useTracks((state) => state.auditionTake);
  const padFromTake = usePads((state) => state.padFromTake);
  return (
    <ul className={sheet.rows} aria-label="Recordings">
      {[...takes].reverse().map((take) => (
        <li key={take.id} className={sheet.row}>
          <Cap
            icon={auditioning === take.id ? 'stop' : 'play'}
            label={`Play ${take.name}`}
            pressed={auditioning === take.id}
            onPress={() => {
              useStudio.getState().stop();
              auditionTake(take.id);
            }}
          />
          <button
            type="button"
            className={sheet.open}
            aria-label={`Put ${take.name} on the pad`}
            onClick={() => {
              if (auditioning) auditionTake(auditioning);
              onChosen();
              void padFromTake(pad, take.id, 0, takeSeconds(take));
            }}
          >
            <span className={sheet.title}>{take.name}</span>
            <span className={sheet.note}>{formatClock(takeSeconds(take))}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const sayPitch = (value: number): string => {
  if (value === 0) return 'As it is';
  const by = Math.abs(value);
  return `${by} ${by === 1 ? 'semitone' : 'semitones'} ${value > 0 ? 'up' : 'down'}`;
};
const sayPercent = (value: number): string => `${Math.round(value * 100)}%`;
const PITCH_RANGE = 12;

/** The person's own sound: which part of it plays, how high, how loud, and what it is called. */
function OwnSound({ pad, own }: { pad: number; own: OwnPad }) {
  const nameId = useId();
  const changePad = usePads((state) => state.changePad);
  const hearPad = usePads((state) => state.hearPad);
  const missing = usePads((state) => state.missing.has(pad));
  const peaks = useTracks((state) => state.peaks.get(own.takeId) ?? null);
  const hear = () => void hearPad(pad);

  return (
    <>
      {peaks && !missing ? (
        <PadTrimmer
          own={own}
          peaks={peaks}
          onChange={(stretch) => changePad(pad, stretch)}
          onHear={hear}
        />
      ) : (
        <p className={sheet.note} role="status">
          This sound is not there yet, or cannot be read from this device. Until then the pad has
          the kit’s sound.
        </p>
      )}
      <div className={styles.sliders}>
        <Slide
          label="Pitch"
          value={own.semitones}
          say={sayPitch}
          min={-PITCH_RANGE}
          max={PITCH_RANGE}
          step={1}
          middle={0}
          onChange={(semitones) => changePad(pad, { semitones })}
        />
        <Slide
          label="Level"
          value={own.level}
          say={sayPercent}
          onChange={(level) => changePad(pad, { level })}
        />
      </div>
      <div>
        <label className={sheet.label} htmlFor={nameId}>
          Name
        </label>
        <NameField
          id={nameId}
          name={own.name}
          maxLength={MAX_PAD_NAME}
          onRename={(name) => changePad(pad, { name })}
        />
      </div>
    </>
  );
}
