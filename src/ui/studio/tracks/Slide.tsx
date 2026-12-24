import { useId, type ReactNode } from 'react';
import { Fader } from './Fader';
import styles from './Mixer.module.css';
import type { Taper } from './tapers';

/** Said in place of a knob's value while a line along the song has taken over from it. */
export const FOLLOWS = 'Follows its line';

interface SlideRowProps {
  label: string;
  /** For what is being labelled, when it can be pointed at. */
  htmlFor?: string;
  value?: ReactNode;
  children: ReactNode;
}

/** A line of a sheet: what it is, the control, and what it is set to. */
export function SlideRow({ label, htmlFor, value, children }: SlideRowProps) {
  return (
    <div className={styles.slide}>
      <label className={styles.slideLabel} htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {value !== undefined && (
        <span className={styles.slideValue} aria-hidden="true">
          {value}
        </span>
      )}
    </div>
  );
}

interface SlideProps {
  label: string;
  /** The whole name, where the label alone could be anyone's: "Voice reverb". */
  name?: string;
  value: number;
  say: (value: number) => string;
  onChange: (value: number) => void;
  /** Its ends and its step, for a slider whose travel is its value. */
  min?: number;
  max?: number;
  step?: number;
  /** For one whose travel is not. */
  taper?: Taper;
  /** Where it changes nothing: marked, and a double click goes there. */
  middle?: number;
  /** A line along the song has taken over: the slider is out of use, and says so. */
  follows?: boolean;
  /** What the two ends mean, in a word each. */
  ends?: readonly [string, string];
}

/** A slider with its name and its value, both read out as they are printed. */
export function Slide({
  label,
  name = label,
  value,
  say,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  taper,
  middle,
  follows = false,
  ends,
}: SlideProps) {
  const id = useId();
  const text = follows ? FOLLOWS : say(value);
  const row = (
    <SlideRow label={label} htmlFor={id} value={text}>
      <Fader
        id={id}
        name={name}
        text={text}
        value={taper ? taper.travelOf(value) : value}
        min={min}
        max={max}
        step={step}
        middle={middle}
        disabled={follows}
        onChange={(travel) => onChange(taper ? taper.valueAt(travel) : travel)}
      />
    </SlideRow>
  );
  if (!ends) return row;
  return (
    <div>
      {row}
      <div className={styles.ends} aria-hidden="true">
        <span>{ends[0]}</span>
        <span>{ends[1]}</span>
      </div>
    </div>
  );
}
