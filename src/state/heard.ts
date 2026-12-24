/** What a song sounds like comes from these and nothing else, so that it can be known whether it still does. */
import type { StudioProject } from '@/studio';
import { isSilentLane } from '@/studio/pattern';
import { audibleTracks, type SongDoc } from '@/studio/tracks';

export interface Heard {
  /** One and the same of these is the same song, without a closer look. */
  readonly from: readonly unknown[];
  parts(): readonly unknown[];
}

/** By what the parts are made of, not by whether they are one and the same. */
function alike(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [mine, its] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(mine).filter((key) => mine[key] !== undefined);
  const count = Object.keys(its).filter((key) => its[key] !== undefined).length;
  return keys.length === count && keys.every((key) => alike(mine[key], its[key]));
}

/** The tracks that sound, whatever they are called and wherever they stand. */
function tracksOf({ tracks }: SongDoc) {
  const heard = audibleTracks(tracks);
  return tracks
    .filter(({ id, clips }) => heard.has(id) && clips.length > 0)
    .map((track) => ({ ...track, name: '', muted: false, soloed: false }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Of the beat, only the loops that these tracks play, and the pads those strike. */
function beatOf(project: StudioProject, tracks: ReturnType<typeof tracksOf>) {
  const slots = new Set(
    tracks.flatMap((track) => (track.kind === 'drums' ? track.clips.map((clip) => clip.slot) : [])),
  );
  const loops = project.slots.map((loop, slot) =>
    slots.has(slot)
      ? {
          bars: loop.bars,
          patterns: loop.layers.flatMap(({ pattern, muted }) => (muted ? [] : [pattern])),
        }
      : null,
  );
  const struck = (pad: number) =>
    loops.some((loop) => loop?.patterns.some(({ lanes }) => !isSilentLane(lanes[pad] ?? [])));
  const pads = Array.from(project.pads ?? [], (own, pad) =>
    own && struck(pad) ? { ...own, name: '', pad } : null,
  ).filter((own) => own !== null);
  return { bpm: project.bpm, swing: project.swing, kit: project.kitId, loops, pads };
}

export function heardOf(song: SongDoc, project: StudioProject): Heard {
  const { tracks, scale, space, master } = song;
  let parts: readonly unknown[] | null = null;
  return {
    from: [tracks, scale, space, master, project],
    parts() {
      if (!parts) {
        const sounding = tracksOf(song);
        parts = [sounding, scale, space, master, beatOf(project, sounding)];
      }
      return parts;
    },
  };
}

/**
 * Whether two songs, or one song at two times, come out the same. What an undo
 * brings back is the same again, and so is a mute that is switched off again.
 * Cheap: an edit leaves most of a song as it was, and that is not looked into.
 */
export function soundsTheSame(a: Heard, b: Heard): boolean {
  return a.from.every((part, i) => part === b.from[i]) || alike(a.parts(), b.parts());
}
