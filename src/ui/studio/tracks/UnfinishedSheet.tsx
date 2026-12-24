import { useState } from 'react';
import { formatClock } from '@/lib/format-time';
import { useTracks } from '@/state/tracks';
import { takeSeconds } from '@/studio/tracks/types';
import { Sheet } from '@/ui/components/Sheet';
import { WordButton } from './controls';
import { SheetNotice } from './SheetNotice';
import styles from './sheets.module.css';

/** The app closed in the middle of a recording: offer what reached the device. Closing it asks again next time. */
export function UnfinishedSheet() {
  const ready = useTracks((state) => state.ready);
  const unfinished = useTracks((state) => state.unfinished);
  const keep = useTracks((state) => state.keepUnfinished);
  const discard = useTracks((state) => state.discardUnfinished);
  const [later, setLater] = useState(false);
  const [asking, setAsking] = useState(false);
  const seconds = unfinished.reduce((sum, { take }) => sum + takeSeconds(take), 0);
  const many = unfinished.length > 1;

  return (
    <Sheet
      open={ready && unfinished.length > 0 && !later}
      onClose={() => setLater(true)}
      heading={many ? 'Unfinished recordings found' : 'Unfinished recording found'}
    >
      <div className={styles.stack}>
        <SheetNotice />
        <p>
          {asking
            ? 'Discard for good? This cannot be undone.'
            : `The app closed while recording. ${formatClock(seconds)} was saved.`}
        </p>
        <div className={styles.line}>
          {asking ? (
            <>
              <WordButton strong onClick={() => void discard()}>
                Discard
              </WordButton>
              {/* Where Discard was: a finger that comes down twice changes nothing. */}
              <WordButton autoFocus onClick={() => setAsking(false)}>
                Back
              </WordButton>
            </>
          ) : (
            <>
              <WordButton strong onClick={() => void keep()}>
                Keep
              </WordButton>
              <WordButton onClick={() => setAsking(true)}>Discard</WordButton>
            </>
          )}
        </div>
      </div>
    </Sheet>
  );
}
