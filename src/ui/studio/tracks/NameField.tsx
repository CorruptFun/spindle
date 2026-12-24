import { useState } from 'react';
import styles from './sheets.module.css';

interface NameFieldProps {
  id: string;
  name: string;
  onRename: (name: string) => void;
  maxLength?: number;
}

/** A name that can be typed over. Kept on Enter or on leaving the field; Escape puts it back. */
export function NameField({ id, name, onRename, maxLength = 40 }: NameFieldProps) {
  /** What is being typed, or null while the field shows the name as it is. */
  const [typed, setTyped] = useState<string | null>(null);

  const keep = () => {
    const next = typed?.trim();
    if (next && next !== name) onRename(next);
    setTyped(null);
  };

  return (
    <input
      id={id}
      className={styles.field}
      type="text"
      value={typed ?? name}
      maxLength={maxLength}
      autoComplete="off"
      enterKeyHint="done"
      onChange={(event) => setTyped(event.currentTarget.value)}
      onBlur={keep}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape' && typed !== null) {
          // The sheet stays: Escape is for what was typed.
          event.preventDefault();
          setTyped(null);
        }
      }}
    />
  );
}
