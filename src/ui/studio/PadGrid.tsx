import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent, Ref } from 'react';
import { BANK_SIZE } from '@/engine/sampler/types';
import { usePads } from '@/state/pads';
import { padGoesRound, useStudio } from '@/state/studio';
import { familyStyle } from '@/ui/theme/family-colors';
import { heldPads } from './held-pads';
import { padLight } from './pad-light';
import { bankOf, spokenPad, type NamedPad } from './pad-names';
import styles from './PadGrid.module.css';
import { PadName } from './PadName';
import { askForSound } from './sampler-view';
import { Icon } from './tracks/icons';
import { useGlowLoop } from './use-glow-loop';
import { useShownBank } from './use-named-pads';

/** What the layout can do to the pads from outside them. */
export interface PadGridHandle {
  /** Hit a pad of any bank with a tap: it lights and sounds. */
  hit: (pad: number) => void;
  /** A key on the computer keyboard went down: the pad at that place of the bank shown goes down with it. */
  press: (place: number) => void;
  /** That key came back up. */
  release: (place: number) => void;
}

interface PadGridProps {
  /** Those of every bank, in order. The ones of the bank shown are on screen. */
  pads: readonly NamedPad[];
  /** How lit a pad is right now, 0..1. Read every frame while anything is lit. */
  readGlow: (pad: number) => number;
  /** A pad was hit by something that does not say when it is let go. */
  onHit: (pad: number) => void;
  /** The sequencer is running, so pads may light up without being touched: keep the frame loop awake. */
  running: boolean;
  /** The pad whose steps are being edited, if any. Shown as selected. */
  selected: number | null;
  /** Show each pad's name. Off in Play mode, where shape and colour do the work. */
  showNames: boolean;
  /** A small block beside other things, not the whole instrument: the name is printed on the pad. */
  compact?: boolean;
  /** The computer key that plays each pad, in pad order, shown on it as a key cap. */
  keyCaps?: readonly string[];
  /** For hits that come from outside the pads: the computer keyboard, a row's name in the grid. */
  ref?: Ref<PadGridHandle>;
}

/** A key press and the click the browser may still make from it are one hit, not two. */
const KEY_CLICK_WINDOW_MS = 400;
/** Full for a voice near the microphone, and never quite dark: it is listening. */
const INPUT_GAIN = 2;
const LISTENING_LIGHT = 0.3;

/**
 * Eight drum pads, four by two: those of the bank shown. A pad answers on the
 * press itself: it lights and goes down in the same frame, before React or the
 * audio has done anything. After that the light follows the sound (`readGlow`),
 * written straight to the page by one frame loop for all eight. Each finger is
 * its own pointer, so pads can be hit together, and a pad that is held sounds
 * until the last of them has left it. An empty pad cannot be hit: a tap on it
 * asks for a sound.
 */
