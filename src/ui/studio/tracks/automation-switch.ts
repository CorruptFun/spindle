import type { RideParam } from '@/engine/fx/types';
import { useTracks } from '@/state/tracks';

/** The lines that can be drawn, as they are written on the screen. */
export const LINES: readonly { readonly value: RideParam; readonly name: string }[] = [
  { value: 'volume', name: 'Volume' },
  { value: 'pan', name: 'Pan' },
  { value: 'reverb', name: 'Reverb' },
  { value: 'delay', name: 'Delay' },
];

/** Kept while the app is open, so that it comes back to the line that was being drawn. */
let last: RideParam = 'volume';

/** From the clips to the lines drawn over them, and back. Not into them while recording. */
export function toggleAutomation(): void {
  const { automation, recording, showAutomation } = useTracks.getState();
  if (automation !== null) {
    last = automation;
    showAutomation(null);
  } else if (recording === 'off') {
    showAutomation(last);
  }
}
