import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef } from 'react';
import type {
  AnimationEvent,
  CSSProperties,
  KeyboardEvent,
  MouseEvent,
  PointerEvent,
  Ref,
} from 'react';
import { BLACK_HEIGHT, keyAtPoint, layoutKeys, type KeyRange } from '@/piano/layout';
import { letterOf, spokenName } from '@/piano/notes';
import type { Hand, LessonNote } from '@/piano/types';
import { handStyle } from '@/ui/theme/hand-colors';
import styles from './Keyboard.module.css';

/** A key that is lit and waiting to be played. */
export interface LitKey {
  readonly midi: number;
  readonly hand: Hand;
  /** The finger to use, 1 (thumb) to 5, where the lesson knows it. */
  readonly finger: number | null;
}

/** What the room can do to the keys from outside them. */
export interface KeyboardHandle {
  /**
   * A key moved by something other than a finger on this keyboard (a MIDI
   * keyboard, the computer keyboard, the app playing a tune): it goes down or
   * comes up on screen. This makes no sound. With a hand, the key is also lit
   * in that hand's colour for as long as it is down: the app showing how a
   * tune goes.
   */
  setDown: (midi: number, down: boolean, hand?: Hand) => void;
  /** Let go of every key held from outside. */
  releaseAll: () => void;
  /** A ripple of light along the keys: a lesson was finished. */
  sweep: () => void;
}

interface KeyboardProps {
  /** The stretch of piano to show. */
  range: KeyRange;
  /** The keys that are lit and waiting. */
  lit: readonly LitKey[];
  /** A glimpse of the keys that come after those. */
  upcoming: readonly LessonNote[];
  /** Print each white key's letter on it. */
  showNames: boolean;
  /** The computer key that plays each note, printed on it as a key cap. */
  keyCaps?: ReadonlyMap<number, string>;
  /** A key went down. Fires on the press itself, not on a click, so there is no delay. */
  onDown: (midi: number) => void;
  onUp: (midi: number) => void;
  ref?: Ref<KeyboardHandle>;
}

/** What holds a key down when it is not a finger on the glass. */
const OUTSIDE = 'outside';
const ENTER = 'enter';
/** A key played by assistive technology has no lift of its own: it is let go after this long. */
const CLICK_HOLD_MS = 320;

/** Put out the light the app gave a key while it showed a tune. */
function unlight(cell: HTMLElement): void {
  cell.removeAttribute('data-glow');
  cell.style.removeProperty('--glow');
}

/**
 * The piano keys. A key answers on the press itself: it goes down in the same
 * event, before React or the audio has done anything. Every finger is its own
 * pointer, so chords work, and a finger that slides along the keys plays each
 * one it crosses. Lit keys show what to play next, in the colour of the hand
 * that plays them.
 */
