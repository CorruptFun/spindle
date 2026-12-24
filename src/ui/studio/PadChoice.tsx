import { useState } from 'react';
import { BANK_SIZE } from '@/engine/sampler/types';
import { useStudio } from '@/state/studio';
import { familyStyle } from '@/ui/theme/family-colors';
import { BankPicker } from './BankPicker';
import { bankOf, spokenPad } from './pad-names';
import styles from './PadChoice.module.css';
import { PadName } from './PadName';
import { useNamedPads } from './use-named-pads';

interface PadChoiceProps {
  label: string;
  /** The chosen pad. Left out where a tap does something at once. */
  chosen?: number;
  /** How many pads from the chosen one on are meant. */
  count?: number;
  enabled?: boolean;
  onChoose: (pad: number) => void;
}

/** The pads of a bank, small, to say which one is meant, and the banks. They lie as they do in the Beat view. */
export function PadChoice({ label, chosen, count = 1, enabled = true, onChoose }: PadChoiceProps) {
  const pads = useNamedPads();
  /** The bank looked at here. Until one is picked, that of the chosen pad or the one in the Beat view. */
  const [picked, setPicked] = useState<number | null>(null);
  const shown = useStudio((state) => state.bank);
  const bank = picked ?? (chosen === undefined ? shown : bankOf(chosen));
  const first = bank * BANK_SIZE;
  return (
    <div className={styles.choice} role="group" aria-label={label}>
      <BankPicker bank={bank} onPick={setPicked} />
      <div className={styles.pads}>
        {pads.slice(first, first + BANK_SIZE).map((pad, place) => {
          const index = first + place;
          const isChosen = chosen !== undefined && index >= chosen && index < chosen + count;
          return (
            <button
              key={index}
              type="button"
              className={styles.pad}
              style={familyStyle(pad.family)}
              data-empty={pad.empty}
              aria-label={spokenPad(pad)}
              aria-pressed={chosen === undefined ? undefined : isChosen}
              aria-disabled={!enabled}
              onClick={() => {
                if (!enabled) return;
                if (chosen !== undefined) setPicked(null);
                onChoose(index);
              }}
            >
              <span className={styles.name}>
                <PadName name={pad.name} />
              </span>
              {pad.own && <span className={styles.own} data-own={pad.own} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
