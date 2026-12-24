import type { ReactNode } from 'react';
import type { EffectsChange } from '@/studio/tracks/effects';
import type { Track } from '@/studio/tracks/types';
import styles from './Mixer.module.css';
import sheet from './sheets.module.css';

/** For the parts that are about one track's effects. */
export interface EffectProps {
  track: Track;
  change: (change: EffectsChange) => void;
}

/** A part of the sheet: its name, how it stands, and what belongs to it. */
export function Section({
  heading,
  state,
  children,
}: {
  heading: string;
  state?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={styles.section} aria-label={heading}>
      <div className={styles.head}>
        <h3 className={styles.heading}>{heading}</h3>
        {state}
      </div>
      {children}
    </section>
  );
}

/** A part of the sheet that can be switched off. What is in it shows while it is on. */
export function SwitchedSection({
  heading,
  name,
  on,
  onChange,
  state,
  off,
  children,
}: {
  heading: string;
  /** The whole name, for screen readers: "Voice EQ". */
  name: string;
  on: boolean;
  onChange: (on: boolean) => void;
  /** Said beside the switch. */
  state?: ReactNode;
  /** In place of what is in it while it is off. */
  off?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={styles.section} aria-label={heading}>
      <div className={styles.switchLine}>
        <button
          type="button"
          className={`${sheet.switch} ${styles.heading}`}
          role="switch"
          aria-checked={on}
          aria-label={name}
          onClick={() => onChange(!on)}
        >
          {heading}
          <span className={sheet.slot} aria-hidden="true">
            <span className={sheet.cap} />
          </span>
        </button>
        {state}
      </div>
      {on ? children : off}
    </section>
  );
}

/** Settings that are chosen with one tap, the one in use lit. */
export function Choices({
  label,
  options,
  value,
  enabled = true,
  onChoose,
}: {
  label: string;
  options: readonly { readonly id: string; readonly name: string }[];
  value: string | null;
  /** Not `disabled`, which would take the focus from the one that was just pressed. */
  enabled?: boolean;
  onChoose: (id: string) => void;
}) {
  return (
    <div className={styles.choices} data-count={options.length} role="group" aria-label={label}>
      {options.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          className={styles.choice}
          aria-pressed={id === value}
          aria-disabled={!enabled}
          onClick={() => {
            if (enabled) onChoose(id);
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
