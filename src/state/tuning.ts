import {
  listenForPitch,
  makeInBackground,
  oneOf,
  UNTUNED,
  type Learned,
  type PitchTrack,
} from '@/analysis';
import type { SongScore } from '@/engine/tracks/types';
import {
  audibleTracks,
  voiceBufferId,
  voiceRecipe,
  type AudioTrack,
  type Scale,
  type SongDoc,
} from '@/studio/tracks';

/** A slider that has not moved for this long is where it was meant to be. */
const PAUSE_MS = 250;
/**
 * Cleaned recordings that are kept so that a change of the tuning does not
 * clean them again, in seconds of one channel,
 */
const MOST_KEPT_SEC = 6 * 60;
/** and for how long after the last thing was made: a while longer than it takes to try a knob. */
const KEPT_FOR_MS = 60_000;

/** A take that could not be made into what was asked for. */
export interface Unmade {
  readonly takeId: string;
  /** What was to be done to it, to go after "could not be". */
  readonly work: string;
}

interface TunerHost {
  /** A take's sound, once it is there. */
  audioOf: (takeId: string) => AudioBuffer | undefined;
  /** Hand a made recording to the player, or take it back. */
  give: (bufferId: string, buffer: AudioBuffer | null) => void;
  /** Something else is to be heard now: the score needs making again. */
  onChange: () => void;
  /** The tracks being worked on, whenever they change. */
  onWorking: (trackIds: ReadonlySet<string>) => void;
  /** It could not be made. Said once, until it is asked for afresh. */
  onFailed: (unmade: Unmade) => void;
  /** How much may be held besides the recordings themselves, in seconds of one channel. */
  roomSec: () => number;
  /** These takes, which are heard, play as they were recorded from now on: there is no room for more. */
  onNoRoom: (takeIds: readonly string[]) => void;
}

/**
 * The open song's voices as their tracks want them: cleaned, tuned, with others
 * beside them. Made in the background and kept while they are in use.
 */
export interface Tuner {
  /** This is the song now, or some of its audio has come in. Cheap when nothing about it is new. */
  update: (song: Pick<SongDoc, 'tracks' | 'scale'>) => void;
  /** Whether a version is there to be played: for buildScore. */
  ready: (bufferId: string) => boolean;
  /** A score with the last finished version of a take where the newest is still being made. */
  standIn: (score: SongScore) => SongScore;
  /**
   * Resolves once nothing is left to be made for these tracks: to a take of
   * theirs that could not be made, or to null when all is well.
   */
  settled: (trackIds: Iterable<string>) => Promise<Unmade | null>;
  /** The takes on these tracks that play as they were recorded because there is no room for more. */
  withoutRoom: (trackIds: Iterable<string>) => string[];
  /**
   * What is sung in a take. Heard once, for this and for the tuning. Null when
   * its audio is not there or the song was put away; fails when it cannot be
   * listened to.
   */
  hear: (takeId: string) => Promise<PitchTrack | null>;
  /** Every version there is, for an export. */
  readonly buffers: ReadonlyMap<string, AudioBuffer>;
  /** The song is being put away: forget all of it. */
  clear: () => void;
}

/** A take on a track, and the version of it that the track's settings ask for. */
interface Use {
  readonly track: AudioTrack;
  readonly takeId: string;
  readonly bufferId: string;
  readonly scale: Scale | null;
}

/** Everything that was found out about a take. It is the same however it is tuned. */
interface Known {
  /** What was heard in it as it was recorded, */
  pitch?: PitchTrack;
  /** and once it was cleaned, which hears less that is not the voice. */
  cleanPitch?: PitchTrack;
  bare?: readonly Float32Array[];
}

/** Somebody who wants to know what is sung in a take. */
interface Question {
  readonly takeId: string;
  readonly answer: (pitch: PitchTrack | null) => void;
  readonly fail: (error: unknown) => void;
}

