import { useEffect } from 'react';
import { create } from 'zustand';
import { useBooth } from '@/state/booth';
import { useTracks } from '@/state/tracks';
import { CLIP_LEVEL } from './level-advice';

/** The track whose latest recording was too loud for the microphone, until the next one begins. */
export const useInputClip = create<{ trackId: string | null }>(() => ({ trackId: null }));

const CUT_OFF =
  'Part of that was too loud for the microphone and was cut off. Stand back a little, or turn the microphone down, and record it again.';

/** Listens for that while something is being recorded. For the Tracks view, once. */
export function useClipWatch(): void {
  const recording = useTracks((state) => state.recording);
  const armedTrackId = useTracks((state) => state.armedTrackId);
  const voice = useTracks(({ song, armedTrackId: armed }) =>
    song.tracks.some((track) => track.id === armed && track.kind === 'audio'),
  );
  const on = recording === 'on' && voice;

  // The mark is about the last recording: it goes when the next one begins, or its track is put away.
  useEffect(() => {
    if (recording === 'starting' || recording === 'count-in') {
      useInputClip.setState({ trackId: null });
    }
  }, [recording]);
  useEffect(() => () => useInputClip.setState({ trackId: null }), [armedTrackId]);

  useEffect(() => {
    if (!on || armedTrackId === null) return;
    const { readInputLevel } = useTracks.getState();
    let clipped = false;
    let frame = 0;
    const tick = () => {
      if (readInputLevel() >= CLIP_LEVEL) {
        clipped = true;
        useInputClip.setState({ trackId: armedTrackId });
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      if (clipped) useBooth.getState().notify(CUT_OFF);
    };
  }, [armedTrackId, on]);
}
