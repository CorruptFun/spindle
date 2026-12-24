import { finishSong, matchSong, type FinishedSong, type FinishingJob } from '../master/finish-work';
import type { FoundGain } from '../master/finish';
import type { Master } from '../master/types';
import { renderSong, type SongRender } from './render';

export interface FinishedRender extends Omit<SongRender, 'limiter'> {
  readonly master: Master;
}

/** About how much of the time goes into the song itself. The rest is its master. */
const SONG_SHARE = 0.7;

/** One piece of work after another, seen as one. */
export function inTurn<A, B>(
  first: FinishingJob<A>,
  second: (made: A) => FinishingJob<B>,
  share: number,
): FinishingJob<B> {
  let then: FinishingJob<B> | null = null;
  let cancelled = false;
  return {
    done: first.done.then((made) => {
      then = second(made);
      if (cancelled) then.cancel();
      return then.done;
    }),
    progress: () => share * first.progress() + (1 - share) * (then?.progress() ?? 0),
    cancel() {
      cancelled = true;
      first.cancel();
      then?.cancel();
    },
  };
}

/**
 * The whole song as it belongs in a file: through its master if that is on, and
 * otherwise through the mixer's limiter, as it is heard. Either way it says how
 * loud it is.
 */
export function renderFinished(
  { master, ...song }: FinishedRender,
  render: typeof renderSong = renderSong,
): FinishingJob<FinishedSong> {
  // The master has a limiter of its own, and a better one.
  return inTurn(
    render({ ...song, limiter: !master.on }),
    (channels) => finishSong(channels, song.sampleRate, master),
    master.on ? SONG_SHARE : 0.95,
  );
}

/** The gain its master needs to make the song this loud. See matchSong. */
export function renderToMatch(
  { master, ...song }: FinishedRender,
  lufs: number,
  render: typeof renderSong = renderSong,
): FinishingJob<FoundGain | null> {
  return inTurn(
    render({ ...song, limiter: false }),
    (channels) => matchSong(channels, song.sampleRate, master, lufs),
    SONG_SHARE,
  );
}
