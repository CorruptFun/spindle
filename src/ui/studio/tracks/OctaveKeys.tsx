import type { CSSProperties } from 'react';
import { isBlackKey, letterOf } from '@/piano/notes';
import styles from './Voice.module.css';

const NOTES = Array.from({ length: 12 }, (_, note) => note);
/** The black keys stand on the line between two white ones: how many of those are to the left. */
const WHITES_BEFORE = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];

/** Which notes of the octave are meant, on keys as a piano has them. */
export function OctaveKeys({
  label,
  notes,
  onChange,
}: {
  label: string;
  notes: readonly number[];
  onChange: (notes: readonly number[]) => void;
}) {
  return (
    <div className={styles.octave} role="group" aria-label={label}>
      {NOTES.map((note) => {
        const on = notes.includes(note);
        const black = isBlackKey(note);
        const letter = letterOf(note);
        return (
          <button
            key={note}
            type="button"
            className={styles.key}
            data-black={black}
            aria-pressed={on}
            aria-label={letter.replace('#', ' sharp')}
            style={
              black
                ? ({ left: `${(WHITES_BEFORE[note]! / 7) * 100}%` } as CSSProperties)
                : undefined
            }
            onClick={() => {
              const next = on ? notes.filter((each) => each !== note) : [...notes, note];
              // With none left there would be nowhere to go.
              if (next.length > 0) onChange([...next].sort((a, b) => a - b));
            }}
          >
            <span className={styles.keyMark}>{black ? '' : letter}</span>
          </button>
        );
      })}
    </div>
  );
}
