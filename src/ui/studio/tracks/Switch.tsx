import styles from './Folds.module.css';
import sheet from './sheets.module.css';

/** The slot and cap of the app's switches, for a line that has its name already. */
export function Switch({
  name,
  on,
  onChange,
}: {
  /** The whole name, for screen readers: "Voice gate". */
  name: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      className={styles.switch}
      role="switch"
      aria-checked={on}
      aria-label={name}
      onClick={() => onChange(!on)}
    >
      <span className={sheet.slot} aria-hidden="true">
        <span className={styles.cap} data-on={on} />
      </span>
    </button>
  );
}