const MAKE_ROOM = 'Switch off cleaning, tuning or added voices on another track to make room.';
/** What to say of takes there is no room for, given their names. */
export function sayNoRoom(names: readonly string[]): string {
  const last = names[names.length - 1] ?? 'A recording';
  if (names.length < 2) {
    return `${last} plays as it was recorded: there is not enough memory to change it as well. ${MAKE_ROOM}`;
  }
  const all = `${names.slice(0, -1).join(', ')} and ${last}`;
  return `${all} play as they were recorded: there is not enough memory to change them as well. ${MAKE_ROOM}`;
}

const placeOf = (trackId: string, takeId: string) => `${trackId} ${takeId}`;
const cleans = ({ clean }: AudioTrack) => clean.on && clean.amount > 0;
/** Whether what is sung has to be known to make it. */
const followsNotes = ({ track, takeId, scale }: Use) =>
  voiceBufferId({ ...track, clean: { on: false, amount: 0 } }, takeId, scale) !== null;

function usesOf({ tracks, scale }: Pick<SongDoc, 'tracks' | 'scale'>): Map<string, Use> {
  const uses = new Map<string, Use>();
  for (const track of tracks) {
    if (track.kind !== 'audio') continue;
    for (const { takeId } of track.clips) {
      const bufferId = voiceBufferId(track, takeId, scale);
      if (bufferId === null) continue;
      uses.set(placeOf(track.id, takeId), { track, takeId, bufferId, scale });
    }
  }
  return uses;
}

const secondsOf = ({ length, sampleRate }: { length: number; sampleRate: number }) =>
  length / sampleRate;

/** How many channels a version has. Voices added in the middle are the same on both sides: one will do. */
function sidesOf({ track }: Use, plain: AudioBuffer): number {
  const isWide = track.backing.some(({ level, pan }) => level > 0 && pan !== 0);
  return isWide ? 2 : plain.numberOfChannels;
}

/** In the words of the person who asked for it. */
function workOf({ track, takeId, scale }: Use): string {
  const alone = { ...track, clean: { on: false, amount: 0 }, backing: [] };
  const work = [
    ...(cleans(track) ? ['cleaned'] : []),
    ...(voiceBufferId(alone, takeId, scale) !== null ? ['tuned'] : []),
    ...(track.backing.length > 0 ? ['given its backing voices'] : []),
  ];
  const last = work.pop()!;
  return work.length > 0 ? `${work.join(', ')} and ${last}` : last;
}

