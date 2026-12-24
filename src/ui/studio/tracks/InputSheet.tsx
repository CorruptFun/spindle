import { useState } from 'react';
import type { ModeDefinition } from '@/config/modes';
import { useTracks } from '@/state/tracks';
import { LevelMeter } from '@/ui/components/LevelMeter';
import { Sheet } from '@/ui/components/Sheet';
import { WordButton } from './controls';
import { SheetNotice } from './SheetNotice';
import styles from './sheets.module.css';

interface InputSheetProps {
  mode: ModeDefinition;
  open: boolean;
  onClose: () => void;
}

/** What the microphone hears, hearing yourself, and landing recordings on the beat. */
export function InputSheet({ mode, open, onClose }: InputSheetProps) {
  return (
    <Sheet open={open} onClose={onClose} heading="Input">
      <Input mode={mode} />
    </Sheet>
  );
}

function Input({ mode }: { mode: ModeDefinition }) {
  const microphone = useTracks((state) => state.microphone);
  const readInputLevel = useTracks((state) => state.readInputLevel);
  const monitor = useTracks((state) => state.monitor);
  const setMonitor = useTracks((state) => state.setMonitor);
  const inputs = useTracks((state) => state.inputs);
  const inputId = useTracks((state) => state.inputId);
  const chooseInput = useTracks((state) => state.chooseInput);
  const recording = useTracks((state) => state.recording !== 'off');
  const open = microphone === 'open';

  return (
    <div className={styles.stack}>
      <SheetNotice />
      <div>
        <span className={styles.label}>Level</span>
        {open ? (
          <LevelMeter read={readInputLevel} label="Input level" orientation="horizontal" />
        ) : (
          <OpenMicrophone />
        )}
      </div>

      {mode.id === 'pro' && inputs.length > 1 && (
        <div>
          <label className={styles.label} htmlFor="input-choice">
            Record from
          </label>
          <select
            id="input-choice"
            className={styles.field}
            value={inputId}
            disabled={recording}
            onChange={(event) => chooseInput(event.currentTarget.value)}
          >
            <option value="">The browser’s choice</option>
            {inputs.map((input) => (
              <option key={input.id} value={input.id}>
                {input.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <button
          type="button"
          className={styles.switch}
          role="switch"
          aria-checked={monitor}
          aria-describedby="monitor-advice"
          onClick={() => setMonitor(!monitor)}
        >
          Hear yourself
          <span className={styles.slot} aria-hidden="true">
            <span className={styles.cap} />
          </span>
        </button>
        <p id="monitor-advice" className={styles.note}>
          Wear headphones, or the microphone picks up the speaker and howls.
        </p>
      </div>

      <Timing open={open} />
    </div>
  );
}

/** The microphone is only opened by arming a track, so that is what is offered here. */
function OpenMicrophone() {
  const asking = useTracks((state) => state.microphone === 'asking');
  const tracks = useTracks((state) => state.song.tracks);
  const selectedTrackId = useTracks((state) => state.selectedTrackId);
  const toggleArm = useTracks((state) => state.toggleArm);
  const addTrack = useTracks((state) => state.addTrack);
  const audio = tracks.filter((track) => track.kind === 'audio');
  const track = audio.find(({ id }) => id === selectedTrackId) ?? audio[0];

  return (
    <div className={`${styles.line} ${styles.between}`}>
      <p className={styles.note}>
        {asking ? 'Waiting for the browser’s question.' : 'The microphone is off.'}
      </p>
      {track ? (
        <WordButton enabled={!asking} onClick={() => toggleArm(track.id)}>
          Arm {track.name}
        </WordButton>
      ) : (
        <WordButton onClick={addTrack}>Add a track</WordButton>
      )}
    </div>
  );
}

function Timing({ open }: { open: boolean }) {
  const timingMs = useTracks((state) => state.timingMs);
  const reported = useTracks((state) => state.reportedTimingMs);
  const setTimingMs = useTracks((state) => state.setTimingMs);
  const checking = useTracks((state) => state.checkingTiming);
  const checkTiming = useTracks((state) => state.checkTiming);
  const recording = useTracks((state) => state.recording !== 'off');
  const [typed, setTyped] = useState<string | null>(null);
  const shown = timingMs ?? (open ? Math.round(reported) : null);

  const keep = () => {
    const ms = typed === null || typed.trim() === '' ? NaN : Number(typed);
    if (Number.isFinite(ms)) setTimingMs(Math.round(ms));
    setTyped(null);
  };

  return (
    <div>
      <label className={styles.label} htmlFor="timing">
        Timing
      </label>
      <div className={styles.line}>
        <input
          id="timing"
          className={styles.field}
          data-short="true"
          type="number"
          step={1}
          min={0}
          disabled={!open || recording}
          value={typed ?? shown ?? ''}
          aria-describedby="timing-note"
          onChange={(event) => setTyped(event.currentTarget.value)}
          onBlur={keep}
          onKeyDown={(event) => {
            if (event.key === 'Enter') keep();
          }}
        />
        <span className={styles.note}>ms</span>
        <WordButton
          aria-pressed={timingMs === null}
          strong={timingMs === null}
          enabled={open && !recording}
          onClick={() => {
            setTyped(null);
            setTimingMs(null);
          }}
        >
          Automatic
        </WordButton>
        <WordButton
          enabled={open && !checking && !recording}
          aria-busy={checking}
          onClick={() => void checkTiming()}
        >
          {checking ? 'Listening' : 'Check timing'}
        </WordButton>
      </div>
      <p id="timing-note" className={styles.note} style={{ marginTop: 'var(--space-2)' }}>
        {timingMs === null
          ? open
            ? `Recordings are moved ${Math.round(reported)} ms earlier, the delay the browser reports.`
            : 'Uses the delay the browser reports once the microphone is on.'
          : `Recordings are moved ${timingMs} ms earlier.`}{' '}
        Check timing plays a few clicks out loud and listens for them.
      </p>
    </div>
  );
}
