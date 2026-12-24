import type { ReactNode } from 'react';
import styles from './controls.module.css';

/** The marks of the Tracks view. */
export type IconName =
  | 'add'
  | 'automation'
  | 'back'
  | 'bin'
  | 'click'
  | 'clip'
  | 'cycle'
  | 'down'
  | 'duplicate'
  | 'effects'
  | 'export'
  | 'import'
  | 'input'
  | 'loop'
  | 'master'
  | 'minus'
  | 'more'
  | 'notes'
  | 'pad'
  | 'keyboard'
  | 'keep'
  | 'midi'
  | 'tidy'
  | 'close'
  | 'place'
  | 'play'
  | 'record'
  | 'recordings'
  | 'redo'
  | 'split'
  | 'stop'
  | 'undo'
  | 'up'
  | 'zoom-in'
  | 'zoom-out';

/*
 * Drawn on the app's 24-unit grid with one round line, 2.5 units wide, which is
 * the weight the interface marks in ui/components have. Play, stop and the lamp
 * are solid, as they are on every transport in the app.
 */
const ICONS: Record<IconName, ReactNode> = {
  add: <path d="M12 5v14M5 12h14" />,
  // A line that changes along the way, and two of the points it goes through.
  automation: (
    <>
      <path d="M3.5 18 9.5 8.5 15 13.5 20.5 5.5" />
      <circle className={styles.solid} cx="9.5" cy="8.5" r="2.2" />
      <circle className={styles.solid} cx="15" cy="13.5" r="2.2" />
    </>
  ),
  back: (
    <>
      <path d="M5.5 5.5v13" />
      <path className={styles.solid} d="M18.5 6v12L9.5 12z" />
    </>
  ),
  bin: <path d="M4.5 7h15M9.5 4h5M6.5 7l.9 12.5h9.2L17.5 7M10.3 11v4.5M13.7 11v4.5" />,
  // A metronome: its case, and the arm swung to one side.
  click: <path d="M9 4h6l3.5 16h-13zM12 15.5 18.5 6M7 15.5h10" />,
  // A clip with a sound in it.
  clip: <path d="M4 5.5h16v13H4zM8 11v2M12 9v6M16 10.5v3" />,
  // Round and round between two ends.
  cycle: (
    <path d="M4 11.5V10a3 3 0 0 1 3-3h12M16 4l3 3-3 3M20 12.5V14a3 3 0 0 1-3 3H5M8 20l-3-3 3-3" />
  ),
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  duplicate: <path d="M4.5 8.5h11v11h-11zM8.5 4.5h11v11" />,
  // Three knobs of a mixer, each set its own way.
  effects: (
    <path d="M4 7h3.5M12.5 7H20M4 12h9.5M18.5 12H20M4 17h1.5M10.5 17H20M10 4.8v4.4M16 9.8v4.4M8 14.8v4.4" />
  ),
  export: <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 14.5v5h15v-5" />,
  import: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M4.5 14.5v5h15v-5" />,
  input: (
    <path d="M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
  ),
  // Four pads, one of them a plus: put a loop in.
  loop: <path d="M4.5 4.5h5v5h-5zM14.5 4.5h5v5h-5zM4.5 14.5h5v5h-5zM17 14v6M14 17h6" />,
  // Sound coming up to a ceiling and no further.
  master: <path d="M4 4.5h16M6 13v6M10 9v10M14 11v8M18 9v10" />,
  minus: <path d="M5 12h14" />,
  more: <path d="M7 10l5 5 5-5" />,
  // Notes of a piano roll, one after another.
  notes: <path d="M4 17.5h5M9.5 12h5M15 6.5h5M4 7h2M18 17.5h2" />,
  // A pad with a sound on it.
  pad: (
    <path d="M7 3.5h10a3.5 3.5 0 0 1 3.5 3.5v10a3.5 3.5 0 0 1-3.5 3.5H7A3.5 3.5 0 0 1 3.5 17V7A3.5 3.5 0 0 1 7 3.5zM8 11v2M12 8.5v7M16 10.5v3" />
  ),
  keyboard: <path d="M4 5.5h16v13H4zM9.3 5.5v7M14.7 5.5v7M9.3 12.5v6M14.7 12.5v6" />,
  // A shelf with things put on it.
  keep: <path d="M4 19.5h16M6.5 15.5v-11M11 15.5v-11M14.8 5.2l3.4 10" />,
  // The round plug of a MIDI lead, with its pins.
  midi: (
    <>
      <path d="M12 3.5a8.5 8.5 0 1 1 0 17 8.5 8.5 0 0 1 0-17z" />
      <path d="M8 13v.01M9.5 9.2v.01M14.5 9.2v.01M16 13v.01M12 15.5v.01" />
    </>
  ),
  // Marks pulled onto a line.
  tidy: <path d="M12 3.5v17M4 8h4.5M6.5 5.8 8.7 8l-2.2 2.2M20 16h-4.5M17.5 13.8 15.3 16l2.2 2.2" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  // A clip coming down onto the line.
  place: <path d="M12 3.5v8M8.5 8.5l3.5 3.5 3.5-3.5M4 16h16v4H4z" />,
  play: (
    <path
      className={styles.solid}
      d="M8.5 5.6v12.8a.6.6 0 0 0 .92.5l9.9-6.4a.6.6 0 0 0 0-1L9.42 5.1a.6.6 0 0 0-.92.5Z"
    />
  ),
  record: <circle className={styles.solid} cx="12" cy="12" r="6.5" />,
  recordings: <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3" />,
  redo: <path d="M20 9H10a5.5 5.5 0 0 0 0 11h5M16 5l4 4-4 4" />,
  // One clip, cut in two.
  split: <path d="M8.5 7H4v10h4.5M15.5 7H20v10h-4.5M12 3.5v17" />,
  stop: <rect className={styles.solid} x="6.5" y="6.5" width="11" height="11" rx="1.5" />,
  undo: <path d="M4 9h10a5.5 5.5 0 0 1 0 11H9M8 5 4 9l4 4" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  'zoom-in': (
    <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5 20 20M10.5 8v5M8 10.5h5" />
  ),
  'zoom-out': <path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.5 20 20M8 10.5h5" />,
};

/** A drawn mark. Its parent decides the size and the colour, and gives it its name. */
export function Icon({ name }: { name: IconName }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}
