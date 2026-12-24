import { useLayoutEffect, useRef } from 'react';
import { useTracks } from '@/state/tracks';
import styles from '@/ui/layouts/ModeSwitcher.module.css';

const VIEWS = [
  { id: 'beat', name: 'Beat' },
  { id: 'tracks', name: 'Tracks' },
] as const;

/** Each view has a switch of its own: the one that was pressed goes, and its twin has the focus after it. */
let pressed = false;

/** Chooses between the Studio's two faces: the drum machine, and the song on its timeline. */
export function ViewSwitch() {
  const view = useTracks((state) => state.view);
  const setView = useTracks((state) => state.setView);
  const chosen = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (pressed) chosen.current?.focus({ preventScroll: true });
    pressed = false;
  }, []);

  return (
    <div className={styles.switcher} role="group" aria-label="View">
      {VIEWS.map(({ id, name }) => (
        <button
          key={id}
          ref={id === view ? chosen : null}
          type="button"
          className={styles.option}
          aria-pressed={id === view}
          onClick={() => {
            pressed = id !== view;
            setView(id);
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
