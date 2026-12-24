import { useTracks } from '@/state/tracks';
import styles from './Voice.module.css';

/**
 * A track's voice is being made: until then it is heard as it was before. Said
 * wherever something can be changed that takes a moment, and out loud once.
 */
export function Working({ trackId, quiet = false }: { trackId: string; quiet?: boolean }) {
  const working = useTracks((state) => state.tuningTracks.has(trackId));
  return (
    <span className={styles.working} role={quiet ? undefined : 'status'} aria-hidden={quiet}>
      {working ? 'Working…' : ''}
    </span>
  );
}
