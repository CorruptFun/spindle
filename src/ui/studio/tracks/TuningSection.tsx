import { useId } from 'react';
import { useTracks } from '@/state/tracks';
import { MAX_TUNING_MS, type AudioTrack } from '@/studio/tracks/types';
import styles from './Mixer.module.css';
import { readScale, SCALES, scaleValue } from './scale-options';
import { SwitchedSection } from './sheet-parts';
import sheet from './sheets.module.css';
import { Slide, SlideRow } from './Slide';
import { sayMs, sayPercent, slowing } from './tapers';

const SPEED = slowing(MAX_TUNING_MS);

/** Pulls a voice onto the notes of the song's scale. */
export function TuningSection({ track }: { track: AudioTrack }) {
  const setTuning = useTracks((state) => state.setTuning);
  const working = useTracks((state) => state.tuningTracks.has(track.id));
  const scale = useTracks((state) => state.song.scale);
  const setScale = useTracks((state) => state.setScale);
  const scaleId = useId();
  const noteId = useId();
  const { id, name, tuning } = track;

  return (
    <SwitchedSection
      heading="Tuning"
      name={`${name} tuning`}
      on={tuning.on}
      onChange={(on) => setTuning(id, { on })}
      state={
        <span className={styles.working} role="status">
          {working ? 'Working…' : ''}
        </span>
      }
    >
      <div>
        <Slide
          label="Strength"
          name={`${name} tuning strength`}
          value={tuning.strength}
          say={sayPercent}
          onChange={(strength) => setTuning(id, { strength })}
        />
        <Slide
          label="Speed"
          name={`${name} tuning speed, from robot to natural`}
          taper={SPEED}
          value={tuning.speedMs}
          say={sayMs}
          ends={['Robot', 'Natural']}
          onChange={(speedMs) => setTuning(id, { speedMs })}
        />
        <SlideRow label="Scale" htmlFor={scaleId}>
          <select
            id={scaleId}
            className={`${sheet.field} ${styles.fill}`}
            value={scaleValue(scale)}
            aria-describedby={noteId}
            onChange={(event) => setScale(readScale(event.currentTarget.value))}
          >
            {SCALES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.name}
              </option>
            ))}
          </select>
        </SlideRow>
        <p id={noteId} className={sheet.note}>
          {scale === null
            ? 'No scale is set, so each note goes to the nearest of all twelve. Choose the song’s scale to keep to its notes.'
            : 'The scale is the whole song’s: new notes and every tuned voice keep to it.'}
        </p>
      </div>
    </SwitchedSection>
  );
}
