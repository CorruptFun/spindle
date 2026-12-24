import { useTracks } from '@/state/tracks';
import { Sheet } from '@/ui/components/Sheet';
import { Icon } from './icons';
import type { SheetName } from './TracksView';
import styles from './sheets.module.css';

interface AddSheetProps {
  open: boolean;
  onClose: () => void;
  onOpen: (sheet: SheetName) => void;
}

/** On a phone, what can be put into the song: one button in the tool row instead of three. */
export function AddSheet({ open, onClose, onOpen }: AddSheetProps) {
  const importFiles = useTracks((state) => state.importFiles);
  return (
    <Sheet open={open} onClose={onClose} heading="Add to the song">
      <div className={styles.stack}>
        <button type="button" className={styles.kind} onClick={() => onOpen('loops')}>
          <span className={styles.kindMark}>
            <Icon name="loop" />
          </span>
          Loop
        </button>
        <button
          type="button"
          className={styles.kind}
          onClick={() => {
            // The browser only asks for a file straight after a tap, so before anything else.
            void importFiles();
            onClose();
          }}
        >
          <span className={styles.kindMark}>
            <Icon name="import" />
          </span>
          Import a file
        </button>
        <button type="button" className={styles.kind} onClick={() => onOpen('recordings')}>
          <span className={styles.kindMark}>
            <Icon name="recordings" />
          </span>
          Recordings
        </button>
      </div>
    </Sheet>
  );
}
