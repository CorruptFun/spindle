/**
 * What recording, choosing between takes and turning a tune into notes do to a
 * song. Pure: the store asks for the result and makes it an edit.
 */
import type { MelodyNote } from '@/analysis/melody';
import { resample } from '@/lib/resample';
import type { TakePlace } from '@/library/song-store-types';
import {
  activeLayer,
  addAudioTrack,
  addNoteTrack,
  changeTrack,
  compGroup,
  findClip,
  isCompCut,
  layersOf,
  layNotes,
  loopClip,
  MAX_LAYERS,
  MAX_NAME_LENGTH,
  MIN_AUDIO_CLIP_SEC,
  newId,
  placeClip,
  recordOver,
  removeLayer,
  secPerBeat,
  takeSeconds,
  takesUnder,
  toScale,
  type AudioClip,
  type ClipLayer,
  type Cycle,
  type EditContext,
  type Scale,
  type SongDoc,
  type Take,
  type Tracks,
} from '@/studio/tracks';

export type Place = Omit<TakePlace, 'songId'>;

// ---- Recording ---------------------------------------------------------------

/** The stretch a recording goes round, in beats. Null when it goes straight on. */
export function roundOf(cycle: Cycle, bpm: number): { start: number; end: number } | null {
  const { on, start, end } = cycle;
  return on && (end - start) * secPerBeat(bpm) >= MIN_AUDIO_CLIP_SEC ? { start, end } : null;
}

/** How many takes there are already where a recording is to go. */
export function takesThere(
  tracks: Tracks,
  trackId: string,
  start: number,
  lengthSec: number,
  context: EditContext,
): number {
  const track = tracks.find(({ id }) => id === trackId);
  return track ? takesUnder(track, { id: '', start, offsetSec: 0, lengthSec }, context).length : 0;
}

/** The clip a recording makes: all of it, or what it was the last time round with the others as layers. */
function clipFor(
  take: Take,
  { startBeat, offsetSec, loopSec }: Place,
  most: number,
  bpm: number,
): AudioClip | null {
  if (loopSec === undefined || !(loopSec > 0)) {
    const lengthSec = takeSeconds(take) - offsetSec;
    if (lengthSec < MIN_AUDIO_CLIP_SEC) return null;
    return {
      id: newId(),
      start: startBeat,
      takeId: take.id,
      offsetSec,
      lengthSec,
      fadeInSec: 0,
      fadeOutSec: 0,
    };
  }
  // What came in while it was being stopped would be one take too many, and push out the first.
  const full = Math.round((offsetSec + most * loopSec) * take.sampleRate);
  const whole = { ...take, frames: Math.min(take.frames, full) };
  return loopClip({ take: whole, offsetSec, startBeat, loopBeats: loopSec / secPerBeat(bpm), bpm });
}

export interface Recorded {
  readonly takes: readonly Take[];
  readonly tracks: Tracks;
  /** The new clip. Null when there is none. */
  readonly clipId: string | null;
  /** It could not be put anywhere: the song has as many tracks as it can hold. */
  readonly noTrack: boolean;
  /** There were more takes than one part can hold, and the oldest are now only in the list of recordings. */
  readonly crowded: boolean;
}

/**
 * A song with a take in its list, and a clip of it where it was recorded. What
 * was there stays as takes of the same part; a file that is dropped on a clip
 * takes its place. A track that has gone is made again. A take with nothing
 * after the count-in is listed but gets no clip.
 */
export function withRecording(song: SongDoc, made: Take, place: Place, bpm: number): Recorded {
  const take: Take = place.offsetSec > 0 ? { ...made, startSec: place.offsetSec } : made;
  const takes = [...song.takes.filter((known) => known.id !== take.id), take];
  const context = { bpm, takes };
  const none = { takes, tracks: song.tracks, clipId: null, noTrack: false, crowded: false };

  const known = song.tracks.some((track) => track.id === place.trackId && track.kind === 'audio');
  const { loopSec = takeSeconds(take) - place.offsetSec } = place;
  const there = takesThere(song.tracks, place.trackId, place.startBeat, loopSec, context);
  const clip = clipFor(take, place, Math.max(1, MAX_LAYERS - there), bpm);
  if (!clip) return none;
  const tracks = known ? song.tracks : addAudioTrack(song.tracks);
  // Full of tracks: what is on the last one is not this take's to replace.
  if (!known && tracks === song.tracks) return { ...none, noTrack: true };

  const trackId = known ? place.trackId : tracks.at(-1)!.id;
  const over = take.kind === 'recording';
  return {
    takes,
    tracks: over
      ? recordOver(tracks, trackId, clip, context)
      : placeClip(tracks, trackId, clip, context),
    clipId: clip.id,
    noTrack: false,
    crowded: over && there + layersOf(clip).length > MAX_LAYERS,
  };
}