export function Keyboard({
  range,
  lit,
  upcoming,
  showNames,
  keyCaps,
  onDown,
  onUp,
  ref,
}: KeyboardProps) {
  const places = useMemo(() => layoutKeys(range), [range]);
  const bed = useRef<HTMLDivElement>(null);
  const cells = useRef(new Map<number, HTMLButtonElement>());
  /** Fingers, keys or outside players holding each key down. */
  const holders = useRef(new Map<number, Set<string>>());
  /** The key under each finger that is on the glass. */
  const fingers = useRef(new Map<number, number | null>());
  const onDownRef = useRef(onDown);
  const onUpRef = useRef(onUp);

  useLayoutEffect(() => {
    onDownRef.current = onDown;
    onUpRef.current = onUp;
  });

  const press = (midi: number, holder: string): boolean => {
    let set = holders.current.get(midi);
    if (!set) {
      set = new Set();
      holders.current.set(midi, set);
    }
    const first = set.size === 0;
    set.add(holder);
    cells.current.get(midi)?.setAttribute('data-down', 'true');
    return first;
  };

  const lift = (midi: number, holder: string): boolean => {
    const set = holders.current.get(midi);
    if (!set?.delete(holder)) return false;
    if (set.size > 0) return false;
    cells.current.get(midi)?.removeAttribute('data-down');
    return true;
  };

  // The keys on screen changed (another octave, a lesson's window), or the keyboard is going
  // away: nothing can still be held on a key that is no longer where it was.
  useEffect(() => {
    const held = holders.current;
    const touching = fingers.current;
    const shown = cells.current;
    return () => {
      for (const [midi, set] of held) {
        // Only a finger or a key press here made a sound that this keyboard has to end.
        const sounded = [...set].some((holder) => holder !== OUTSIDE);
        set.clear();
        const cell = shown.get(midi);
        if (cell) {
          cell.removeAttribute('data-down');
          unlight(cell);
        }
        if (sounded) onUpRef.current(midi);
      }
      held.clear();
      touching.clear();
    };
  }, [range]);

  useImperativeHandle(ref, () => ({
    setDown: (midi, down, hand) => {
      const cell = cells.current.get(midi);
      if (down) {
        press(midi, OUTSIDE);
        if (hand && cell) {
          cell.style.setProperty('--glow', `var(--hand-${hand})`);
          cell.setAttribute('data-glow', 'true');
        }
      } else {
        lift(midi, OUTSIDE);
        if (cell) unlight(cell);
      }
    },
    releaseAll: () => {
      for (const midi of [...holders.current.keys()]) lift(midi, OUTSIDE);
      for (const cell of cells.current.values()) unlight(cell);
    },
    sweep: () => {
      const element = bed.current;
      if (!element) return;
      // Taken off and put back, so a second sweep starts from the first key again.
      element.removeAttribute('data-sweep');
      void element.offsetWidth;
      element.setAttribute('data-sweep', 'true');
    },
  }));

  // The ripple is over when the light of the last key has faded.
  const onAnimationEnd = (event: AnimationEvent<HTMLDivElement>) => {
    const last = places[places.length - 1];
    const lastCell = last ? cells.current.get(last.midi) : undefined;
    if (lastCell && event.target instanceof Node && lastCell.contains(event.target)) {
      event.currentTarget.removeAttribute('data-sweep');
    }
  };

  /** The key under a finger, from where the finger is on the keyboard. */
  const keyUnder = (event: PointerEvent<HTMLDivElement>): number | null => {
    const element = event.currentTarget;
    const box = element.getBoundingClientRect();
    // The keys lie inside the bed's edge, so the edge is taken off before measuring.
    const width = element.clientWidth;
    const height = element.clientHeight;
    if (width <= 0 || height <= 0) return null;
    return keyAtPoint(
      places,
      (event.clientX - box.left - element.clientLeft) / width,
      (event.clientY - box.top - element.clientTop) / height,
    );
  };

  const moveFinger = (pointerId: number, midi: number | null) => {
    const holder = `pointer-${pointerId}`;
    const before = fingers.current.get(pointerId) ?? null;
    if (before === midi) return;
    fingers.current.set(pointerId, midi);
    if (before !== null && lift(before, holder)) onUp(before);
    if (midi !== null) {
      // Struck again even if another finger is already holding it, as on a real key that
      // has come back up far enough.
      press(midi, holder);
      onDown(midi);
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    // The lift comes back here even if the finger slides off the keyboard.
    event.currentTarget.setPointerCapture(event.pointerId);
    moveFinger(event.pointerId, keyUnder(event));
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!fingers.current.has(event.pointerId)) return;
    moveFinger(event.pointerId, keyUnder(event));
  };

  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (!fingers.current.has(event.pointerId)) return;
    moveFinger(event.pointerId, null);
    fingers.current.delete(event.pointerId);
  };

  // Tab stops once on the keyboard: on the key to play next, or failing that on the lowest
  // key. The arrow keys move along the keys from there.
  const tabStop = lit[0]?.midi ?? places[0]?.midi ?? null;

  const onKeyDown = (midi: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const next = midi + (event.key === 'ArrowRight' ? 1 : -1);
      const cell = cells.current.get(next);
      if (!cell) return;
      event.preventDefault();
      cell.focus();
      return;
    }
    if (event.key !== 'Enter') return;
    // Handled here, on the way down, so the browser's own click does not play it again.
    event.preventDefault();
    if (event.repeat) return;
    if (press(midi, ENTER)) onDown(midi);
  };

  const onKeyUp = (midi: number, event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (lift(midi, ENTER)) onUp(midi);
  };

  const letGoOfEnter = (midi: number) => {
    if (lift(midi, ENTER)) onUp(midi);
  };

  // A click with no pointer behind it comes from assistive technology: that plays the key too.
  const onClick = (midi: number, event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail !== 0) return;
    const holder = `click-${performance.now()}`;
    press(midi, holder);
    onDown(midi);
    window.setTimeout(() => {
      if (lift(midi, holder)) onUpRef.current(midi);
    }, CLICK_HOLD_MS);
  };

  const litAt = new Map(lit.map((key) => [key.midi, key]));
  const nextAt = new Map(upcoming.map((note) => [note.midi, note]));

  return (
    <div className={styles.frame}>
      <div
        ref={bed}
        className={styles.bed}
        role="group"
        aria-label="Piano keys"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onAnimationEnd={onAnimationEnd}
        onContextMenu={(event) => event.preventDefault()}
      >
        {places.map((place, index) => {
          const { midi } = place;
          const waiting = litAt.get(midi);
          // The glimpse of what comes next is not shown on a key that is itself lit.
          const next = waiting ? undefined : nextAt.get(midi);
          const hand = waiting?.hand ?? next?.hand;
          const keyCap = keyCaps?.get(midi);
          return (
            <button
              key={midi}
              ref={(element) => {
                if (element) cells.current.set(midi, element);
                else cells.current.delete(midi);
              }}
              type="button"
              className={styles.key}
              data-black={place.black}
              data-lit={waiting ? 'true' : undefined}
              data-next={next ? 'true' : undefined}
              style={
                {
                  left: `${place.left * 100}%`,
                  width: `${place.width * 100}%`,
                  height: place.black ? `${BLACK_HEIGHT * 100}%` : undefined,
                  '--order': index,
                  ...(hand ? handStyle(hand) : {}),
                } as CSSProperties
              }
              tabIndex={midi === tabStop ? 0 : -1}
              aria-label={waiting ? `${spokenName(midi)}, play this` : spokenName(midi)}
              aria-keyshortcuts={keyCap}
              onKeyDown={(event) => onKeyDown(midi, event)}
              onKeyUp={(event) => onKeyUp(midi, event)}
              onBlur={() => letGoOfEnter(midi)}
              onClick={(event) => onClick(midi, event)}
            >
              <span className={styles.body} aria-hidden="true">
                <span className={styles.light} />
                <span className={styles.marks}>
                  {waiting?.finger != null && (
                    <span className={styles.finger}>{waiting.finger}</span>
                  )}
                  {next && <span className={styles.next} />}
                  {keyCap !== undefined && <span className={styles.keyCap}>{keyCap}</span>}
                  {showNames && !place.black && (
                    <span className={styles.name}>{letterOf(midi)}</span>
                  )}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
