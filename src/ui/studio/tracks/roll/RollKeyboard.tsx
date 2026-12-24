import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { midiSupported } from '@/controllers';
import { octaveRange } from '@/piano/layout';
import { noteName } from '@/piano/notes';
import { octavesThatFit } from '@/piano/window';
import { onOutsideKey, usePiano } from '@/state/piano';
import { useTracks } from '@/state/tracks';
import { Keyboard, type KeyboardHandle } from '@/ui/piano/Keyboard';
import { keyCapsFrom } from '@/ui/piano/keys';
import { usePianoKeys } from '@/ui/piano/use-piano-keys';
import { Cap } from '../controls';
import styles from './PianoRoll.module.css';

const MOST_OCTAVES = 4;
/** The lowest and highest C a keyboard can begin on. */
const LOWEST_C = 24;
const HIGHEST_KEY = 108;
const NONE: readonly never[] = [];

interface RollKeyboardProps {
  home: number;
  letters: boolean;
  /** The key at its left, whenever that is another one. */
  onFirst: (midi: number) => void;
  /** A key of it goes down or comes up. */
  onKey: (midi: number, down: boolean) => void;
}

/** The keyboard that plays the track: with fingers, the computer's letter keys, or a MIDI keyboard. */
export function RollKeyboard({ home, letters, onFirst, onKey }: RollKeyboardProps) {
  const frame = useRef<HTMLDivElement>(null);
  const keys = useRef<KeyboardHandle>(null);
  const [octaves, setOctaves] = useState(2);
  const [shift, setShift] = useState(0);
  const playNote = useTracks((state) => state.playNote);
  const releaseNote = useTracks((state) => state.releaseNote);
  const midi = usePiano((state) => state.midi);
  const toggleMidi = usePiano((state) => state.toggleMidi);

  useEffect(() => {
    if (!frame.current) return;
    const measure = new ResizeObserver(([entry]) => {
      if (entry) setOctaves(octavesThatFit(entry.contentRect.width, MOST_OCTAVES));
    });
    measure.observe(frame.current);
    return () => measure.disconnect();
  }, []);

  const top = Math.floor((HIGHEST_KEY - octaves * 12) / 12) * 12;
  const low = Math.min(top, Math.max(LOWEST_C, home + shift * 12));
  const range = useMemo(() => octaveRange(low, octaves), [low, octaves]);
  const move = useCallback(
    (by: -1 | 1) => setShift((Math.min(top, Math.max(LOWEST_C, low + by * 12)) - home) / 12),
    [home, low, top],
  );

  useLayoutEffect(() => onFirst(low), [low, onFirst]);

  const press = useCallback(
    (note: number) => {
      playNote(note);
      onKey(note, true);
    },
    [onKey, playNote],
  );
  const letGo = useCallback(
    (note: number) => {
      releaseNote(note);
      onKey(note, false);
    },
    [onKey, releaseNote],
  );

  const caps = useMemo(
    () => (letters ? keyCapsFrom(low, range.low, range.high) : undefined),
    [letters, low, range],
  );
  usePianoKeys(true, {
    features: { listen: false, octaveShift: true },
    base: low,
    onNoteDown: (note) => {
      press(note);
      keys.current?.setDown(note, true);
    },
    onNoteUp: (note) => {
      letGo(note);
      keys.current?.setDown(note, false);
    },
    onListen: () => undefined,
    onOctave: move,
  });
  useEffect(() => onOutsideKey((note, down) => keys.current?.setDown(note, down)), []);

  return (
    <div className={styles.playing} role="group" aria-label="Keyboard" data-roll-keyboard="">
      <div className={styles.beside}>
        <Cap
          icon="down"
          label={`Lower. The keyboard starts at ${noteName(low)}`}
          enabled={low > LOWEST_C}
          onPress={() => move(-1)}
        />
        <Cap icon="up" label="Higher" enabled={low < top} onPress={() => move(1)} />
        {midiSupported() && (
          <Cap
            icon="midi"
            label="MIDI keyboard"
            pressed={midi === 'on'}
            busy={midi === 'asking'}
            onPress={() => void toggleMidi()}
          />
        )}
      </div>
      <div ref={frame} className={styles.keyboard}>
        <Keyboard
          ref={keys}
          range={range}
          lit={NONE}
          upcoming={NONE}
          showNames
          keyCaps={caps}
          onDown={press}
          onUp={letGo}
        />
      </div>
    </div>
  );
}
