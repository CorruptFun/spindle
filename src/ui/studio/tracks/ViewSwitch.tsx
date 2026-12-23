import { useTracks } from '@/state/tracks';
import styles from '@/ui/layouts/ModeSwitcher.module.css';

const VIEWS = [
  { id: 'beat', name: 'Beat' },
  { id: 'tracks', name: 'Tracks' },
] as const;

/** Chooses between the Studio's two faces: the drum machine, and the song on its timeline. */
export function ViewSwitch() {
  const view = useTracks((state) => state.view);
  const setView = useTracks((state) => state.setView);

  return (
    <div className={styles.switcher} role="group" aria-label="View">
      {VIEWS.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          className={styles.option}
          aria-pressed={id === view}
          onClick={() => setView(id)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