/** Whether something made since a take was begun lies where it would go. */
export function isTaken(song: SongDoc, take: Take, place: Place, bpm: number): boolean {
  const track = song.tracks.find((each) => each.id === place.trackId);
  if (!track) return false;
  const lengthSec = place.loopSec ?? takeSeconds(take) - place.offsetSec;
  const stretch = { id: '', start: place.startBeat, offsetSec: 0, lengthSec };
  const madeAt = new Map(song.takes.map(({ id, createdAt }) => [id, createdAt]));
  return takesUnder(track, stretch, { bpm, takes: song.takes }).some(
    ({ takeId }) => (madeAt.get(takeId) ?? 0) >= take.createdAt,
  );
}

// ---- Choosing between takes --------------------------------------------------

/** Whether the part a clip belongs to has more than one take to choose from. */
export function hasTakes(tracks: Tracks, clipId: string | null, bpm: number): boolean {
  const found = findClip(tracks, clipId);
  return !!found && compGroup(found.track, found.clip.id, bpm).some((clip) => clip.layers);
}

/** Two places this close, in seconds, are the same: only rounding is between them. */
const SAME_SEC = 1e-3;

export interface BeatRange {
  readonly from: number;
  readonly to: number;
}

/** One take of a part, however the part is cut up. */
export interface TakeLane {
  readonly takeId: string;
  /** What it is called in the clips of the part. */
  readonly layerIds: readonly string[];
  /** The second of the song at which the recording itself begins. */
  readonly beginsSec: number;
  /** Where it has sound within the part, in beats. */
  readonly sound: BeatRange;
  /** Where it is the one that is heard. */
  readonly heard: readonly BeatRange[];
}

/** A part and every take there is of it: all along the part, whatever has been cut and chosen in it. */
export interface TakePart extends BeatRange {
  /** Stretches between one cut and the next. */
  readonly pieces: readonly BeatRange[];
  /** The newest last. */
  readonly lanes: readonly TakeLane[];
}

export function takePart(
  tracks: Tracks,
  clipId: string | null,
  { bpm, takes }: EditContext,
): TakePart | null {
  const found = findClip(tracks, clipId);
  const clips = found ? compGroup(found.track, found.clip.id, bpm) : [];
  if (!clips.some((clip) => clip.layers)) return null;
  const beatSec = secPerBeat(bpm);
  const pieces = clips.map((clip, index) => ({
    from: clip.start,
    // At another tempo one may run into the next, which then cuts it off.
    to: Math.min(clip.start + clip.lengthSec / beatSec, clips[index + 1]?.start ?? Infinity),
  }));
  const part = { from: pieces[0]!.from, to: pieces.at(-1)!.to };

  const lanes: { takeId: string; beginsSec: number; ids: Set<string>; heard: BeatRange[] }[] = [];
  clips.forEach((clip, index) => {
    const active = activeLayer(clip);
    for (const layer of layersOf(clip)) {
      const beginsSec = clip.start * beatSec - clip.offsetSec - layer.shiftSec;
      let lane = lanes.find(
        (each) => each.takeId === layer.takeId && Math.abs(each.beginsSec - beginsSec) < SAME_SEC,
      );
      if (!lane) {
        lane = { takeId: layer.takeId, beginsSec, ids: new Set(), heard: [] };
        lanes.push(lane);
      }
      lane.ids.add(layer.id);
      if (layer.id !== active.id) continue;
      const piece = pieces[index]!;
      const last = lane.heard.at(-1);
      // Straight on from the piece before: for the ear and the eye that is one.
      if (last && Math.abs(piece.from - last.to) * beatSec < SAME_SEC) {
        lane.heard[lane.heard.length - 1] = { from: last.from, to: piece.to };
      } else lane.heard.push(piece);
    }
  });

  const known = new Map(takes.map((take) => [take.id, take]));
  const madeAt = (takeId: string) => known.get(takeId)?.createdAt ?? 0;
  return {
    ...part,
    pieces,
    lanes: lanes
      // Of one recording, the later the round the earlier the recording lies in the song.
      .sort((a, b) => madeAt(a.takeId) - madeAt(b.takeId) || b.beginsSec - a.beginsSec)
      .map(({ takeId, beginsSec, ids, heard }) => {
        const take = known.get(takeId);
        const ends = take ? (beginsSec + takeSeconds(take)) / beatSec : part.to;
        const from = Math.min(part.to, Math.max(part.from, beginsSec / beatSec));
        const sound = { from, to: Math.max(from, Math.min(part.to, ends)) };
        return { takeId, layerIds: [...ids], beginsSec, sound, heard };
      }),
  };
}

