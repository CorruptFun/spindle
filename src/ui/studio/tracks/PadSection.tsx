import { useState } from 'react';
import { usePads } from '@/state/pads';
import { useSounds } from '@/state/sounds';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import type { AudioClip } from '@/studio/tracks/types';
import { placeName } from '../pad-names';
import { PadChoice } from '../PadChoice';
import { showInstrument } from '../sampler-view';
import { WordButton } from './controls';
import { Section } from './sheet-parts';
import styles from './sheets.module.css';

/** Makes a sound of the clip's stretch of its recording: on a pad, on the keys, or kept for every song. */
export function PadSection({ clip, onClose }: { clip: AudioClip; onClose: () => void }) {
  const clipToPad = usePads((state) => state.clipToPad);
  const busyPad = usePads((state) => state.busyPad);
  const keepTake = useSounds((state) => state.keepTake);
  const keeping = useSounds((state) => state.busy);
  const takeToInstrument = useTracks((state) => state.takeToInstrument);
  const still = useTracks((state) => state.recording !== 'off');
  const [chosen, setChosen] = useState<number | null>(null);
  /** A pad with a sound of the person's own, asked about before that is replaced. */
  const [asking, setAsking] = useState<number | null>(null);
  const inTheWay = useStudio((state) => state.project.pads?.[asking ?? -1]?.name);
  const isThere = useStudio(
    (state) => chosen !== null && state.project.pads?.[chosen]?.takeId === clip.takeId,
  );
  const free = busyPad === null && !keeping && !still;

  const put = (pad: number) => {
    setAsking(null);
    setChosen(pad);
    void clipToPad(clip.id, pad);
  };
  const playAsNotes = async () => {
    if (!(await takeToInstrument(clip.takeId, clip.offsetSec, clip.lengthSec))) return;
    onClose();
    showInstrument();
  };

  return (
    <Section heading="Use it as a sound">
      <div className={styles.line}>
        <WordButton enabled={free} onClick={() => void playAsNotes()}>
          Play as notes
        </WordButton>
        <WordButton
          enabled={free}
          onClick={() => void keepTake(clip.takeId, clip.offsetSec, clip.lengthSec)}
        >
          Keep for all songs
        </WordButton>
      </div>
      <p className={styles.note} role="status">
        {chosen !== null && isThere
          ? `It is on ${placeName(chosen)}. To trim it, tap the key beside Sample in Beat.`
          : 'Or tap a pad, and the drums can play this part of it.'}
      </p>
      {asking !== null && inTheWay !== undefined ? (
        <div className={styles.ask} role="alertdialog" aria-label={`Replace ${inTheWay}?`}>
          <p>
            “{inTheWay}” is on {placeName(asking)}. Its trim and settings cannot be brought back.
          </p>
          <div className={styles.line}>
            <WordButton autoFocus onClick={() => setAsking(null)}>
              Leave it
            </WordButton>
            <WordButton strong onClick={() => put(asking)}>
              Replace it
            </WordButton>
          </div>
        </div>
      ) : (
        <PadChoice
          label="Pad for this recording"
          enabled={free}
          onChoose={(pad) => {
            if (useStudio.getState().project.pads?.[pad]) setAsking(pad);
            else put(pad);
          }}
        />
      )}
    </Section>
  );
}
