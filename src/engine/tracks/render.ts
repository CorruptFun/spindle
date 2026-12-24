import { measureLoop } from '../fx/Echo';
import { needsDynamics } from '../fx/protocol';
import { loadDynamicsWorklet } from '../fx/TrackDynamics';
import type { SongSpace } from '../fx/types';
import { Mixer } from '../mixer/Mixer';
import { LIMITER_DELAY_SEC } from '../mixer/mix-law';
import type { PadSound } from '../sampler/types';
import { SongPlayer } from './SongPlayer';
import { isSentTo, padsRingSec, songTail } from './tail';
import type { SongScore, StripSettings } from './types';

export interface SongRender {
  readonly score: SongScore;
  readonly strips: ReadonlyMap<string, StripSettings>;
  readonly space: SongSpace;
  readonly buffers: ReadonlyMap<string, AudioBuffer>;
  /** Made at `sampleRate`, by pad. null for a pad with nothing on it. */
  readonly kit: readonly (PadSound | null)[];
  readonly sampleRate: number;
  /**
   * False for a track by itself, to be mixed elsewhere: nothing holds it under
   * full scale then, and all the tracks together are the mix.
   */
  readonly limiter?: boolean;
}

export interface RenderingSong {
  /** Left and right. */
  readonly done: Promise<Float32Array<ArrayBuffer>[]>;
  /** 0..1. Cheap enough to call every frame. */
  progress(): number;
  /** Not wanted any more. `done` still settles, soon, with nothing useful. */
  cancel(): void;
}

/**
 * The clock stops this often for the next part of the song to be laid down.
 * Every node there is costs time in every block, playing yet or not, so a long
 * song laid down all at once would take a time that grows with its square.
 */
const PART_SEC = 0.5;

/** A new limiter starts out shut and opens over about 150 ms. It is given that before the first beat. */
const WARM_UP_SEC = 0.25;

/** Echoes that would go on for longer than the file does are faded out over this. */
const FADE_SEC = 2;

/**
 * The whole song as audio, faster than it plays: the same player, faders and
 * limiter that are heard, on a context that writes to memory.
 */
export function renderSong(song: SongRender): RenderingSong {
  const { score, strips, space, buffers, kit, sampleRate, limiter = true } = song;
  const { sec: tail, cut } = songTail(space, strips, score.secPerBeat, score.rides, score.ringSec, {
    stripId: score.drumStripId,
    ringSec: score.padsRingSec ?? padsRingSec(score, kit),
  });
  // On a whole frame, so that everything lands where it does without one.
  const warmUp = limiter ? Math.round(WARM_UP_SEC * sampleRate) : 0;
  const startSec = warmUp / sampleRate;
  const seconds = startSec + score.endSec + tail;
  const before = limiter ? warmUp + Math.floor(LIMITER_DELAY_SEC * sampleRate) : 0;
  const frames = Math.ceil((score.endSec + tail) * sampleRate) + before;
  const context = new OfflineAudioContext(2, frames, sampleRate);
  let cancelled = false;
  let clear = () => {};

  const render = async (): Promise<Float32Array<ArrayBuffer>[]> => {
    if (cancelled) return [new Float32Array(0), new Float32Array(0)];
    const mixer = limiter ? new Mixer(context, []) : null;
    mixer?.output.connect(context.destination);
    const player = new SongPlayer(context, mixer?.songInput ?? context.destination);
    clear = () => {
      player.dispose();
      mixer?.output.disconnect();
    };
    player.setSpace(space);
    player.setStrips(strips);
    buffers.forEach((buffer, id) => player.setBuffer(id, buffer));
    player.setKit(kit);
    player.setScore(score);
    // Firefox cannot stop an offline clock. There the whole song is laid down at once.
    if (typeof context.suspend === 'function') {
      player.playOffline(PART_SEC * 2, startSec);
      for (let at = PART_SEC; at < seconds; at += PART_SEC) {
        void context.suspend(at).then(() => {
          if (!cancelled) player.layDown(at + PART_SEC * 2);
          return context.resume();
        });
      }
    } else {
      player.playOffline(Infinity, startSec);
    }

    const audio = await context.startRendering();
    if (!cancelled) player.dispose();
    // The limiter also holds everything back a little: take both off the front, so beat one is at zero.
    const channels = [0, 1].map((channel) => audio.getChannelData(channel).subarray(before));
    if (cut) for (const channel of channels) fadeEnd(channel, sampleRate);
    return channels;
  };

  // Both have to be there before the clock starts. Where gates, compressors and the like cannot be
  // had, the song is written without, as it is played.
  const heard = [...strips.values()].filter((strip) => strip.audible);
  const waits: Promise<void>[] = [];
  if (heard.some(({ effects }) => needsDynamics(effects))) waits.push(loadDynamicsWorklet(context));
  if (isSentTo('delay', strips, score.rides)) waits.push(measureLoop());
  const done = waits.length > 0 ? Promise.allSettled(waits).then(render) : render();
  return {
    done,
    progress: () => Math.min(1, context.currentTime / (seconds || 1)),
    // An offline context cannot be stopped, but with nothing in it, it is soon over.
    cancel: () => {
      cancelled = true;
      clear();
    },
  };
}

function fadeEnd(samples: Float32Array, sampleRate: number): void {
  const frames = Math.min(samples.length, Math.round(FADE_SEC * sampleRate));
  const from = samples.length - frames;
  for (let i = 0; i < frames; i += 1) samples[from + i]! *= 1 - i / frames;
}
