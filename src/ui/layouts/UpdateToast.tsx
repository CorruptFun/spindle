import { usePwa } from '@/state/pwa';
import { useTracks } from '@/state/tracks';
import styles from './UpdateToast.module.css';

/**
 * The one thing worth interrupting for: a new version has arrived. It never loads
 * by itself, because the reload would stop the music: Refresh is a choice. Not
 * one to be made in the middle of a recording, so then it waits.
 */
export function UpdateToast() {
  const needRefresh = usePwa((state) => state.needRefresh);
  const applyUpdate = usePwa((state) => state.applyUpdate);
  const dismiss = usePwa((state) => state.dismiss);
  const recording = useTracks((state) => state.recording !== 'off');

  if (!needRefresh || recording) return null;

  return (
    <div className={styles.toast} role="status">
      <span>New version</span>
      <button type="button" className={styles.primary} onClick={applyUpdate}>
        Refresh
      </button>
      <button type="button" className={styles.quiet} onClick={dismiss}>
        Later
      </button>
    </div>
  );
}
