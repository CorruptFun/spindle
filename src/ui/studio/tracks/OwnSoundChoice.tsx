import { useState } from 'react';
import type { SoundFrom } from '@/state/give-sound';
import { useSounds } from '@/state/sounds';
import { useStudio } from '@/state/studio';
import { padFamily } from '@/studio';
import { familyStyle } from '@/ui/theme/family-colors';
import { SoundList } from '../SoundsSheet';
import styles from './OwnSoundChoice.module.css';
import sheet from './sheets.module.css';

interface OwnSoundChoiceProps {
  /** What a tap on a sound does here: "play it as notes". */
  verb: string;
  /** Resolves when that is done, or cannot be. */
  onChoose: (from: SoundFrom) => Promise<unknown>;
  /** One of them has been given a track of its own in another way. */
  onPlayed: () => void;
}

/** The sounds that are the person's own: on the pads of this song, and kept for every one. */
export function OwnSoundChoice({ verb, onChoose, onPlayed }: OwnSoundChoiceProps) {
  const pads = useStudio((state) => state.project.pads);
  const kept = useSounds((state) => state.list.length > 0);
  const [reading, setReading] = useState(false);
  const onPads = (pads ?? []).flatMap((own, pad) => (own ? [{ own, pad }] : []));

  const choose = async (from: SoundFrom) => {
    if (reading) return;
    setReading(true);
    await onChoose(from);
    setReading(false);
  };

  if (onPads.length === 0 && !kept) {
    return (
      <p className={sheet.note}>
        There are none yet. In Beat, tap Sample and make a noise: it can then play notes as well.
      </p>
    );
  }
  return (
    <div className={styles.choice} aria-busy={reading}>
      {reading && (
        <p className={sheet.note} role="status">
          Listening for its key…
        </p>
      )}
      {onPads.length > 0 && (
        <div className={sheet.loops} role="group" aria-label="On the pads">
          {onPads.map(({ own, pad }) => (
            <button
              key={pad}
              type="button"
              className={sheet.kind}
              aria-label={`${own.name}: ${verb}`}
              onClick={() => void choose({ pad })}
            >
              <span
                className={styles.chip}
                style={familyStyle(padFamily(pad))}
                aria-hidden="true"
              />
              <span className={styles.name}>{own.name}</span>
            </button>
          ))}
        </div>
      )}
      {kept && (
        <div>
          <span className={sheet.label}>My sounds</span>
          <SoundList
            verb={verb}
            onChoose={(soundId) => void choose({ soundId })}
            onPlayed={onPlayed}
          />
        </div>
      )}
    </div>
  );
}
