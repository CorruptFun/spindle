/** Which part of a recording a pad plays, and which part of it is on screen while that is chosen. */
import { clamp } from '@/lib/audio-math';
import { MAX_PAD_SEC, MIN_PAD_SEC } from '@/studio/pads';

export interface Stretch {
  readonly startSec: number;
  readonly lengthSec: number;
}

export interface View {
  readonly fromSec: number;
  readonly toSec: number;
}

/** What is taken hold of: an end, or the stretch as it is. */
export type Grip = 'start' | 'end' | 'whole';

/** Any closer, and there is nothing more to see. */
const LEAST_VIEW_SEC = 0.1;
/** At least this much more is shown than the sound itself: there must be somewhere to pull its ends to. */
const MARGIN = 1.25;

export const sizeOf = ({ fromSec, toSec }: View): number => toSec - fromSec;

export function moveGrip(
  { startSec, lengthSec }: Stretch,
  grip: Grip,
  bySec: number,
  totalSec: number,
): Stretch {
  const end = startSec + lengthSec;
  if (grip === 'whole') {
    return { startSec: clamp(startSec + bySec, 0, Math.max(0, totalSec - lengthSec)), lengthSec };
  }
  if (grip === 'end') {
    const longest = Math.min(MAX_PAD_SEC, totalSec - startSec);
    return { startSec, lengthSec: clamp(lengthSec + bySec, MIN_PAD_SEC, longest) };
  }
  const start = clamp(startSec + bySec, Math.max(0, end - MAX_PAD_SEC), end - MIN_PAD_SEC);
  return { startSec: start, lengthSec: end - start };
}

/** So much of the recording, with the stretch in the middle as far as the ends of the recording allow. */
function around({ startSec, lengthSec }: Stretch, wantedSec: number, totalSec: number): View {
  const size = Math.min(totalSec, Math.max(LEAST_VIEW_SEC, lengthSec * MARGIN, wantedSec));
  const fromSec = clamp(startSec + lengthSec / 2 - size / 2, 0, totalSec - size);
  return { fromSec, toSec: fromSec + size };
}

/** What to begin with: all of it, unless the sound would be a sliver in that. */
export function fitView(stretch: Stretch, totalSec: number): View {
  const near = Math.max(1, stretch.lengthSec * 2);
  return around(stretch, totalSec <= near * 2 ? totalSec : near, totalSec);
}

export function zoomView(view: View, stretch: Stretch, totalSec: number, closer: 1 | -1): View {
  return around(stretch, sizeOf(view) * (closer === 1 ? 0.5 : 2), totalSec);
}

/** The same view, unless the stretch has left it. */
export function showStretch(view: View, stretch: Stretch, totalSec: number): View {
  const inside =
    stretch.startSec >= view.fromSec && stretch.startSec + stretch.lengthSec <= view.toSec + 1e-6;
  return inside ? view : around(stretch, sizeOf(view), totalSec);
}
