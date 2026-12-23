import { useEffect, useLayoutEffect, useRef } from 'react';
import { takesKeys } from '@/ui/studio/keys';
import { pianoKey, type PianoKeyFeatures } from './keys';

export interface PianoKeyActions {
  features: PianoKeyFeatures;
  /** The C the home row starts on. */
  base: number;
  /** A note's key went down, and later came back up. */
  onNoteDown: (midi: number) => void;
  onNoteUp: (midi: number) => void;
  onListen: () => void;
  onOctave: (by: -1 | 1) => void;
}

/** The focus is somewhere that uses the keyboard itself, or a sheet is open over the room. */
function keysAreElsewhere(event: KeyboardEvent): boolean {
  if (document.querySelector('dialog[open]')) return true;
  // A slider wants arrows, not letters: a volume just set does not silence the keys.
  if (event.target instanceof HTMLInputElement && event.target.type === 'range') return false;
  return event.target instanceof Element && takesKeys(event.target);
}

/**
 * The Piano room's keys on a computer keyboard (the map is in `keys.ts`), for
 * as long as the room is on screen. A note is held for as long as its key is:
 * the note that went down is remembered with the key, so it is the same note
 * that comes up even if the keyboard has been moved an octave in between.
 */
export function usePianoKeys(enabled: boolean, actions: PianoKeyActions): void {
  const latest = useRef(actions);

  useLayoutEffect(() => {
    latest.current = actions;
  });

  useEffect(() => {
    if (!enabled) return;

    /** Keys that went down as ours and have not come up yet, and the note each holds. */
    const down = new Map<string, number | null>();
    const nameOf = (event: KeyboardEvent) => event.code || event.key;

    // A key let go while something else has the keyboard never comes up here.
    const letGo = () => {
      for (const midi of down.values()) {
        if (midi !== null) latest.current.onNoteUp(midi);
      }
      down.clear();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      // While Cmd is held a Mac does not say when other keys come up: let go of them now.
      if (event.key === 'Meta') letGo();
      if (event.defaultPrevented || event.isComposing) return;
      if (keysAreElsewhere(event)) return;
      const act = latest.current;
      const key = pianoKey(event, act.features);
      if (!key) return;

      event.preventDefault();
      // A held key is one press: its note is not struck again.
      if (event.repeat) return;
      const midi = key.kind === 'note' ? act.base + key.steps : null;
      down.set(nameOf(event), midi);

      if (midi !== null) act.onNoteDown(midi);
      else if (key.kind === 'listen') act.onListen();
      else if (key.kind === 'octave') act.onOctave(key.by);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      const name = nameOf(event);
      const midi = down.get(name);
      if (midi === undefined) return;
      down.delete(name);
      // Some browsers press a focused button when Space comes up, not when it goes down.
      event.preventDefault();
      if (midi !== null) latest.current.onNoteUp(midi);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', letGo);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', letGo);
      letGo();
    };
  }, [enabled]);
}
