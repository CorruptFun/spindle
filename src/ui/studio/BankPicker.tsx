import { useRef } from 'react';
import { BANK_COUNT, BANK_SIZE } from '@/engine/sampler/types';
import { useBooth } from '@/state/booth';
import { useStudio } from '@/state/studio';
import { familyStyle } from '@/ui/theme/family-colors';
import styles from './BankPicker.module.css';
import { padLight } from './pad-light';
import { bankLabel, soundsIn } from './pad-names';
import { useGlowLoop } from './use-glow-loop';
import { useNamedPads } from './use-named-pads';

interface BankPickerProps {
  /** The bank whose pads are shown. */
  bank: number;
  onPick: (bank: number) => void;
}

/**
 * The four banks of eight pads, each drawn as its pads in small: in colour
 * where there is a sound, an empty place where there is none. They light up
 * with what they play, so that a bank that is not shown is not silent either.
 */
export function BankPicker({ bank, onPick }: BankPickerProps) {
  const pads = useNamedPads();
  const engine = useBooth((state) => state.engine);
  const playing = useStudio((state) => state.playing);
  const lights = useRef<(HTMLSpanElement | null)[]>([]);
  const shown = useRef<number[]>([]);

  useGlowLoop(() => {
    let lit = false;
    lights.current.forEach((light, pad) => {
      const level = padLight(engine?.pads.glow(pad) ?? 0, Infinity);
      if (level > 0) lit = true;
      if (!light || shown.current[pad] === level) return;
      shown.current[pad] = level;
      light.style.opacity = level.toString();
    });
    return lit;
  }, playing);

  return (
    <div className={styles.banks} role="group" aria-label="Banks of pads">
      {Array.from({ length: BANK_COUNT }, (_, index) => (
        <button
          key={index}
          type="button"
          className={styles.bank}
          aria-pressed={index === bank}
          aria-label={bankLabel(pads, index)}
          onClick={() => onPick(index)}
        >
          <span className={styles.number} aria-hidden="true">
            {index + 1}
          </span>
          <span className={styles.pads} aria-hidden="true">
            {soundsIn(pads, index).map((filled, place) => {
              const pad = index * BANK_SIZE + place;
              return (
                <span
                  key={place}
                  className={styles.pad}
                  data-filled={filled}
                  style={familyStyle(pads[pad]!.family)}
                >
                  <span
                    ref={(element) => {
                      lights.current[pad] = element;
                    }}
                    className={styles.light}
                  />
                </span>
              );
            })}
          </span>
        </button>
      ))}
    </div>
  );
}
