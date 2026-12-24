import { familyStyle } from '@/ui/theme/family-colors';
import { spokenPad } from './pad-names';
import styles from './PadChoice.module.css';
import { useNamedPads } from './use-named-pads';

interface PadChoiceProps {
  label: string;
  /** The chosen pad. Left out where a tap does something at once. */
  chosen?: number;
  enabled?: boolean;
  onChoose: (pad: number) => void;
}

/** The eight pads, small, to say which one is meant. They lie as they do in the Beat view. */
export function PadChoice({ label, chosen, enabled = true, onChoose }: PadChoiceProps) {
  const pads = useNamedPads();
  return (
    <div className={styles.pads} role="group" aria-label={label}>
      {pads.map((pad, index) => (
        <button
          key={index}
          type="button"
          className={styles.pad}
          style={familyStyle(pad.family)}
          aria-label={spokenPad(pad)}
          aria-pressed={chosen === undefined ? undefined : chosen === index}
          aria-disabled={!enabled}
          onClick={() => {
            if (enabled) onChoose(index);
          }}
        >
          <span className={styles.name}>{pad.name}</span>
          {pad.own && <span className={styles.own} data-own={pad.own} />}
        </button>
      ))}
    </div>
  );
}
