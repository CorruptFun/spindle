import { listenForPitch, tuneInBackground, type PitchTrack } from '@/analysis';
import type { SongScore } from '@/engine/tracks/types';
import { tunedBufferId, tunedNotes, type Scale, type SongDoc, type Tuning } from '@/studio/tracks';

/** A slider that has not moved for this long is where it was meant to be. */
const PAUSE_MS = 250;

interface TunerHost {
  /** A take's sound, once it is there. */
  audioOf: (takeId: string) => AudioBuffer | undefined;
  /** Hand a tuned recording to the player, or take it back. */
  give: (bufferId: string, buffer: AudioBuffer | null) => void;
  /** Something else is to be heard now: the score needs making again. */
  onChange: () => void;
  /** The tracks being worked on, whenever they change. */
  onWorking: (trackIds: ReadonlySet<string>) => void;
  /** It could not be tuned. Said once, until tuning is asked for afresh. */
  onFailed: (takeId: string) => void;
}

/** Tuned versions of the open song's recordings, made in the background and kept while they are in use. */
export interface Tuner {
  /** This is the song now, or some of its audio has come in. Cheap when nothing about it is new. */
  update: (song: Pick<SongDoc, 'tracks' | 'scale'>) => void;
  /** Whether a version is there to be played: for buildScore. */
  ready: (bufferId: string) => boolean;
  /** A score with the last finished version of a take where the newest is still being made. */
  standIn: (score: SongScore) => SongScore;
  /**
   * Resolves once nothing is left to be made for these tracks: to a take of
   * theirs that could not be tuned, or to null when all is well.
   */
  settled: (trackIds: Iterable<string>) => Promise<string | null>;
  /** Every version there is, for an export. */
  readonly buffers: ReadonlyMap<string, AudioBuffer>;
  /** The song is being put away: forget all of it. */
  clear: () => void;
}

/** A take on a track, and the version of it that the track's settings ask for. */
interface Use {
  readonly trackId: string;
  readonly takeId: string;
  readonly bufferId: string;
  readonly tuning: Tuning;
  readonly scale: Scale | null;
}

const placeOf = (trackId: string, takeId: string) => `${trackId} ${takeId}`;

function usesOf({ tracks, scale }: Pick<SongDoc, 'tracks' | 'scale'>): Map<string, Use> {
  const uses = new Map<string, Use>();
  for (const track of tracks) {
    if (track.kind !== 'audio' || !track.tuning.on) continue;
    const { id: trackId, tuning } = track;
    for (const { takeId } of track.clips) {
      const bufferId = tunedBufferId(takeId, tuning, scale);
      uses.set(placeOf(trackId, takeId), { trackId, takeId, bufferId, tuning, scale });
    }
  }
  return uses;
}

/** One channel to listen to. */
function oneOf(channels: readonly Float32Array[]): Float32Array {
  const [left, right] = channels;
  return left && right ? left.map((x, i) => (x + right[i]!) / 2) : left!;
}