/** Without one of the takes of a part. Null when that one is heard somewhere in it. */
export function withoutTake(
  tracks: Tracks,
  clipId: string,
  layerId: string,
  context: EditContext,
): Tracks | null {
  const part = takePart(tracks, clipId, context);
  const lane = part?.lanes.find(({ layerIds }) => layerIds.includes(layerId));
  if (!lane || lane.heard.length > 0) return null;
  return lane.layerIds.reduce((all, id) => removeLayer(all, clipId, id, context.bpm), tracks);
}

/** How many takes there are to choose from, by the clip that says so: the longest of each part. */
export function takeCounts(tracks: Tracks, context: EditContext): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const track of tracks) {
    if (track.kind !== 'audio') continue;
    for (let i = 0; i < track.clips.length;) {
      const group = compGroup(track, track.clips[i]!.id, context.bpm);
      i += Math.max(1, group.length);
      const lanes = takePart(tracks, group[0]?.id ?? null, context)?.lanes.length ?? 0;
      if (lanes < 2) continue;
      const longest = group.reduce((a, b) => (b.lengthSec > a.lengthSec ? b : a));
      counts.set(longest.id, lanes);
    }
  }
  return counts;
}

/**
 * What the clip whose takes are open has become. Clips of a part come and go as
 * takes are chosen, undone and recorded over: then it is another one of the
 * same part. Null when nothing is left to choose from.
 */
export function followTakes(
  before: Tracks,
  after: Tracks,
  clipId: string | null,
  bpm: number,
): string | null {
  if (hasTakes(after, clipId, bpm)) return clipId;
  const found = findClip(before, clipId);
  const track = after.find(({ id }) => id === found?.track.id);
  if (!found || track?.kind !== 'audio') return null;
  const part = compGroup(found.track, found.clip.id, bpm);
  const known = new Set(part.flatMap((clip) => layersOf(clip).map(({ takeId }) => takeId)));
  const [first, last] = [part[0], part.at(-1)];
  if (!first || !last) return null;
  const beatSec = secPerBeat(bpm);
  const end = last.start + last.lengthSec / beatSec;
  const same = track.clips.find(
    (clip) =>
      clip.start < end &&
      clip.start + clip.lengthSec / beatSec > first.start &&
      layersOf(clip).some(({ takeId }) => known.has(takeId)) &&
      hasTakes(after, clip.id, bpm),
  );
  return same?.id ?? null;
}

// ---- A tune into notes -------------------------------------------------------

/** What a part of a song sounds like alone, to be listened to. */
export interface Tune {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  /** The clip asked about and what it played, by which the place in the song is found again. */
  readonly clipId: string;
  readonly takeId: string;
  readonly layerId: string;
  readonly offsetSec: number;
  /** Where in that take the samples begin. */
  readonly fromSec: number;
}

/** The clips that sound as one with this one: a part put together from several takes. */
function wholePart(tracks: Tracks, clipId: string, bpm: number): readonly AudioClip[] {
  const found = findClip(tracks, clipId);
  if (found?.track.kind !== 'audio') return [];
  const { clips } = found.track;
  let from = clips.findIndex(({ id }) => id === clipId);
  let to = from + 1;
  while (from > 0 && isCompCut(clips[from - 1]!, clips[from]!, bpm)) from -= 1;
  while (to < clips.length && isCompCut(clips[to - 1]!, clips[to]!, bpm)) to += 1;
  return clips.slice(from, to);
}

/** The takes that must be there before a clip's tune can be heard. */
export function takesOfTune(tracks: Tracks, clipId: string, bpm: number): string[] {
  return [...new Set(wholePart(tracks, clipId, bpm).map(({ takeId }) => takeId))];
}

type Sound = Pick<AudioBuffer, 'sampleRate' | 'numberOfChannels' | 'getChannelData'>;

/** What a clip plays, in mono. Only a stereo one is a copy. */
function stretchOf(sound: Sound, clip: AudioClip): Float32Array {
  const from = Math.round(clip.offsetSec * sound.sampleRate);
  const to = Math.round((clip.offsetSec + clip.lengthSec) * sound.sampleRate);
  const [left, right] = Array.from({ length: Math.min(2, sound.numberOfChannels) }, (_, channel) =>
    sound.getChannelData(channel).subarray(from, to),
  );
  return right ? right.map((sample, i) => (sample + left![i]!) / 2) : left!;
}

