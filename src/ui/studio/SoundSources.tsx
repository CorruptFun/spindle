import { useState } from 'react';
import { formatClock } from '@/lib/format-time';
import { usePads } from '@/state/pads';
import { useSounds } from '@/state/sounds';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { takeSeconds } from '@/studio/tracks/types';
import type { OwnPad } from '@/studio/types';
import { Listening } from './Listening';
import { useSamplerView } from './sampler-view';
import styles from './SoundSources.module.css';
import { Cap, WordButton } from './tracks/controls';
import sheet from './tracks/sheets.module.css';

interface SoundSourcesProps {
  pad: number;
  /** What the person has on the pad now. */
  own: OwnPad | null;
  /** There is no sound of the kit's behind it. */
  bare: boolean;
}

/** Where a sound can come from: the microphone first and largest. */
export function SoundSources({ pad, own, bare }: SoundSourcesProps) {
  const recordingPad = usePads((state) => state.recordingPad);
  const busyPad = usePads((state) => state.busyPad);
  const recordPad = usePads((state) => state.recordPad);
  const stopRecordingPad = usePads((state) => state.stopRecordingPad);
  const importPad = usePads((state) => state.importPad);
  const clearPad = usePads((state) => state.clearPad);
  const copying = useSounds((state) => state.busy);
  const hasTakes = useTracks((state) => state.song.takes.length > 0);
  const show = useSamplerView((state) => state.show);
  const [listing, setListing] = useState(false);
  /** Undo does not reach the pads, so this is asked first. */
  const [clearing, setClearing] = useState(false);
  const recording = recordingPad !== null;
  const free = !recording && busyPad === null && !copying;

  return (
    <section className={own ? styles.again : undefined} aria-label="Where the sound comes from">
      <h3 className={sheet.label}>{own ? 'Another sound for this pad' : 'Put a sound on it'}</h3>
      <div className={styles.sources}>
        <button
          type="button"
          className={styles.record}
          aria-pressed={recording}
          aria-disabled={!recording && !free}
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
            <WordButton enabled={free} onClick={() => show('sounds')}>
              My sounds
            </WordButton>
            {hasTakes && (
              <WordButton
                enabled={free}
                aria-expanded={listing}
                onClick={() => setListing(!listing)}
              >
                From a recording
              </WordButton>
            )}
          </div>
        </div>
      </div>
      {(busyPad !== null || copying) && (
        <p className={sheet.under} role="status">
          Reading the sound…
        </p>
      )}
      {listing && <Recordings pad={pad} onChosen={() => setListing(false)} />}
      {own && (
        <div className={styles.off}>
          {clearing ? (
            <div className={sheet.ask} role="alertdialog" aria-label={`Take ${own.name} off?`}>
              <p>
                Take “{own.name}” off the pad?{' '}
                {bare ? 'The pad is empty then.' : 'The kit’s sound comes back.'} Its trim and
                settings cannot be brought back.
              </p>
              <div className={sheet.line}>
                <WordButton autoFocus onClick={() => setClearing(false)}>
                  Leave it
                </WordButton>
                <WordButton strong onClick={() => clearPad(pad)}>
                  Take it off
                </WordButton>
              </div>
            </div>
          ) : (
            <WordButton enabled={free} onClick={() => setClearing(true)}>
              Take it off
            </WordButton>
          )}
        </div>
      )}
    </section>
  );
}

/** The takes and files of the song, newest first. */
function Recordings({ pad, onChosen }: { pad: number; onChosen: () => void }) {
  const takes = useTracks((state) => state.song.takes);
  const auditioning = useTracks((state) => state.auditioning);
  const auditionTake = useTracks((state) => state.auditionTake);
  const padFromTake = usePads((state) => state.padFromTake);
  return (
    <ul className={`${sheet.rows} ${styles.recordings}`} aria-label="Recordings">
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