export function createTuner(host: TunerHost): Tuner {
  let uses = new Map<string, Use>();
  /** The settings `uses` was made with. */
  let settings = '';
  const versions = new Map<string, AudioBuffer>();
  /** Which version each use plays: the one it asks for, or the last one that was finished. */
  const playing = new Map<string, string>();
  /** What was heard in each take: small, and the same however it is tuned. */
  const pitches = new Map<string, PitchTrack>();
  const failed = new Set<string>();
  let working = new Set<string>();
  let waiting: { trackIds: ReadonlySet<string>; resolve: (takeId: string | null) => void }[] = [];
  let pause: ReturnType<typeof setTimeout> | undefined;
  let busy = false;

  const isMissing = ({ bufferId, takeId }: Use) =>
    !versions.has(bufferId) && !failed.has(bufferId) && host.audioOf(takeId) !== undefined;
  const isWanted = (bufferId: string) =>
    [...uses.values()].some((use) => use.bufferId === bufferId);

  /** Take up the versions that are there, and give back the ones nobody plays any more. */
  const settle = (): void => {
    for (const [place, { bufferId }] of uses) {
      if (versions.has(bufferId)) playing.set(place, bufferId);
      // Its last version is not what was asked for, and nothing better is coming.
      else if (failed.has(bufferId)) playing.delete(place);
    }
    for (const place of playing.keys()) if (!uses.has(place)) playing.delete(place);
    const kept = new Set(playing.values());
    for (const bufferId of versions.keys()) {
      if (kept.has(bufferId)) continue;
      versions.delete(bufferId);
      host.give(bufferId, null);
    }
  };

  /** Let everyone know who is waiting for something. */
  const tell = (): void => {
    const now = new Set([...uses.values()].filter(isMissing).map(({ trackId }) => trackId));
    const same = now.size === working.size && [...now].every((id) => working.has(id));
    working = now;
    if (!same) host.onWorking(now);
    const still = (each: (typeof waiting)[number]) => [...each.trackIds].some((id) => now.has(id));
    const over = waiting.filter((each) => !still(each));
    waiting = waiting.filter(still);
    for (const { trackIds, resolve } of over) {
      const without = [...uses.values()].find(
        (use) => trackIds.has(use.trackId) && failed.has(use.bufferId),
      );
      resolve(without?.takeId ?? null);
    }
  };

  const make = async ({ bufferId, takeId, tuning, scale }: Use): Promise<void> => {
    const plain = host.audioOf(takeId);
    if (!plain) return;
    try {
      const { numberOfChannels, sampleRate, length } = plain;
      const channels = Array.from({ length: numberOfChannels }, (_, c) => plain.getChannelData(c));
      let pitch = pitches.get(takeId);
      if (!pitch) {
        pitch = await listenForPitch(oneOf(channels), sampleRate);
        // Whatever became of the settings meanwhile, it need not be listened to again.
        if ([...uses.values()].some((use) => use.takeId === takeId)) pitches.set(takeId, pitch);
        if (!isWanted(bufferId)) return;
      }
      const { strength, speedMs } = tuning;
      const tuned = await tuneInBackground(channels, sampleRate, pitch, {
        strength,
        speedMs,
        notes: tunedNotes(tuning, scale),
      });
      if (!isWanted(bufferId)) return;
      const buffer = new AudioBuffer({ length, numberOfChannels, sampleRate });
      tuned.forEach((samples, c) => buffer.getChannelData(c).set(samples));
      versions.set(bufferId, buffer);
      host.give(bufferId, buffer);
      settle();
      host.onChange();
    } catch (error) {
      if (!isWanted(bufferId)) return;
      console.warn('A recording could not be tuned:', error);
      failed.add(bufferId);
      settle();
      host.onFailed(takeId);
      host.onChange();
    }
  };

  /** One at a time, and what comes next is only chosen when its turn is there: nothing out of date is begun. */
  const work = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    for (;;) {
      const next = pause === undefined ? [...uses.values()].find(isMissing) : undefined;
      if (!next) break;
      await make(next);
      tell();
    }
    busy = false;
  };

  const update: Tuner['update'] = (song) => {
    uses = usesOf(song);
    // Asked for afresh once it has not been asked for: another try.
    for (const bufferId of failed) if (!isWanted(bufferId)) failed.delete(bufferId);
    settle();
    tell();
    const before = settings;
    settings = [
      ...new Set(
        [...uses.values()].map(({ trackId, tuning, scale }) =>
          tunedBufferId(trackId, tuning, scale),
        ),
      ),
    ].join();
    if (settings !== before) {
      clearTimeout(pause);
      pause = setTimeout(() => {
        pause = undefined;
        void work();
      }, PAUSE_MS);
    } else if (pause === undefined) {
      void work();
    }
  };

  return {
    update,
    buffers: versions,
    ready: (bufferId) => versions.has(bufferId),
    standIn(score) {
      if (playing.size === 0) return score;
      const events = score.events.map((event) => {
        const version = playing.get(placeOf(event.stripId, event.bufferId));
        return version === undefined ? event : { ...event, bufferId: version };
      });
      return { ...score, events };
    },
    settled: (trackIds) =>
      new Promise((resolve) => {
        waiting.push({ trackIds: new Set(trackIds), resolve });
        tell();
      }),
    clear() {
      clearTimeout(pause);
      pause = undefined;
      settings = '';
      uses = new Map();
      failed.clear();
      pitches.clear();
      settle();
      tell();
    },
  };
}
