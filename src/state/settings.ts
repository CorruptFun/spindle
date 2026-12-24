import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { BRAND } from '@/config/brand';
import type { SkillMode } from '@/config/modes';

/** The three rooms of the app: playing records, making beats, and playing the piano. */
export type Workspace = 'decks' | 'studio' | 'piano';

/** The two sides of the Studio: the drum machine, and the song on its timeline. */
export type StudioView = 'beat' | 'tracks';

interface SettingsState {
  mode: SkillMode;
  workspace: Workspace;
  /** The side to open the Studio on. The one that is open now is in state/tracks, which keeps this. */
  studioView: StudioView;
  setMode: (mode: SkillMode) => void;
  setWorkspace: (workspace: Workspace) => void;
  setStudioView: (studioView: StudioView) => void;
}

/** Preferences that survive a restart. New here: start in Play, at the decks. */
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      mode: 'play',
      workspace: 'decks',
      studioView: 'beat',
      setMode: (mode) => set({ mode }),
      setWorkspace: (workspace) => set({ workspace }),
      setStudioView: (studioView) => set({ studioView }),
    }),
    { name: `${BRAND.storagePrefix}.settings.v1` },
  ),
);
