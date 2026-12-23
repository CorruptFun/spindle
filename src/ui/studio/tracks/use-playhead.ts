import { useEffect } from 'react';
import { useTracks } from '@/state/tracks';

/** The song is moving, so the playhead has to be drawn. */
export function useMoving(): boolean {
  return useTracks(
    (state) => state.playing || state.recording === 'on' || state.recording === 'count-in',
  );
}

/**
 * Hand the playhead's place, in beats, to `write` on every frame while the song
 * is moving, and once whenever it stops or the cursor is put somewhere else.
 * `write` draws straight to the page; keep it the same function between renders.
 */
export function usePlayhead(write: (beat: number) => void): void {
  const moving = useMoving();
  const cursor = useTracks((state) => state.cursor);
  const readPosition = useTracks((state) => state.readPosition);

  useEffect(() => {
    write(readPosition());
  }, [cursor, moving, readPosition, write]);

  useEffect(() => {
    if (!moving) return;
    let frame = 0;
    const tick = () => {
      write(readPosition());
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [moving, readPosition, write]);
}
