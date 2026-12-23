import { useBooth } from '@/state/booth';
import { WordButton } from './controls';
import styles from './sheets.module.css';

/** The app's own notice lies under an open sheet, so the sheet shows it itself. */
export function SheetNotice() {
  const notice = useBooth((state) => state.notice);
  const dismiss = useBooth((state) => state.dismissNotice);
  if (!notice) return null;
  return (
    <div className={styles.notice} role="alert">
      <span>{notice}</span>
      <WordButton onClick={dismiss}>OK</WordButton>
    </div>
  );
}
