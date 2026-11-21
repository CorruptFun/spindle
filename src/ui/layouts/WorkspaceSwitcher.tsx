import { useSettings, type Workspace } from '@/state/settings';
import styles from './ModeSwitcher.module.css';

const WORKSPACES: readonly { id: Workspace; name: string }[] = [
  { id: 'decks', name: 'Decks' },
  { id: 'studio', name: 'Studio' },
  { id: 'piano', name: 'Piano' },
];

/** Chooses between the three rooms: playing records, making beats, and playing the piano. */
export function WorkspaceSwitcher() {
  const workspace = useSettings((state) => state.workspace);
  const setWorkspace = useSettings((state) => state.setWorkspace);

  return (
    <div className={styles.switcher} role="group" aria-label="Room">
      {WORKSPACES.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          className={`${styles.option} ${styles.withMark}`}
          aria-pressed={id === workspace}
          onClick={() => setWorkspace(id)}
        >
          <WorkspaceMark workspace={id} />
          <span className={styles.word}>{name}</span>
        </button>
      ))}
    </div>
  );
}

/** A record for the decks, four pads for the Studio, keys for the Piano: readable without the word. */
function WorkspaceMark({ workspace }: { workspace: Workspace }) {
  return (
    <svg className={styles.mark} viewBox="0 0 24 24" aria-hidden="true">
      {workspace === 'decks' ? (
        <>
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
          <circle cx="12" cy="12" r="2.5" fill="currentColor" />
        </>
      ) : workspace === 'piano' ? (
        <>
          <rect
            x="3.5"
            y="5"
            width="17"
            height="14"
            rx="2"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path d="M9.2 13.5V19M14.8 13.5V19" stroke="currentColor" strokeWidth="1.5" />
          <path d="M7.8 5h2.8v7.5H7.8zM13.4 5h2.8v7.5h-2.8z" fill="currentColor" />
        </>
      ) : (
        <>
          <rect x="4" y="4" width="7" height="7" rx="1.5" fill="currentColor" />
          <rect x="13" y="4" width="7" height="7" rx="1.5" fill="currentColor" />
          <rect x="4" y="13" width="7" height="7" rx="1.5" fill="currentColor" />
          <rect x="13" y="13" width="7" height="7" rx="1.5" fill="currentColor" />
        </>
      )}
    </svg>
  );
}