/** What a clip plays, and the rest of its part with it. Null when there is no sound. */
export function tuneOf(
  tracks: Tracks,
  clipId: string,
  soundOf: (takeId: string) => Sound | undefined,
  bpm: number,
): Tune | null {
  const part = wholePart(tracks, clipId, bpm);
  const clip = part.find(({ id }) => id === clipId);
  const first = part[0];
  const sampleRate = clip && soundOf(clip.takeId)?.sampleRate;
  if (!clip || !first || !sampleRate) return null;
  const beatSec = secPerBeat(bpm);
  const at = (each: AudioClip) => (each.start - first.start) * beatSec;
  const tune = {
    clipId,
    takeId: clip.takeId,
    layerId: activeLayer(clip).id,
    offsetSec: clip.offsetSec,
    fromSec: clip.offsetSec - at(clip),
    sampleRate,
  };
  if (part.length === 1) {
    const samples = stretchOf(soundOf(clip.takeId)!, clip);
    return samples.length > 0 ? { ...tune, samples } : null;
  }

  const last = part.at(-1)!;
  const samples = new Float32Array(Math.ceil((at(last) + last.lengthSec) * sampleRate) + 1);
  for (const each of part) {
    const sound = soundOf(each.takeId);
    if (!sound) return null;
    const own = stretchOf(sound, each);
    const heard =
      sound.sampleRate === sampleRate ? own : resample(own, sampleRate / sound.sampleRate);
    const start = Math.round(at(each) * sampleRate);
    // Where the next piece begins, this one ends.
    samples.set(heard.subarray(0, samples.length - start), start);
  }
  return { ...tune, samples };
}

/** Where in the song a moment of a take is heard, in seconds, wherever its clip is now. Null when it has gone. */
function placeInSong(
  tracks: Tracks,
  tune: Tune,
  bpm: number,
): ((takeSec: number) => number) | null {
  const clips = tracks.flatMap((track) => (track.kind === 'audio' ? track.clips : []));
  const own = clips.find(({ id }) => id === tune.clipId);
  // Under another name when a different take has been chosen for a part of it.
  for (const clip of own ? [own, ...clips] : clips) {
    // The same take can be there several times over, once for every time round.
    const layers = layersOf(clip).filter(({ takeId }) => takeId === tune.takeId);
    const away = ({ shiftSec }: ClipLayer) => Math.abs(clip.offsetSec + shiftSec - tune.offsetSec);
    const layer =
      layers.find(({ id }) => id === tune.layerId) ?? layers.sort((a, b) => away(a) - away(b))[0];
    if (!layer) continue;
    const startsAt = clip.start * secPerBeat(bpm) - clip.offsetSec - layer.shiftSec;
    return (takeSec) => startsAt + takeSec;
  }
  return null;
}

/**
 * A new instrument track with a tune written out on it, at the place in the
 * song where it is sung now. Null when the recording has gone, or there is no
 * room for a track.
 */
export function withTune(
  tracks: Tracks,
  tune: Tune,
  heard: readonly MelodyNote[],
  scale: Scale | null,
  context: EditContext,
): { tracks: Tracks; trackId: string; clipId: string } | null {
  const songSec = placeInSong(tracks, tune, context.bpm);
  const added = addNoteTrack(tracks, 'lead');
  if (!songSec || added === tracks) return null;
  const source = tracks.find((track) => track.clips.some(({ id }) => id === tune.clipId));
  const trackId = added.at(-1)!.id;
  const clipId = newId();
  const beatSec = secPerBeat(context.bpm);
  const beatOf = (sec: number) => songSec(tune.fromSec + sec) / beatSec;
  const notes = heard.map((note) => ({
    midi: toScale(note.midi, scale),
    start: Math.max(0, beatOf(note.startSec)),
    length: note.lengthSec / beatSec,
    velocity: note.velocity,
  }));
  const named = source ? changeTrack(added, trackId, { name: tuneName(source.name) }) : added;
  const laid = layNotes(named, trackId, Math.max(0, beatOf(0)), notes, context, clipId);
  return laid === named ? null : { tracks: laid, trackId, clipId };
}

const TUNE = ' notes';

function tuneName(track: string): string {
  return `${track.slice(0, MAX_NAME_LENGTH - TUNE.length).trim()}${TUNE}`;
}
