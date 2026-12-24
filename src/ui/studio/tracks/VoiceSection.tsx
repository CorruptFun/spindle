import { useTracks } from '@/state/tracks';
import { EFFECT_PRESETS, presetOf } from '@/studio/tracks/effects';
import type { AudioTrack } from '@/studio/tracks/types';
import { Fold, Folds } from './Folds';
import { Choices, Section } from './sheet-parts';
import sheet from './sheets.module.css';
import styles from './Voice.module.css';
import { Working } from './Working';

const PLAIN = 'clean';
/** What nearly everybody who has recorded a voice wants from it. */
const LEADS = [
  { id: 'clean-vocal', words: 'Room and hiss out, words clear' },
  { id: 'finished-vocal', words: 'Close and strong, like a record' },
] as const;
const OTHERS = EFFECT_PRESETS.filter(({ id }) => LEADS.every((lead) => lead.id !== id));

/** One tap for a recorded voice: cleaned, shaped and in its place. The rest of the sheet shows what that did. */
export function VoiceSection({ track }: { track: AudioTrack }) {
  const choosePreset = useTracks((state) => state.choosePreset);
  const preset = presetOf(track.effects, track.clean);
  const other = OTHERS.find(({ id }) => id === preset);
  return (
    <Section
      heading="Sound"
      state={
        <span className={styles.line}>
          <Working trackId={track.id} />
          {preset === null && <span className={sheet.note}>Your own</span>}
        </span>
      }
    >
      <div className={styles.leads} role="group" aria-label={`Sound of ${track.name}`}>
        {LEADS.map(({ id, words }) => (
          <button
            key={id}
            type="button"
            className={styles.lead}
            aria-pressed={id === preset}
            onClick={() => choosePreset(track.id, id === preset ? PLAIN : id)}
          >
            {EFFECT_PRESETS.find((each) => each.id === id)?.name}
            <span className={styles.leadWords}>{words}</span>
          </button>
        ))}
      </div>
      <Folds>
        <Fold
          heading="More sounds"
          words={other ? other.name : 'Plain, warm, radio, echo and others'}
          on={other !== undefined && other.id !== PLAIN}
        >
          <Choices
            label={`More sounds for ${track.name}`}
            options={OTHERS}
            value={preset}
            onChoose={(id) => choosePreset(track.id, id)}
          />
        </Fold>
      </Folds>
    </Section>
  );
}
