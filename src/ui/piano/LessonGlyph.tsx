import type { ReactNode } from 'react';
import type { KeysVoiceId } from '@/engine/keys/types';
import type { LessonGlyph as Glyph } from '@/piano/types';
import styles from './LessonGlyph.module.css';

/*
 * Pictures for the Piano room, drawn on the same 24-unit grid and at the same
 * weight as the track glyphs: a shape is filled and then traced with a 2-unit
 * round-joined line of the same colour, so every corner is equally soft; a
 * line on its own is 2 units wide with round ends.
 */
const solid = {
  fill: 'currentColor',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinejoin: 'round',
} as const;

const line = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

/** Three white keys and the two black keys between them. */
const KEYS = (
  <>
    <rect x="4" y="5" width="16" height="14" rx="1.5" {...line} />
    <path d="M9.3 13.5V19M14.7 13.5V19" {...line} strokeWidth={1.5} />
    <path d="M8 5h2.6v7.5H8zM13.4 5H16v7.5h-2.6z" fill="currentColor" />
  </>
);

const GLYPHS: Record<Glyph, ReactNode> = {
  // A gambrel roof over a wide door.
  barn: (
    <path
      {...solid}
      fillRule="evenodd"
      d="M5 19.5V11l2.5-4L12 4.5 16.5 7l2.5 4v8.5ZM9.5 20.5v-6h5v6Z"
    />
  ),
  // A hull, a mast, and two sails.
  boat: (
    <>
      <path {...solid} d="M4 16h16l-2.5 4h-11Z" />
      <path {...solid} d="M13 5v8h5.5Z" />
      <path {...solid} d="M10.5 7.5V13h-4Z" />
    </>
  ),
  // A roadway over one round arch.
  bridge: <path {...solid} d="M4 18.5v-9h16v9h-3.5v-1a4.5 4.5 0 0 0-9 0v1Z" />,
  // A bun fresh from the oven, with steam rising from it. (A cross on a round bun reads as "add".)
  bun: (
    <>
      <path {...solid} d="M5 19.5v-1.5a7 7 0 0 1 14 0v1.5Z" />
      <path {...line} d="M9.5 3.5c-1 1.1 1 2.1 0 3.5M14.5 3.5c-1 1.1 1 2.1 0 3.5" />
    </>
  ),
  // A cake with three candles.
  cake: (
    <>
      <path {...solid} d="M5 13h14v7H5z" />
      <path {...line} d="M8 9.5V10M12 9.5V10M16 9.5V10" />
      <path {...line} d="M8 5.5v.1M12 5.5v.1M16 5.5v.1" />
    </>
  ),
  // Three notes on one stem: keys that go down together.
  chord: (
    <>
      <path {...line} d="M14.5 17V4.5" />
      <ellipse {...solid} cx="10.5" cy="17.5" rx="2.6" ry="1.9" />
      <ellipse {...solid} cx="10.5" cy="12.5" rx="2.6" ry="1.9" />
      <ellipse {...solid} cx="10.5" cy="7.5" rx="2.6" ry="1.9" />
    </>
  ),
  // An open hand.
  hands: (
    <>
      <path {...line} d="M8.5 11V6M11.5 10V4.5M14.5 10V5M17.5 11.5V7.5M6.5 14.5 4.5 12" />
      <path {...solid} d="M7.5 12.5h10v3a5 5 0 0 1-5 5h-0a5 5 0 0 1-5-5Z" />
    </>
  ),
  // A round hat with a brim.
  hat: (
    <>
      <path {...solid} d="M8 15.5V11a4 4 0 0 1 8 0v4.5Z" />
      <path {...line} d="M4.5 17.5h15" />
    </>
  ),
  heart: <path {...solid} d="M12 19.5 5.6 13a4 4 0 0 1 5.6-5.7l.8.8.8-.8A4 4 0 0 1 18.4 13Z" />,
  keys: KEYS,
  // A woolly body on two legs, with a head.
  lamb: (
    <>
      <path {...line} d="M9.5 16.5V20M14 16.5V20" />
      <circle {...solid} cx="8.5" cy="12" r="3" />
      <circle {...solid} cx="12" cy="10" r="3" />
      <circle {...solid} cx="12.5" cy="13.5" r="3" />
      <circle {...solid} cx="15.5" cy="11.5" r="2.5" />
      <ellipse {...solid} cx="19.3" cy="9" rx="1.2" ry="1.8" />
    </>
  ),
  moon: <path {...solid} d="M15 4.5A7.5 7.5 0 1 0 19.5 15 6.5 6.5 0 0 1 15 4.5Z" />,
  // Steps going up: a scale.
  stairs: <path {...solid} d="M4.5 19.5v-3.75h3.75V12H12V8.25h3.75V4.5h3.75v15Z" />,
  star: (
    <path
      {...solid}
      d="M12 3.7 14.6 9.1 20.5 9.9 16.2 14 17.3 19.8 12 17 6.7 19.8 7.8 14 3.5 9.9 9.4 9.1Z"
    />
  ),
  // A round sun with its rays.
  sun: (
    <>
      <circle {...solid} cx="12" cy="12" r="3.5" />
      <path
        {...line}
        d="M12 3.5v1.5M12 19v1.5M3.5 12H5M19 12h1.5M6 6l1 1M17 17l1 1M6 18l1-1M17 7l1-1"
      />
    </>
  ),
  // A fir tree: the one that goes with jingling bells.
  tree: <path {...solid} d="M12 4 8 9.5h2L6.5 15H11v4.5h2V15h4.5L14 9.5h2Z" />,
};

