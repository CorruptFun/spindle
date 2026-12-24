import { INSTRUMENT_IDS } from '@/engine/keys/types';
import { useTracks } from '@/state/tracks';
import { instrumentName } from '@/studio/tracks/edit';
import { Sheet } from '@/ui/components/Sheet';
import { Icon } from './icons';
import styles from './sheets.module.css';

/** What a new track is for: recordings, or one of the instruments. */
export function AddTrackSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const addTrack = useTracks((state) => state.addTrack);
  return (
    <Sheet open={open} onClose={onClose} heading="Add a track">
      <div className={styles.stack}>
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
      </div>
    </Sheet>
  );
}
