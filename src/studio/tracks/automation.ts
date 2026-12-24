/** Drawing the lines that change a track along the song. Pure, like edit.ts. */
import { clamp } from '@/lib/audio-math';
import { RIDE_UNITY, type RideParam } from '@/engine/fx/types';
import { mapTrack } from './edit';
import { newId } from './ids';
import { MAX_LINE_POINTS, type AutomationPoint, type Track, type Tracks } from './types';

type Place = Pick<AutomationPoint, 'beat' | 'value'>;

/** Past the end of any song: the same limit songs are read with. */
const LAST_BEAT = 1e6;

function withLine(
  tracks: Tracks,
  trackId: string,
  param: RideParam,
  change: (points: readonly AutomationPoint[]) => readonly AutomationPoint[],
): Tracks {
  return mapTrack(tracks, trackId, (track) => {
    const was = track.automation[param] ?? [];
    const points = change(was);
    if (points === was) return track;
    const automation = { ...track.automation };
    if (points.length > 0) automation[param] = points;
    else delete automation[param];
    return { ...track, automation };
  });
}

function inReach(param: RideParam, { beat, value }: Place, from = 0, to = LAST_BEAT): Place | null {
  if (!Number.isFinite(beat) || !Number.isFinite(value)) return null;
  return { beat: clamp(beat, from, to), value: clamp(value, param === 'pan' ? -1 : 0, 1) };
}

/** Behind any point already on that beat, so that the line jumps there to the new one. */
export function addPoint(
  tracks: Tracks,
  trackId: string,
  param: RideParam,
  at: Place,
  id = newId(),
): Tracks {
  const place = inReach(param, at);
  if (!place) return tracks;
  return withLine(tracks, trackId, param, (points) => {
    if (points.length >= MAX_LINE_POINTS) return points;
    const next = points.findIndex((point) => point.beat > place.beat);
    const index = next < 0 ? points.length : next;
    return [...points.slice(0, index), { id, ...place }, ...points.slice(index)];
  });
}

/** A point stops at its neighbours: lines never go back in time. */
export function movePoint(
  tracks: Tracks,
  trackId: string,
  param: RideParam,
  pointId: string,
  to: Place,
): Tracks {
  return withLine(tracks, trackId, param, (points) => {
    const index = points.findIndex((point) => point.id === pointId);
    const was = points[index];
    const place = inReach(param, to, points[index - 1]?.beat, points[index + 1]?.beat);
    if (!was || !place || (place.beat === was.beat && place.value === was.value)) return points;
    return points.map((point) => (point === was ? { ...point, ...place } : point));
  });
}

export function removePoint(
  tracks: Tracks,
  trackId: string,
  param: RideParam,
  pointId: string,
): Tracks {
  return withLine(tracks, trackId, param, (points) => {
    const rest = points.filter((point) => point.id !== pointId);
    return rest.length === points.length ? points : rest;
  });
}

export function clearLine(tracks: Tracks, trackId: string, param: RideParam): Tracks {
  return withLine(tracks, trackId, param, (points) => (points.length === 0 ? points : []));
}

/** How high a line is at a beat. Null for a line with no points. */
export function lineAt(points: readonly AutomationPoint[], beat: number): number | null {
  // The first point after `beat`. Halving, because lines are drawn pixel by pixel.
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle]!.beat > beat) high = middle;
    else low = middle + 1;
  }
  const before = points[low - 1];
  const after = points[low];
  if (!before || !after) return (before ?? after)?.value ?? null;
  const along = (beat - before.beat) / (after.beat - before.beat);
  return before.value + (after.value - before.value) * along;
}

/** Where a line would lie if it had no points: what the track does without it. */
export function restValue(track: Track, param: RideParam): number {
  switch (param) {
    case 'volume':
      return RIDE_UNITY;
    case 'pan':
      return track.pan;
    default:
      return track.effects[param];
  }
}
