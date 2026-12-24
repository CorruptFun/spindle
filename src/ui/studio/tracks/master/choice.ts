/** What the screens remember about loudness while the app is open. The song keeps only the gain. */
import { create } from 'zustand';
import { useTracks } from '@/state/tracks';
import { LOUDNESS_TARGETS } from '@/studio/tracks/master';
import { MIXED, type Choice } from './words';

interface Remembered {
  /** By song: the loudnesses that were asked for, the latest first. */
  choices: Partial<Record<string, readonly Choice[]>>;
  /** Songs that have been measured, so that it can be said that they have changed since. */
  measured: Partial<Record<string, true>>;
}

export const useRemembered = create<Remembered>(() => ({ choices: {}, measured: {} }));

useTracks.subscribe(({ loudness, song }) => {
  if (loudness && !useRemembered.getState().measured[song.id]) {
    useRemembered.setState(({ measured }) => ({ measured: { ...measured, [song.id]: true } }));
  }
});

/** As many as the store keeps readings of. */
const CHOICES = 8;
const NONE: readonly Choice[] = [];

/** What was asked for of the open song, the latest first. */
export function useChoices(): readonly Choice[] {
  const songId = useTracks((state) => state.song.id);
  return useRemembered((state) => state.choices[songId]) ?? NONE;
}

const remember = (songId: string, change: (choices: readonly Choice[]) => readonly Choice[]) =>
  useRemembered.setState(({ choices }) => ({
    choices: { ...choices, [songId]: change(choices[songId] ?? NONE).slice(0, CHOICES) },
  }));

/** One of the loudness chips: an id of LOUDNESS_TARGETS, or MIXED. */
export async function chooseLoudness(id: string): Promise<void> {
  const { song, setMaster, matchLoudness } = useTracks.getState();
  if (id === MIXED) {
    // A match that took no gain would be taken for what this is.
    remember(song.id, (choices) => choices.filter(({ gainDb }) => gainDb !== 0));
    if (song.master.on) setMaster({ gainDb: 0 });
    return;
  }
  const target = LOUDNESS_TARGETS.find((each) => each.id === id);
  if (!target) return;
  const result = await matchLoudness(target.lufs);
  if (!result) return;
  const now = useTracks.getState().song;
  remember(now.id, (choices) => [{ id, gainDb: now.master.gainDb, result }, ...choices]);
}
