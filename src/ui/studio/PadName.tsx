import { numberApart } from './pad-names';
import styles from './PadName.module.css';

/** The name of a sound where there may be no room for it: the word is cut short, and never its number. */
export function PadName({ name }: { name: string }) {
  const [word, number] = numberApart(name);
  if (number === null) return name;
  return (
    <span className={styles.name}>
      <span className={styles.word}>{word}</span> <span className={styles.number}>{number}</span>
    </span>
  );
}
