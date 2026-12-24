import { useState } from 'react';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { Sheet } from '@/ui/components/Sheet';
import { LoopPicture } from '../LoopPicture';
import { Segments } from './controls';
import { loopMix, loopName } from './loop-mix';
import { SheetNotice } from './SheetNotice';
import styles from './sheets.module.css';

interface SheetProps {
  open: boolean;
  onClose: () => void;
}

/** The beat's eight loops, to lay on the drum track one after another. */
export function LoopsSheet({ open, onClose }: SheetProps) {
  return (
    <Sheet open={open} onClose={onClose} heading="Add a loop">
      <Loops />
    </Sheet>
  );
}

const PLACES = [
  { value: 'end', name: 'At the end' },
  { value: 'cursor', name: 'At the playhead' },
] as const;

function Loops() {
  const slots = useStudio((state) => state.project.slots);
  const addLoop = useTracks((state) => state.addLoop);
  const [place, setPlace] = useState<'end' | 'cursor'>('end');
  const [added, setAdded] = useState<{ name: string; times: number } | null>(null);

  return (
    <div className={styles.stack}>
      <SheetNotice />
      <div>
        <Segments label="Where it goes" options={PLACES} value={place} onChange={setPlace} />
      </div>
      <div className={styles.loops}>
        {slots.map((slot, index) => {
          const name = loopName(index);
          return (
            <button
              key={index}
              type="button"
              className={styles.loop}
              aria-label={`Add ${name}, ${slot.bars === 1 ? '1 bar' : `${slot.bars} bars`}`}
              onClick={() => {
                const at = place === 'end' ? undefined : useTracks.getState().readPosition();
                if (!addLoop(index, at)) return;
                setAdded((last) => ({
                  name,
                  times: last?.name === name ? last.times + 1 : 1,
                }));
              }}
            >
              <LoopPicture pattern={loopMix(slot)} />
              {name}
            </button>
          );
        })}
      </div>
      <p className={styles.note} role="status">
        {added && `Added ${added.name}${added.times > 1 ? ` ${added.times} times` : ''}.`}
      </p>
    </div>
  );
}