interface LessonGlyphProps {
  glyph: Glyph;
}

/** The picture that stands for a lesson, so it can be chosen without reading. Sized by its parent. */
export function LessonGlyph({ glyph }: LessonGlyphProps) {
  return (
    <svg className={styles.glyph} viewBox="0 0 24 24" aria-hidden="true">
      {GLYPHS[glyph]}
    </svg>
  );
}

const VOICES: Record<KeysVoiceId, ReactNode> = {
  piano: KEYS,
  // A bolt of lightning.
  electric: <path {...solid} d="M13.5 4 7 13h4.5l-1 7L17 11h-4.5Z" />,
  // Organ pipes, each a different height.
  organ: <path {...line} strokeWidth={3} d="M6.5 19.5v-9M12 19.5V4.5M17.5 19.5v-12" />,
  // A bell and its clapper.
  bells: (
    <>
      <path
        {...solid}
        d="M12 4.5c-3 0-4.5 2.2-4.5 5.5v3.5L5.5 16.5h13l-2-3V10c0-3.3-1.5-5.5-4.5-5.5Z"
      />
      <path {...line} d="M12 19.9v.1" />
    </>
  ),
};

/** The picture that stands for one of the keyboard's sounds. */
export function VoiceGlyph({ voice }: { voice: KeysVoiceId }) {
  return (
    <svg className={styles.glyph} viewBox="0 0 24 24" aria-hidden="true">
      {VOICES[voice]}
    </svg>
  );
}

/** Interface marks for the Piano room, on the same grid. */
export type PianoMarkName = 'pedal' | 'plug' | 'star' | 'starOff';

const MARKS: Record<PianoMarkName, ReactNode> = {
  // A foot pedal seen from the side, pressed towards the floor.
  pedal: (
    <>
      <path {...line} d="M4.5 18.5h15" />
      <path {...solid} d="M6.5 15.5 16 9.5l2 2.5-9 5Z" />
    </>
  ),
  // A plug: two pins, a body, and its lead.
  plug: (
    <>
      <path {...line} d="M9.5 4.5V8M14.5 4.5V8M12 16v4" />
      <path {...solid} d="M7.5 9h9v2.5a4.5 4.5 0 0 1-9 0Z" />
    </>
  ),
  star: (
    <path
      {...solid}
      d="M12 3.7 14.6 9.1 20.5 9.9 16.2 14 17.3 19.8 12 17 6.7 19.8 7.8 14 3.5 9.9 9.4 9.1Z"
    />
  ),
  // The same star, not yet earned: its outline only.
  starOff: (
    <path
      {...line}
      strokeWidth={1.5}
      d="M12 3.7 14.6 9.1 20.5 9.9 16.2 14 17.3 19.8 12 17 6.7 19.8 7.8 14 3.5 9.9 9.4 9.1Z"
    />
  ),
};

export function PianoMark({ name }: { name: PianoMarkName }) {
  return (
    <svg className={styles.glyph} viewBox="0 0 24 24" aria-hidden="true">
      {MARKS[name]}
    </svg>
  );
}
