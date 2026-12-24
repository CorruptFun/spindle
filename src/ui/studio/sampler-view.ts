import { create } from 'zustand';
import { useBooth } from '@/state/booth';
import { usePads } from '@/state/pads';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';

/** What the sheet about sounds shows: one pad, that pad being cut up, or the sounds that were kept. */
export type SamplerSheet = 'pad' | 'chop' | 'sounds';

interface SamplerView {
  /** What was asked for from the pads, the steps or the sheet itself. Null while it is shut. */
  sheet: SamplerSheet | null;
  /** The pad that was sampled last, until something else is played: the way to change it is lit. */
  fresh: number | null;
  /** Open the sheet, about this pad if one is given. */
  show: (sheet: SamplerSheet, pad?: number) => void;
  hide: () => void;
}

/** What is on screen of the sampler. Not kept, and nothing to do with the sound. */
export const useSamplerView = create<SamplerView>()((set) => ({
  sheet: null,
  fresh: null,
  show(sheet, pad) {
    if (pad !== undefined) useStudio.getState().selectPad(pad);
    set({ sheet, fresh: null });
  },
  hide: () => set({ sheet: null }),
}));

/**
 * A pad without a sound was pressed, or one of its steps: it asks for a sound,
 * unless one is being recorded. The chosen pad if none is given.
 */
export function askForSound(pad = useStudio.getState().selectedPad): void {
  if (usePads.getState().recordingPad !== null) return;
  // A finger that missed while a beat is being played in should not be answered with a sheet.
  if (useStudio.getState().recording) useStudio.getState().selectPad(pad);
  else useSamplerView.getState().show('pad', pad);
}

/** Sample onto the next free pad, its bank on screen from the start, so that it is seen where the sound goes. */
export async function sample(): Promise<void> {
  const { project, selectedPad } = useStudio.getState();
  const before = project.pads;
  const { samplePad } = usePads.getState();
  useSamplerView.setState({ fresh: null });
  const started = samplePad();
  const pad = usePads.getState().recordingPad;
  if (pad === null) return;
  useStudio.getState().selectPad(pad);
  const unsubscribe = usePads.subscribe(({ recordingPad }) => {
    if (recordingPad === pad) return;
    unsubscribe();
    const studio = useStudio.getState();
    const own = studio.project.pads?.[pad] ?? null;
    if (own && own !== before?.[pad]) useSamplerView.setState({ fresh: pad });
    // Nothing came of it, so nothing has changed on screen either.
    else if (studio.selectedPad === pad) studio.selectPad(selectedPad);
  });
  await started;
}

/** Go to the track a sound has just been given, its notes open and the keyboard under them, to be played at once. */
export function showInstrument(): void {
  const { setView, selectClip, openNotes, setKeyboardOpen } = useTracks.getState();
  useSamplerView.getState().hide();
  // What the sheet said has been read there, and would lie over the keys.
  useBooth.getState().dismissNotice();
  setView('tracks');
  // The notes of the clip that was chosen before would open otherwise.
  selectClip(null);
  openNotes();
  setKeyboardOpen(true);
}
