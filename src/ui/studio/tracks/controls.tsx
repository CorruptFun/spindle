import type { ButtonHTMLAttributes } from 'react';
import styles from './controls.module.css';
import { Icon, type IconName } from './icons';

interface CapProps {
  icon: IconName;
  /** What pressing it does, for screen readers and as the tip under a mouse. */
  label: string;
  /** Printed beside the mark where there is room. */
  word?: string;
  /** For a switch: lit while it is on. */
  pressed?: boolean;
  /** With nothing to do the cap stays in place, faded, and does nothing. */
  enabled?: boolean;
  /** `main` is the one that matters most; `record` is the red lamp; `strong` is a light cap. */
  look?: 'plain' | 'main' | 'record' | 'strong';
  opensSheet?: boolean;
  busy?: boolean;
  onPress: () => void;
}

/** A button of the Tracks view: one mark on a raised cap, sometimes with its word. */
export function Cap({
  icon,
  label,
  word,
  pressed,
  enabled = true,
  look = 'plain',
  opensSheet,
  busy,
  onPress,
}: CapProps) {
  return (
    <button
      type="button"
      className={styles.cap}
      data-look={look}
      data-word={word !== undefined}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-disabled={!enabled}
      aria-haspopup={opensSheet ? 'dialog' : undefined}
      aria-busy={busy}
      onClick={() => {
        if (enabled) onPress();
      }}
    >
      <span className={styles.face}>
        <span className={styles.mark}>
          <Icon name={icon} />
        </span>
        {word !== undefined && <span aria-hidden="true">{word}</span>}
      </span>
    </button>
  );
}

interface SegmentsProps<T extends string | number> {
  label: string;
  options: readonly { value: T; name: string }[];
  value: T;
  onChange: (value: T) => void;
  enabled?: boolean;
}

/** One of a few: a recessed slot with a light cap on the chosen position. */
export function Segments<T extends string | number>({
  label,
  options,
  value,
  onChange,
  enabled = true,
}: SegmentsProps<T>) {
  return (
    <div className={styles.segments} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={styles.segment}
          aria-pressed={option.value === value}
          aria-disabled={!enabled}
          onClick={() => {
            if (enabled) onChange(option.value);
          }}
        >
          {option.name}
        </button>
      ))}
    </div>
  );
}

/** A plain button with a word on it, for the sheets. */
export function WordButton({
  strong = false,
  enabled = true,
  onClick,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type' | 'onClick'> & {
  strong?: boolean;
  enabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      {...rest}
      type="button"
      className={styles.word}
      data-strong={strong}
      aria-disabled={!enabled}
      onKeyDown={(event) => {
        // Enter held down is one press, or it would answer the question it has just asked.
        if (event.repeat && event.key === 'Enter') event.preventDefault();
      }}
      onClick={() => {
        if (enabled) onClick();
      }}
    />
  );
}
