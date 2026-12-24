import { useRef } from 'react';
import styles from './TrackHead.module.css';

/** How far a finger takes a slider, as a share of its length, before it is meant and not just touched. */
const MEANT = 0.03;

interface FaderProps {
  id?: string;
  name: string;
  /** What it is set to, said in plain units. */
  text: string;
  tip?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  /** Where it changes nothing: marked, and a double click goes there. */
  middle?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

/**
 * A small fader on its side. Browsers move a slider the moment a finger lands
 * on it, also when that finger is on its way up or down the page. So a touch
 * counts once it has gone sideways, or has come up again where it landed; one
 * that turns out to scroll changes nothing.
 */
export function Fader({
  id,
  name,
  text,
  tip,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  middle,
  disabled = false,
  onChange,
}: FaderProps) {
  const touch = useRef<{ from: number; last: number } | 'landed' | null>(null);

  const move = (to: number) => {
    if (touch.current !== null) {
      if (touch.current === 'landed') touch.current = { from: to, last: to };
      touch.current.last = to;
      if (Math.abs(to - touch.current.from) <= MEANT * (max - min)) return;
      touch.current = null;
    }
    onChange(to);
  };
  const lift = () => {
    if (touch.current !== null && touch.current !== 'landed') onChange(touch.current.last);
    touch.current = null;
  };

  return (
    <input
      id={id}
      className={styles.slider}
      data-middle={middle !== undefined}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      aria-label={name}
      aria-valuetext={text}
      title={tip}
      onPointerDown={(event) => {
        touch.current = event.pointerType === 'touch' ? 'landed' : null;
      }}
      onPointerUp={lift}
      onPointerCancel={() => {
        touch.current = null;
      }}
      onChange={(event) => move(event.currentTarget.valueAsNumber)}
      onDoubleClick={middle === undefined ? undefined : () => onChange(middle)}
    />
  );
}
