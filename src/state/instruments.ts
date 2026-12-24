import type { PcmAudio } from '@/engine/core/types';
import type { InstrumentSound, SongScore } from '@/engine/tracks/types';
import { sampleBufferId, type Tracks } from '@/studio/tracks';
import { cutPadAside } from '@/studio/pad-work';
import type { OwnPad } from '@/studio/types';

interface InstrumentHost {
  /** What the sounds are made for. Null while there is nothing to play them on. */
  sampleRate: () => number | null;
  /** A take's sound: undefined until it is there, null when it cannot be read. */
  audioOf: (takeId: string) => PcmAudio | null | undefined;
  /** Hand a sound to the player, or take it back. */
  give: (bufferId: string, buffer: AudioBuffer | null) => void;
  /** Something else is to be heard now: the score needs making again. */
  onChange: () => void;
  /** The tracks whose own sound is not there to be played, whenever they change. */
  onMissing: (trackIds: ReadonlySet<string>) => void;
}

/** The sounds of the open song's own instruments, cut from its recordings aside and kept while they are in use. */
export interface OwnInstruments {
  /** These are the tracks now, or some of their audio has come in. Cheap when nothing about them is new. */
  update: (tracks: Tracks) => void;
  /**
   * A score that plays what there is: the last sound made of the same recording
   * while the newest is still being made, and the track's voice where there
   * can be none.
   */
  standIn: (score: SongScore, tracks: Tracks) => SongScore;
  /**
   * Resolves once nothing is left to be made for these tracks: to one that
   * cannot have its sound, or to null when all is well.
   */
  settled: (trackIds: Iterable<string>) => Promise<string | null>;
  /** Every sound there is, for an export. */
  readonly buffers: ReadonlyMap<string, AudioBuffer>;
  /** The song is being put away: forget all of it. */
  clear: () => void;
}

interface Use {
  readonly sound: OwnPad;
  readonly bufferId: string;
}

function usesOf(tracks: Tracks): Map<string, Use> {
  const uses = new Map<string, Use>();
  for (const track of tracks) {
    if (track.kind !== 'notes' || !track.sample) continue;
    const { sound } = track.sample;
    uses.set(track.id, { sound, bufferId: sampleBufferId(sound) });
  }
  return uses;
}

export function createInstruments(host: InstrumentHost): OwnInstruments {
  /** By track. */
  let uses = new Map<string, Use>();
  const buffers = new Map<string, AudioBuffer>();
  /** What each track plays: the sound it asks for, or the last one made of the same recording. */
  const playing = new Map<string, { readonly takeId: string; readonly bufferId: string }>();
  const failed = new Set<string>();
  let missing: ReadonlySet<string> = new Set();
  let waiting: { trackIds: ReadonlySet<string>; resolve: (trackId: string | null) => void }[] = [];
  let busy = false;

  const cannotBe = ({ bufferId, sound }: Use) =>
    failed.has(bufferId) || (!buffers.has(bufferId) && host.audioOf(sound.takeId) === null);

  /** Take up the sounds that are there, and give back the ones nobody plays any more. */
  const settle = (): void => {
    for (const [trackId, { bufferId, sound }] of uses) {
      if (buffers.has(bufferId)) playing.set(trackId, { takeId: sound.takeId, bufferId });
      else if (playing.get(trackId)?.takeId !== sound.takeId) playing.delete(trackId);
    }
    for (const trackId of playing.keys()) if (!uses.has(trackId)) playing.delete(trackId);
    const kept = new Set([...playing.values()].map(({ bufferId }) => bufferId));
    for (const bufferId of buffers.keys()) {
      if (kept.has(bufferId)) continue;
      buffers.delete(bufferId);
      host.give(bufferId, null);
    }
  };

  /** Let everyone know who is waiting for something. */
  const tell = (): void => {
    const without = [...uses].filter(([, { bufferId }]) => !buffers.has(bufferId));
    const now = new Set(without.map(([trackId]) => trackId));
    const same = now.size === missing.size && [...now].every((id) => missing.has(id));
    missing = now;
    if (!same) host.onMissing(now);
    const coming = new Set(without.filter(([, use]) => !cannotBe(use)).map(([trackId]) => trackId));
    const over = waiting.filter(({ trackIds }) => ![...trackIds].some((id) => coming.has(id)));
    waiting = waiting.filter((each) => !over.includes(each));
    for (const { trackIds, resolve } of over) {
      resolve([...trackIds].find((id) => now.has(id)) ?? null);
    }
  };

  const make = async ({ sound, bufferId }: Use, audio: PcmAudio, rate: number): Promise<void> => {
    const stillPlayed = () => [...uses.values()].some((use) => use.sound.takeId === sound.takeId);
    try {
      const { channels, sampleRate } = (await cutPadAside(sound, audio, rate)).audio;
      // Out of date already, it still says more about where a knob is going than what was there before.
      if (!stillPlayed()) return;
      const buffer = new AudioBuffer({
        length: channels[0]!.length,
        numberOfChannels: channels.length,
        sampleRate,
      });
      channels.forEach((samples, channel) => buffer.getChannelData(channel).set(samples));
      buffers.set(bufferId, buffer);
      host.give(bufferId, buffer);
      for (const [trackId, use] of uses) {
        if (use.sound.takeId === sound.takeId && !buffers.has(use.bufferId)) {
          playing.set(trackId, { takeId: sound.takeId, bufferId });
        }
      }
    } catch (error) {
      if (![...uses.values()].some((use) => use.bufferId === bufferId)) return;
      console.warn('A recording could not be made into an instrument:', error);
      failed.add(bufferId);
    }
    settle();
    host.onChange();
  };

  /** One at a time, and what comes next is only chosen when its turn is there. */
  const work = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      for (;;) {
        const rate = host.sampleRate();
        const next = [...uses.values()].find((use) => {
          const there = buffers.has(use.bufferId) || failed.has(use.bufferId);
          return !there && host.audioOf(use.sound.takeId);
        });
        const audio = next && host.audioOf(next.sound.takeId);
        if (!next || !audio || rate === null) break;
        await make(next, audio, rate);
        tell();
      }
    } catch (error) {
      console.warn('Making instruments was broken off:', error);
    } finally {
      busy = false;
    }
  };

  return {
    buffers,
    update(tracks) {
      uses = usesOf(tracks);
      // Asked for afresh once it has not been asked for: another try.
      const wanted = new Set([...uses.values()].map(({ bufferId }) => bufferId));
      for (const bufferId of failed) if (!wanted.has(bufferId)) failed.delete(bufferId);
      settle();
      tell();
      void work();
    },
    standIn(score, tracks) {
      const instead = new Map<string, InstrumentSound>();
      for (const track of tracks) {
        const asked = score.instruments.get(track.id);
        if (track.kind !== 'notes' || !asked || typeof asked === 'string') continue;
        const sound = track.sample?.sound;
        const last = playing.get(track.id);
        if (buffers.has(asked.bufferId) || !sound) continue;
        if (last?.takeId === sound.takeId) {
          instead.set(track.id, { ...asked, bufferId: last.bufferId });
        } else if (cannotBe({ sound, bufferId: asked.bufferId })) {
          instead.set(track.id, track.voice);
        }
      }
      if (instead.size === 0) return score;
      return { ...score, instruments: new Map([...score.instruments, ...instead]) };
    },
    settled: (trackIds) =>
      new Promise((resolve) => {
        waiting.push({ trackIds: new Set(trackIds), resolve });
        tell();
      }),
    clear() {
      uses = new Map();
      failed.clear();
      settle();
      tell();
    },
  };
}
