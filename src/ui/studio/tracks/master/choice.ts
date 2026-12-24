/** What the screens remember about loudness while the app is open. The song keeps only the gain. */
import { create } from 'zustand';
import { useTracks } from '@/state/tracks';
import { LOUDNESS_TARGETS } from '@/studio/tracks/master';
import { MIXED, type Choice } from './words';

interface Remembered {
  /** By song: the loudness last asked for. */
  choices: Partial<Record<string, Choice>>;
  /** Songs that have been measured, so that it can be said that they have changed since. */
  measured: Partial<Record<string, true>>;
}

export const useRemembered = create<Remembered>(() => ({ choices: {}, measured: {} }));

useTracks.subscribe(({ loudness, song }) => {
  if (loudness && !useRemembered.getState().measured[song.id]) {
    useRemembered.setState(({ measured }) => ({ measured: { ...measured, [song.id]: true } }));
  }
});

const remember = (songId: string, choice: Choice | undefined) =>
  useRemembered.setState(({ choices }) => ({ choices: { ...choices, [songId]: choice } }));

/** One of the loudness chips: an id of LOUDNESS_TARGETS, or MIXED. */
export async function chooseLoudness(id: string): Promise<void> {
  const { song, setMaster, matchLoudness } = useTracks.getState();
  if (id === MIXED) {
    remember(song.id, undefined);
    if (song.master.on) setMaster({ gainDb: 0 });
    return;
  }
  const target = LOUDNESS_TARGETS.find((each) => each.id === id);
  if (!target) return;
  const result = await matchLoudness(target.lufs);
  if (!result) return;
  const now = useTracks.getState().song;
  remember(now.id, { id, gainDb: now.master.gainDb, result });
}