export function createTuner(host: TunerHost): Tuner {
  let uses = new Map<string, Use>();
  /** The same without the ones there is no room for, in the order in which they are made. */
  let granted = new Map<string, Use>();
  /** The places of the others. */
  let crowded = new Set<string>();
  /** Of those, the ones that were heard, which has been said. */
  let toldOf = new Set<string>();
  /** What is left when all that is granted has been made, in seconds of one channel. */
  let spareSec = 0;
  /** Takes on a track that is cleaned, whatever else becomes of them. */
  let cleaned = new Set<string>();
  /** The settings `uses` was made with. */
  let settings = '';
  const versions = new Map<string, AudioBuffer>();
  /** Which version each use plays: the one it asks for, or the last one that was finished. */
  const playing = new Map<string, string>();
  /** By take, the one that was needed last at the end. */
  const known = new Map<string, Known>();
  const failed = new Set<string>();
  let working = new Set<string>();
  let waiting: { trackIds: ReadonlySet<string>; resolve: (unmade: Unmade | null) => void }[] = [];
  let questions: Question[] = [];
  /** What is being worked on now: a version, or a question. */
  let current: { readonly use: Use | null; readonly stop: AbortController } | null = null;
  let pause: ReturnType<typeof setTimeout> | undefined;
  /** Runs while cleaned sound is kept and nothing is being made. */
  let idle: ReturnType<typeof setTimeout> | undefined;
  let busy = false;

  const isMissing = ({ bufferId, takeId }: Use) =>
    !versions.has(bufferId) && !failed.has(bufferId) && host.audioOf(takeId) !== undefined;
  const isWanted = (bufferId: string) =>
    [...granted.values()].some((use) => use.bufferId === bufferId);
  const nextUse = () => [...granted.values()].find(isMissing);

  /**
   * See what there is room for: first the voices that are heard, and of those
   * the ones that have had it, so that nothing that plays is taken away by
   * something new.
   */
  const share = (heard: ReadonlySet<string>): void => {
    const rank = ([place, { track }]: [string, Use]) =>
      (heard.has(track.id) ? 0 : 2) + (granted.has(place) ? 0 : 1);
    const order = [...uses].sort((a, b) => rank(a) - rank(b));
    const counted = new Set<string>();
    granted = new Map();
    crowded = new Set();
    spareSec = host.roomSec();
    for (const [place, use] of order) {
      const plain = host.audioOf(use.takeId);
      // How much one takes that is not there yet, or will not be, is seen when it is.
      if (plain && !failed.has(use.bufferId) && !counted.has(use.bufferId)) {
        const needsSec = secondsOf(plain) * sidesOf(use, plain);
        if (needsSec > spareSec) {
          crowded.add(place);
          continue;
        }
        spareSec -= needsSec;
        counted.add(use.bufferId);
      }
      granted.set(place, use);
    }
    const without = [...crowded].filter((place) => heard.has(uses.get(place)!.track.id));
    const news = without.filter((place) => !toldOf.has(place));
    toldOf = new Set(without);
    if (news.length > 0) {
      host.onNoRoom([...new Set(news.map((place) => uses.get(place)!.takeId))]);
    }
  };

  /** Take up the versions that are there, and give back the ones nobody plays any more. */
  const settle = (): void => {
    for (const [place, { bufferId }] of uses) {
      // Its last version is not what was asked for, and nothing better is coming.
      if (failed.has(bufferId) || crowded.has(place)) playing.delete(place);
      else if (versions.has(bufferId)) playing.set(place, bufferId);
    }
    for (const place of playing.keys()) if (!uses.has(place)) playing.delete(place);
    const kept = new Set(playing.values());
    for (const bufferId of versions.keys()) {
      if (kept.has(bufferId)) continue;
      versions.delete(bufferId);
      host.give(bufferId, null);
    }
  };

  /** The last versions stand in while there is room for them beside the one that is made now. */
  const makeRoomFor = (use: Use, plain: AudioBuffer): void => {
    const heldSec = [...versions.values()].reduce(
      (sum, buffer) => sum + secondsOf(buffer) * buffer.numberOfChannels,
      secondsOf(plain) * sidesOf(use, plain),
    );
    if (heldSec <= host.roomSec()) return;
    const held = versions.size;
    for (const [place, bufferId] of playing) if (!isWanted(bufferId)) playing.delete(place);
    settle();
    if (versions.size < held) host.onChange();
  };

  /** Let everyone know who is waiting for something. */
  const tell = (): void => {
    const now = new Set([...granted.values()].filter(isMissing).map(({ track }) => track.id));
    const same = now.size === working.size && [...now].every((id) => working.has(id));
    working = now;
    if (!same) host.onWorking(now);
    const still = (each: (typeof waiting)[number]) => [...each.trackIds].some((id) => now.has(id));
    const over = waiting.filter((each) => !still(each));
    waiting = waiting.filter(still);
    for (const { trackIds, resolve } of over) {
      const without = [...uses.values()].find(
        (use) => trackIds.has(use.track.id) && failed.has(use.bufferId),
      );
      resolve(without ? { takeId: without.takeId, work: workOf(without) } : null);
    }
  };

  /** What is known of a take, now the one that was needed last. */
  const factsOf = (takeId: string): Known => {
    const facts = known.get(takeId) ?? {};
    known.delete(takeId);
    known.set(takeId, facts);
    return facts;
  };

  /** What was heard is small and stays. Cleaned sound is not: only what is in use, and not too much. */
  const tidy = (): void => {
    let roomSec = Math.min(MOST_KEPT_SEC, spareSec);
    for (const [takeId, facts] of [...known].reverse()) {
      if (!facts.bare) continue;
      const sampleRate = host.audioOf(takeId)?.sampleRate ?? 0;
      const sizeSec = facts.bare.reduce((sum, { length }) => sum + length / sampleRate, 0);
      if (sizeSec <= roomSec && cleaned.has(takeId)) roomSec -= sizeSec;
      else delete facts.bare;
    }
  };

  /** Nobody is turning a knob any more: the next time it is cleaned again. */
  const letGoLater = (): void => {
    clearTimeout(idle);
    if (![...known.values()].some(({ bare }) => bare)) return;
    idle = setTimeout(() => {
      // Something is being made, and this is seen to again after it.
      if (current) return;
      for (const facts of known.values()) delete facts.bare;
    }, KEPT_FOR_MS);
  };

  const learn = (takeId: string, clean: boolean, { bare, pitch }: Learned): void => {
    const facts = factsOf(takeId);
    if (bare) facts.bare = bare;
    if (pitch && clean) facts.cleanPitch = pitch;
    else if (pitch) facts.pitch = pitch;
    tidy();
    answer();
  };

  const heardIn = (takeId: string): PitchTrack | undefined => {
    const facts = known.get(takeId);
    return cleaned.has(takeId) ? facts?.cleanPitch : facts?.pitch;
  };

  /** Answer the questions that can be. */
  const answer = (): void => {
    questions = questions.filter((question) => {
      const pitch = heardIn(question.takeId);
      if (pitch) question.answer(pitch);
      return !pitch;
    });
  };

  const channelsOf = (buffer: AudioBuffer) =>
    Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));

  const make = async (use: Use): Promise<void> => {
    const { track, bufferId, takeId, scale } = use;
    const plain = host.audioOf(takeId);
    const recipe = voiceRecipe(track, takeId, scale);
    if (!plain || !recipe) return;
    makeRoomFor(use, plain);
    const { sampleRate, length } = plain;
    const clean = recipe.clean > 0;
    const { bare, pitch, cleanPitch } = factsOf(takeId);
    const stop = new AbortController();
    current = { use, stop };
    try {
      const made = await makeInBackground(channelsOf(plain), sampleRate, recipe, {
        known: clean ? { bare, pitch: cleanPitch } : { pitch },
        // Whatever becomes of the settings meanwhile, it need not be done again.
        onLearn: (learned) => {
          if (stop.signal.aborted) return;
          learn(takeId, clean, learned);
          stopIfIdle();
        },
        signal: stop.signal,
      });
      if (!isWanted(bufferId)) return;
      const sides = made.slice(0, sidesOf(use, plain));
      const buffer = new AudioBuffer({ length, numberOfChannels: sides.length, sampleRate });
      sides.forEach((samples, c) => buffer.getChannelData(c).set(samples));
      versions.set(bufferId, buffer);
      host.give(bufferId, buffer);
      settle();
      host.onChange();
    } catch (error) {
      if (stop.signal.aborted || !isWanted(bufferId)) return;
      console.warn('A recording could not be made as asked:', error);
      failed.add(bufferId);
      settle();
      host.onFailed({ takeId, work: workOf(use) });
      host.onChange();
    } finally {
      current = null;
    }
  };

  /**
   * Stops what is being made when nobody wants it, unless it is still finding
   * out something about the take that is needed either way.
   */
  const stopIfIdle = (): void => {
    if (!current?.use || isWanted(current.use.bufferId)) return;
    const { use, stop } = current;
    const clean = cleans(use.track);
    const facts = known.get(use.takeId);
    const others = [...granted.values()].filter(
      ({ takeId, track }) => takeId === use.takeId && cleans(track) === clean,
    );
    const finding =
      (clean && !facts?.bare && !facts?.cleanPitch && others.length > 0) ||
      (followsNotes(use) &&
        !(clean ? facts?.cleanPitch : facts?.pitch) &&
        others.some(followsNotes));
    if (!finding) stop.abort();
  };

  /** Listens to a take because somebody asked. */
  const listen = async ({ takeId }: Question): Promise<void> => {
    const over = (settleIt: (question: Question) => void) => {
      const asked = questions.filter((question) => question.takeId === takeId);
      questions = questions.filter((question) => question.takeId !== takeId);
      asked.forEach(settleIt);
    };
    const plain = host.audioOf(takeId);
    if (!plain) {
      over((question) => question.answer(null));
      return;
    }
    const clean = cleaned.has(takeId);
    const { sampleRate } = plain;
    const stop = new AbortController();
    current = { use: null, stop };
    try {
      let channels: readonly Float32Array[] = channelsOf(plain);
      if (clean) {
        let { bare } = factsOf(takeId);
        if (!bare) {
          const recipe = { clean: 1, tune: UNTUNED, backing: null };
          await makeInBackground(channels, sampleRate, recipe, {
            onLearn: (learned) => {
              bare = learned.bare;
              if (!stop.signal.aborted) learn(takeId, clean, learned);
            },
            signal: stop.signal,
          });
        }
        channels = bare ?? channels;
      }
      const pitch = await listenForPitch(oneOf(channels), sampleRate);
      if (!stop.signal.aborted) learn(takeId, clean, { pitch });
    } catch (error) {
      over((question) => question.fail(error));
    } finally {
      current = null;
    }
  };

  /** One at a time, and what comes next is only chosen when its turn is there: nothing out of date is begun. */
  const work = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      for (;;) {
        const [question] = questions;
        const next = pause === undefined ? nextUse() : undefined;
        if (question) await listen(question);
        else if (next) await make(next);
        else break;
        letGoLater();
        tell();
      }
    } catch (error) {
      console.warn('Making voices was broken off:', error);
    } finally {
      busy = false;
    }
  };

  const update: Tuner['update'] = (song) => {
    uses = usesOf(song);
    cleaned = new Set(
      song.tracks.flatMap((track) =>
        track.kind === 'audio' && cleans(track) ? track.clips.map(({ takeId }) => takeId) : [],
      ),
    );
    // Asked for afresh once it has not been asked for: another try.
    const asked = new Set([...uses.values()].map(({ bufferId }) => bufferId));
    for (const bufferId of failed) if (!asked.has(bufferId)) failed.delete(bufferId);
    share(audibleTracks(song.tracks));
    settle();
    tidy();
    tell();
    answer();
    stopIfIdle();
    const before = settings;
    settings = [
      ...new Set(
        [...uses.values()].map(({ track, takeId, bufferId }) =>
          bufferId.replace(takeId, () => track.id),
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
    withoutRoom(trackIds) {
      const asked = new Set(trackIds);
      const places = [...crowded].map((place) => uses.get(place)!);
      return [
        ...new Set(places.filter(({ track }) => asked.has(track.id)).map(({ takeId }) => takeId)),
      ];
    },
    hear: (takeId) =>
      new Promise((resolve, reject) => {
        questions.push({ takeId, answer: resolve, fail: reject });
        answer();
        void work();
      }),
    clear() {
      clearTimeout(pause);
      clearTimeout(idle);
      pause = undefined;
      settings = '';
      uses = new Map();
      granted = new Map();
      crowded = new Set();
      toldOf = new Set();
      cleaned = new Set();
      failed.clear();
      known.clear();
      current?.stop.abort();
      const asked = questions;
      questions = [];
      for (const question of asked) question.answer(null);
      settle();
      tell();
    },
  };
}
