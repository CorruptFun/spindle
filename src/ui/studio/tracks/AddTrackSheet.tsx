import { INSTRUMENT_IDS } from '@/engine/keys/types';
import { useTracks } from '@/state/tracks';
import { instrumentName } from '@/studio/tracks/edit';
import { Sheet } from '@/ui/components/Sheet';
import { showInstrument } from '../sampler-view';
import { Icon } from './icons';
import { OwnSoundChoice } from './OwnSoundChoice';
import { SheetNotice } from './SheetNotice';
import styles from './sheets.module.css';

/** What a new track is for: recordings, or one of the instruments. */
export function AddTrackSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const addTrack = useTracks((state) => state.addTrack);
  return (
    <Sheet open={open} onClose={onClose} heading="Add a track">
      <div className={styles.stack}>
        <SheetNotice />
        <div>
          <span className={styles.label}>To record or import</span>
          <button
            type="button"
            className={styles.kind}
            onClick={() => {
              addTrack();
              onClose();
            }}
          >
            <span className={styles.kindMark}>
              <Icon name="input" />
            </span>
            Audio
          </button>
          <p className={styles.under}>Hum a tune on it, and it can be turned into notes.</p>
        </div>
        <div>
          <span className={styles.label}>To play and write notes</span>
          <div className={styles.loops}>
            {INSTRUMENT_IDS.map((voice) => (
              <button
                key={voice}
                type="button"
                className={styles.kind}
                onClick={() => {
                  addTrack(voice);
                  onClose();
                }}
              >
                {instrumentName(voice)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <span className={styles.label}>A sound of my own, played as notes</span>
          <OwnSoundChoice
            verb="play it as notes"
            onChoose={async (from) => {
              const { padToInstrument, soundToInstrument } = useTracks.getState();
              const made = await ('pad' in from
                ? padToInstrument(from.pad)
                : soundToInstrument(from.soundId));
              if (!made) return;
              onClose();
              showInstrument();
            }}
            onPlayed={onClose}
          />
        </div>
      </div>
    </Sheet>
  );
}
