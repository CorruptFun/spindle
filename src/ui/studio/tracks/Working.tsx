import { useTracks } from '@/state/tracks';
import styles from './Voice.module.css';

interface WorkingProps {
  trackId: string;
  /** Whether this is a part of what is being made. */
  part?: boolean;
  quiet?: boolean;
}

/**
 * A track's voice is being made: until then it is heard as it was before. Said
 * beside what it is being made with, and out loud once.
 */
export function Working({ trackId, part = true, quiet = false }: WorkingProps) {
  const working = useTracks((state) => part && state.tuningTracks.has(trackId));
  return (
    <span className={styles.working} role={quiet ? undefined : 'status'} aria-hidden={quiet}>
      {working ? 'Working…' : ''}
    </span>
  );
}
