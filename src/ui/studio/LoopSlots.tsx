import { useEffect, useRef } from 'react';
import type { DrumPattern } from '@/studio/types';
import { loopSlotLabel } from './loop-picture';
import { LoopPicture } from './LoopPicture';
import styles from './LoopSlots.module.css';

export interface LoopSlot {
  name: string;
  pattern: DrumPattern;
  /** The person has changed this loop from the one it shipped with. */
  edited: boolean;
}

interface LoopSlotsProps {
  /** Exactly 8. */
  slots: readonly LoopSlot[];
  active: number;
  /** A loop waiting for the next bar line, if any. */
  queued: number | null;
  playing: boolean;
  showNames: boolean;
  onSelect: (slot: number) => void;
}

/**
 * The eight loops to hand, four by two. Each tile shows a picture of its loop,
 * so a loop can be chosen by how it looks. The chosen loop wears an ink ring;
 * one waiting for the next bar line has a ring that breathes until it comes in.
 */
export function LoopSlots({ slots, active, queued, playing, showNames, onSelect }: LoopSlotsProps) {
  const row = useRef<HTMLDivElement>(null);

  // Where they are one line that is pushed along, the chosen one is in sight, with a bit of the one beside it.
  useEffect(() => {
    const line = row.current;
    const tile = line?.children[active];
    if (!line || !tile) return;
    const [all, own] = [line.getBoundingClientRect(), tile.getBoundingClientRect()];
    const beside = own.width / 2;
    if (own.left < all.left) line.scrollLeft -= all.left - own.left + beside;
    else if (own.right > all.right) line.scrollLeft += own.right - all.right + beside;
  }, [active]);

  return (
    <div ref={row} className={styles.slots} role="group" aria-label="Loops" data-names={showNames}>
      {slots.map((slot, index) => {
        const isActive = index === active;
        const isQueued = !isActive && index === queued;
        return (
          <button
            key={index}
            type="button"
            className={styles.tile}
            data-active={isActive}
            data-queued={isQueued}
            aria-pressed={isActive}
            aria-label={loopSlotLabel(index, slot.name, {
              active: isActive,
              queued: isQueued,
              playing,
              edited: slot.edited,
            })}
            onClick={() => onSelect(index)}
          >
            <LoopPicture pattern={slot.pattern} />
            {showNames && (
              <span className={styles.name} aria-hidden="true">
                {slot.name}
              </span>
            )}
            {slot.edited && <span className={styles.edited} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}