export function PadGrid({
  pads,
  readGlow,
  onHit,
  running,
  selected,
  showNames,
  compact = false,
  keyCaps,
  ref,
}: PadGridProps) {
  const bank = useShownBank();
  const first = bank * BANK_SIZE;
  const recordingPad = usePads((state) => state.recordingPad);
  const readInputLevel = usePads((state) => state.readInputLevel);
  const cells = useRef<(HTMLButtonElement | null)[]>([]);
  const lights = useRef<(HTMLSpanElement | null)[]>([]);
  /** When each pad was last touched (performance.now() time), for the touch flash. */
  const touchedAt = useRef<number[]>([]);
  /** The light level on screen by place, so unchanged pads are not written. */
  const shown = useRef<number[]>([]);
  /** Whether what is on each place is going round, for those that a tap starts and stops. */
  const going = useRef<(boolean | null)[]>([]);
  const lastKeyHit = useRef(-Infinity);

  const paint = (place: number, level: number) => {
    if (shown.current[place] === level) return;
    shown.current[place] = level;
    const light = lights.current[place];
    if (light) light.style.opacity = level.toString();
  };

  /** A pad that goes round is a switch, and says whether it is on. */
  const say = (place: number, isGoing: boolean | null) => {
    if ((going.current[place] ?? null) === isGoing) return;
    going.current[place] = isGoing;
    const cell = cells.current[place];
    if (isGoing === null) cell?.removeAttribute('aria-pressed');
    else cell?.setAttribute('aria-pressed', String(isGoing));
  };

  const wake = useGlowLoop((now) => {
    let lit = false;
    for (let place = 0; place < BANK_SIZE; place++) {
      const pad = first + place;
      const isGoing = padGoesRound(pad);
      say(place, isGoing);
      if (isGoing) lit = true;
      const level =
        pad === recordingPad
          ? padLight(Math.max(LISTENING_LIGHT, readInputLevel() * INPUT_GAIN), Infinity)
          : padLight(readGlow(pad), now - (touchedAt.current[pad] ?? -Infinity));
      paint(place, level);
      if (level > 0 || pad === recordingPad) lit = true;
    }
    return lit;
  }, running);

  /** Whether the pad looks pressed down, for as long as it is on screen. */
  const showDown = useCallback(
    (pad: number, down: boolean) => {
      const cell = cells.current[pad - first];
      if (down) cell?.setAttribute('data-down', 'true');
      else cell?.removeAttribute('data-down');
    },
    [first],
  );
  const showDownRef = useRef(showDown);
  const [held] = useState(() =>
    heldPads({
      press: (pad) => {
        useStudio.getState().pressPad(pad);
        showDownRef.current(pad, true);
      },
      release: (pad) => {
        useStudio.getState().releasePad(pad);
        showDownRef.current(pad, false);
      },
    }),
  );

  useLayoutEffect(() => {
    showDownRef.current = showDown;
    // Another bank under the same fingers: what is held may not be on screen any more.
    for (let place = 0; place < BANK_SIZE; place++)
      showDown(first + place, held.has(first + place));
  }, [showDown, first, held]);

  useEffect(() => () => held.allUp(), [held]);

  /** Lit in this very event, before the engine is told. */
  const light = (pad: number) => {
    touchedAt.current[pad] = performance.now();
    paint(pad - first, 1);
    wake();
  };

  /** A hit that is held until its holder lets go. */
  const press = (pad: number, holder: string) => {
    if (pads[pad]?.empty) {
      useStudio.getState().selectPad(pad);
      return;
    }
    if (bankOf(pad) === bank) light(pad);
    held.down(holder, pad);
  };

  const hit = (pad: number) => {
    if (pads[pad]?.empty) {
      useStudio.getState().selectPad(pad);
      return;
    }
    if (bankOf(pad) === bank) light(pad);
    onHit(pad);
  };

  /** The way to put a sound on an empty pad, or to end the one it is waiting for. */
  const fill = (pad: number) => {
    const { recordingPad: waiting, stopRecordingPad } = usePads.getState();
    if (waiting === pad) void stopRecordingPad();
    else askForSound(pad);
  };

  // Made again on every render, so a hit from outside always reaches the latest `onHit`.
  useImperativeHandle(ref, () => ({
    hit,
    press: (place) => press(first + place, `outside-${place}`),
    release: (place) => held.up(`outside-${place}`),
  }));

  const onPointerDown = (pad: number, event: PointerEvent<HTMLButtonElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (pads[pad]?.empty) return;
    // The lift comes back to this pad even if the finger slides off it.
    event.currentTarget.setPointerCapture(event.pointerId);
    press(pad, `pointer-${event.pointerId}`);
  };

  const onPointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    held.up(`pointer-${event.pointerId}`);
  };

  const onKeyDown = (pad: number, event: KeyboardEvent<HTMLButtonElement>) => {
    // Space plays and stops the loop wherever the focus is (the Studio's key listener), so on
    // a pad it is not a hit, and neither is the click a browser may still make from it.
    if (event.key === ' ') {
      lastKeyHit.current = performance.now();
      return;
    }
    if (event.key !== 'Enter' || pads[pad]?.empty) return;
    // Handled here, on the way down, so the browser's own click does not hit again.
    event.preventDefault();
    if (event.repeat) return;
    lastKeyHit.current = performance.now();
    press(pad, 'key');
  };

  const onKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    held.up('key');
  };

  const onClick = (pad: number, event: MouseEvent<HTMLButtonElement>) => {
    if (event.detail === 0 && performance.now() - lastKeyHit.current < KEY_CLICK_WINDOW_MS) return;
    if (pads[pad]?.empty) fill(pad);
    // A click with no pointer behind it comes from assistive technology: that is a hit too.
    else if (event.detail === 0) hit(pad);
  };

  const label = (pad: NamedPad, index: number): string => {
    if (index === recordingPad) return `${pad.name}, recording. Stop`;
    return pad.empty ? `${spokenPad(pad)}. Put a sound on it` : spokenPad(pad);
  };

  return (
    <div className={styles.frame} data-compact={compact ? 'true' : undefined}>
      <div
        className={styles.grid}
        role="group"
        aria-label={bank === 0 ? 'Drum pads' : `Pads of bank ${bank + 1}`}
      >
        {pads.slice(first, first + BANK_SIZE).map((pad, place) => {
          const index = first + place;
          const keyCap = keyCaps?.[place];
          const nameOnPad = compact && showNames && !pad.empty;
          return (
            <button
              key={place}
              ref={(element) => {
                cells.current[place] = element;
              }}
              type="button"
              className={styles.cell}
              style={familyStyle(pad.family)}
              data-selected={selected === index}
              data-empty={pad.empty}
              data-recording={index === recordingPad ? 'true' : undefined}
              aria-label={label(pad, index)}
              aria-current={selected === index ? 'true' : undefined}
              aria-keyshortcuts={keyCap}
              onPointerDown={(event) => onPointerDown(index, event)}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onLostPointerCapture={onPointerEnd}
              onKeyDown={(event) => onKeyDown(index, event)}
              onKeyUp={onKeyUp}
              onBlur={() => held.up('key')}
              onClick={(event) => onClick(index, event)}
              onContextMenu={(event) => event.preventDefault()}
            >
              <span className={styles.pad} aria-hidden="true">
                <span
                  ref={(element) => {
                    lights.current[place] = element;
                  }}
                  className={styles.light}
                />
                {(keyCap !== undefined || nameOnPad) && (
                  <span className={styles.legend}>
                    {keyCap !== undefined && <span className={styles.keyCap}>{keyCap}</span>}
                    {nameOnPad && (
                      <span className={styles.face}>
                        <PadName name={pad.name} />
                      </span>
                    )}
                  </span>
                )}
                {pad.empty && index !== recordingPad && (
                  <span className={styles.add}>
                    <Icon name="add" />
                  </span>
                )}
                {showNames && pad.own && <span className={styles.own} data-own={pad.own} />}
              </span>
              {showNames && !compact && (
                <span className={styles.name} aria-hidden="true">
                  <PadName name={pad.name} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
