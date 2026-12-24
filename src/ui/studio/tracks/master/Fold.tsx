import { useId, useState, type ReactNode } from 'react';
import { useScrollOpened } from '../Folds';
import { Icon } from '../icons';
import sheet from '../sheets.module.css';
import styles from './Master.module.css';

/** A group of knobs that stays folded away until it is wanted. */
export function Fold({
  heading,
  state,
  children,
}: {
  heading: string;
  /** How it stands, said beside its name. */
  state: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const foldRef = useScrollOpened<HTMLDivElement>(open);
  return (
    <div ref={foldRef} className={styles.fold}>
      <h3>
        <button
          type="button"
          className={styles.foldHead}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={() => setOpen(!open)}
        >
          <span className={styles.foldMark} data-open={open} aria-hidden="true">
            <Icon name="more" />
          </span>
          {heading}
          <span className={sheet.note}>{state}</span>
        </button>
      </h3>
      {open && (
        <div id={id} className={styles.foldBody}>
          {children}
        </div>
      )}
    </div>
  );
}

export function OnSwitch({
  label,
  name,
  on,
  onChange,
}: {
  label: string;
  name: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={sheet.switch}
      role="switch"
      aria-checked={on}
      aria-label={name}
      onClick={() => onChange(!on)}
    >
      {label}
      <span className={sheet.slot} aria-hidden="true">
        <span className={sheet.cap} />
      </span>
    </button>
  );
}
