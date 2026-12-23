import { Mixer } from '../mixer/Mixer';
import { LIMITER_DELAY_SEC } from '../mixer/mix-law';
import type { PadSound } from '../sampler/types';
import { SONG_TAIL_SEC, SongPlayer } from './SongPlayer';
import type { SongScore, StripSettings } from './types';

export interface SongRender {
  readonly score: SongScore;
  readonly strips: ReadonlyMap<string, StripSettings>;
  readonly buffers: ReadonlyMap<string, AudioBuffer>;
  /** Made at `sampleRate`. */
  readonly kit: readonly PadSound[];
  readonly sampleRate: number;
}

export interface RenderingSong {
  /** Left and right. */
  readonly done: Promise<Float32Array<ArrayBuffer>[]>;
  /** 0..1. Cheap enough to call every frame. */
  progress(): number;
}

/**
 * The whole song as audio, faster than it plays: the same player, faders and
 * limiter that are heard, on a context that writes to memory.
 */
export function renderSong({ score, strips, buffers, kit, sampleRate }: SongRender): RenderingSong {
  const seconds = score.endSec + SONG_TAIL_SEC;
  const held = Math.round(LIMITER_DELAY_SEC * sampleRate);
  const frames = Math.ceil(seconds * sampleRate) + held;
  const context = new OfflineAudioContext(2, frames, sampleRate);
  const mixer = new Mixer(context, []);
  mixer.output.connect(context.destination);
  const player = new SongPlayer(context, mixer.songInput);
  player.setStrips(strips);
  buffers.forEach((buffer, id) => player.setBuffer(id, buffer));
  player.setKit(kit);
  player.setScore(score);
  player.playWhole();

  const done = context.startRendering().then((audio) => {
    player.dispose();
    // The limiter holds everything back a little: take that off the front, so beat one is at zero.
    return [0, 1].map((channel) => audio.getChannelData(channel).subarray(held));
  });
  return { done, progress: () => Math.min(1, context.currentTime / (seconds || 1)) };
}
