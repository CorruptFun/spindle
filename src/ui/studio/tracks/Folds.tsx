import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import styles from './Folds.module.css';
import { Icon } from './icons';
import { Switch } from './Switch';

/** Kept while the app is open: the next track opens with the same knobs in reach. */
const leftOpen = new Set<string>();

/** Groups of knobs under each other, each a line until it is wanted. `open` where what follows draws the last line. */
export function Folds({ children, open = false }: { children: ReactNode; open?: boolean }) {
  return (
    <div className={styles.folds} data-open-end={open}>
      {children}
    </div>
  );
}

/** For what unfolds under its own heading: all of it comes into view, as far as it fits. Not what was open already. */
export function useScrollOpened<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T>(null);
  const was = useRef(open);
  useEffect(() => {
    if (open && !was.current) ref.current?.scrollIntoView({ block: 'nearest' });
    was.current = open;
  }, [open]);
  return ref;
}

interface FoldProps {
  heading: string;
  /** What it is for, or how it is set. */
  words: string;
  /** For something that can be switched off: how it stands, the whole name of its switch, and the switch. */
  on?: boolean;
  name?: string;
  onSwitch?: (on: boolean) => void;
  /** At the end of the line, where the switch would be. */
  end?: ReactNode;
  /** Under what name it is remembered as open, where the heading is not enough. */
  id?: string;
  children: ReactNode;
}

export function Fold({
  heading,
  words,
  on = true,
  name = heading,
  onSwitch,
  end,
  id = heading,
  children,
}: FoldProps) {
  const [open, setOpen] = useState(() => leftOpen.has(id));
  const bodyId = useId();
  const foldRef = useScrollOpened<HTMLElement>(open);
  return (
    <section ref={foldRef} className={styles.fold} aria-label={heading}>
      <div className={styles.head}>
        <h3 className={styles.title}>
          <button
            type="button"
            className={styles.open}
            aria-expanded={open}
            aria-controls={open ? bodyId : undefined}
            onClick={() => {
              if (open) leftOpen.delete(id);
              else leftOpen.add(id);
              setOpen(!open);
            }}
          >
            <span className={styles.mark} data-open={open} aria-hidden="true">
              <Icon name="more" />
            </span>
            <span className={styles.words}>
              {heading}
              <span className={styles.state} data-on={on}>
                {words}
              </span>
            </span>
          </button>
        </h3>
        {onSwitch && <Switch name={name} on={on} onChange={onSwitch} />}
        {end}
      </div>
      {open && (
        <div id={bodyId} className={styles.body}>
          {children}
        </div>
      )}
    </section>
  );
}
