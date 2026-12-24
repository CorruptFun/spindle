import { useState } from 'react';
import { usePads } from '@/state/pads';
import { useStudio } from '@/state/studio';
import type { AudioClip } from '@/studio/tracks/types';
import { PadChoice } from '../PadChoice';
import { Section } from './sheet-parts';
import styles from './sheets.module.css';

/** Plays the clip's stretch of its recording from one of the drum pads as well. */
export function PadSection({ clip }: { clip: AudioClip }) {
  const clipToPad = usePads((state) => state.clipToPad);
  const busyPad = usePads((state) => state.busyPad);
  const [chosen, setChosen] = useState<number | null>(null);
  /** A pad with a sound of the person's own, asked about before that is replaced. */
  const [asking, setAsking] = useState<number | null>(null);
  const inTheWay = useStudio((state) => state.project.pads?.[asking ?? -1]?.name);
  const isThere = useStudio(
    (state) => chosen !== null && state.project.pads?.[chosen]?.takeId === clip.takeId,
  );
  return (
    <Section heading="Put on a pad">
      <PadChoice
        label="Pad for this recording"
        enabled={busyPad === null}
        onChoose={(pad) => {
          if (useStudio.getState().project.pads?.[pad] && asking !== pad) {
            setAsking(pad);
            setChosen(null);
            return;
          }
          setAsking(null);
          setChosen(pad);
          void clipToPad(clip.id, pad);
        }}
      />
      <p className={styles.note} role="status">
        {inTheWay !== undefined
          ? `“${inTheWay}” is on that pad. Tap it again to put this there instead: its trim and pitch cannot be brought back.`
          : isThere
            ? 'It is on the pad. Trim and tune it in Beat, under Sounds.'
            : 'The drums can then play this part of the recording.'}
      </p>
    </Section>
  );
}
