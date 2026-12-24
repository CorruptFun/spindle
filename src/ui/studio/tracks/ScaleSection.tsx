import { useTracks } from '@/state/tracks';
import type { ScaleMode } from '@/studio/tracks/types';
import { WordButton } from './controls';
import { MODES, NO_SCALE, ROOTS } from './scale-options';
import { Section } from './sheet-parts';
import sheet from './sheets.module.css';
import styles from './Voice.module.css';

/** The notes the whole song keeps to: chosen, or found in what was sung on a track. */
export function ScaleSection({ trackId }: { trackId: string }) {
  const scale = useTracks((state) => state.song.scale);
  const setScale = useTracks((state) => state.setScale);
  const findScale = useTracks((state) => state.findScale);
  const finding = useTracks((state) => state.findingScale);
  return (
    <Section heading="Scale">
      <p className={sheet.note}>
        The whole song’s. Tuned voices, backing voices and new notes keep to it.
      </p>
      <div className={styles.scale}>
        <select
          className={sheet.field}
          aria-label="Key note of the song’s scale"
          value={scale ? scale.root : NO_SCALE}
          onChange={(event) => {
            const { value } = event.currentTarget;
            const mode = scale?.mode ?? 'major';
            setScale(value === NO_SCALE ? null : { root: Number(value), mode });
          }}
        >
          <option value={NO_SCALE}>None</option>
          {ROOTS.map(({ value, name }) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
        <select
          className={sheet.field}
          aria-label="Kind of scale"
          value={scale ? scale.mode : NO_SCALE}
          disabled={!scale}
          onChange={(event) => {
            if (scale) setScale({ ...scale, mode: event.currentTarget.value as ScaleMode });
          }}
        >
          {!scale && <option value={NO_SCALE}>All twelve notes</option>}
          {MODES.map(({ value, name }) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.line}>
        <WordButton enabled={!finding} aria-busy={finding} onClick={() => void findScale(trackId)}>
          Find it from my singing
        </WordButton>
        <span className={sheet.note} role="status">
          {finding ? 'Listening…' : ''}
        </span>
      </div>
    </Section>
  );
}
