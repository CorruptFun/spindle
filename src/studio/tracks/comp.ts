/**
 * Making one good part out of several tries. Every try at a part is a layer of
 * its clip: a recording that lines up with it. The best of them is made by
 * cutting the clip up and choosing a layer for each piece, so that everything
 * else that can be done to clips can be done to the result.
 *
 * Pure, like edit.ts: the very same tracks come back when nothing changed.
 */
import { findClip, fitFades, mapTrack, placeClip, withClips, type EditContext } from './edit';
import { newId } from './ids';
import { isAudioClip, secPerBeat } from './time';
import {
  MIN_AUDIO_CLIP_SEC,
  takeSeconds,
  type AudioClip,
  type ClipLayer,
  type Take,
  type Track,
  type Tracks,
} from './types';

/** The most tries one clip keeps. */
export const MAX_LAYERS = 16;
/** Two places this close are the same. A tenth of a millisecond: nobody hears it, and rounding stays below it. */
const SAME_SEC = 1e-4;
/** The last bit of a recording that went round is not a try unless it is this long. */
const LEAST_ROUND_SEC = 0.5;

/** Everything a clip could play. Only itself, under the name of its recording, when it has no layers. */
export function layersOf(clip: AudioClip): readonly ClipLayer[] {
  return clip.layers ?? [{ id: clip.takeId, takeId: clip.takeId, shiftSec: 0 }];
}

function isHeard(clip: Pick<AudioClip, 'takeId'>, layer: ClipLayer): boolean {
  return layer.takeId === clip.takeId && Math.abs(layer.shiftSec) < SAME_SEC;
}

/** The layer that is heard. */
export function activeLayer(clip: AudioClip): ClipLayer {
  const layers = layersOf(clip);
  return layers.find((layer) => isHeard(clip, layer)) ?? layers[0]!;
}

/** Where in its take a layer is at the clip's start. Before 0, it begins later than the clip. */
function placeOf(clip: AudioClip, layer: ClipLayer): number {
  return clip.offsetSec + layer.shiftSec;
}

function withLayers(clip: AudioClip, layers: readonly ClipLayer[]): AudioClip {
  if (layers.length > 1) return { ...clip, layers };
  const { layers: gone, ...plain } = clip;
  return gone ? plain : clip;
}

/** The layers of a clip as they are when `heard` is the one that plays. */
function hearing(clip: AudioClip, heard: ClipLayer): AudioClip {
  return {
    ...clip,
    takeId: heard.takeId,
    offsetSec: placeOf(clip, heard),
    layers: layersOf(clip).map((layer) => ({
      ...layer,
      shiftSec: layer.id === heard.id ? 0 : layer.shiftSec - heard.shiftSec,
    })),
  };
}

/**
 * Whether a layer of one clip and a layer of another are the same try. Layers
 * keep their names when a clip is cut up. A clip without any has no names to go
 * by, so there it is whether both play the same audio at the same time.
 */
function sameTry(
  a: AudioClip,
  layerA: ClipLayer,
  b: AudioClip,
  layerB: ClipLayer,
  beatSec: number,
): boolean {
  if (layerA.takeId !== layerB.takeId) return false;
  if (a.layers && b.layers) return layerA.id === layerB.id;
  const apart = (b.start - a.start) * beatSec;
  return Math.abs(placeOf(b, layerB) - placeOf(a, layerA) - apart) < SAME_SEC;
}

/** Seconds from the end of a clip to the start of one behind it. Below 0 when they overlap. */
function gapSec(a: AudioClip, b: AudioClip, beatSec: number): number {
  return (b.start - a.start) * beatSec - a.lengthSec;
}

/**
 * Whether two clips, one straight after the other on their track, are pieces of
 * one part. After a tempo change one may run into the next, which then cuts it off.
 */
function samePart(a: AudioClip, b: AudioClip, beatSec: number): boolean {
  if (!a.layers && !b.layers) return false;
  if (gapSec(a, b, beatSec) > SAME_SEC) return false;
  return layersOf(a).some((one) => layersOf(b).some((other) => sameTry(a, one, b, other, beatSec)));
}

/** Whether the cut between two clips, one straight after the other, is one made by choosing layers. */
export function isCompCut(a: AudioClip, b: AudioClip, bpm: number): boolean {
  const beatSec = secPerBeat(bpm);
  return samePart(a, b, beatSec) || (!!b.blend && gapSec(a, b, beatSec) <= SAME_SEC);
}

/** The clips in a row around one, as long as each belongs with the next. */
function rowAround(
  track: Track | undefined,
  clipId: string,
  belong: (a: AudioClip, b: AudioClip) => boolean,
): readonly AudioClip[] {
  if (track?.kind !== 'audio') return [];
  const { clips } = track;
  let from = clips.findIndex((clip) => clip.id === clipId);
  if (from < 0) return [];
  let to = from + 1;
  while (from > 0 && belong(clips[from - 1]!, clips[from]!)) from -= 1;
  while (to < clips.length && belong(clips[to - 1]!, clips[to]!)) to += 1;
  return clips.slice(from, to);
}

/** The pieces of the part a clip belongs to, in order: clips that touch and share layers. */
export function compGroup(track: Track, clipId: string, bpm: number): readonly AudioClip[] {
  const beatSec = secPerBeat(bpm);
  return rowAround(track, clipId, (a, b) => samePart(a, b, beatSec));
}

/** A stretch of a clip, in seconds from its start, that is to play the chosen layer. */
interface Span {
  readonly layer: ClipLayer;
  readonly from: number;
  readonly to: number;
  /** False when that is what it played already. */
  readonly fresh: boolean;
  /** Whether what was heard goes on after it. */
  readonly rest: boolean;
}

/**
 * How much of a clip can play a layer between two places. What would be left
 * over at either end is long enough to be a clip, or goes along if it can.
 * `heardSec` is how much of the clip is heard before the next one cuts it off.
 */
function spanIn(
  clip: AudioClip,
  layer: ClipLayer,
  take: Take,
  fromSec: number,
  toSec: number,
  heardSec: number,
): Span | null {
  if (isHeard(clip, layer)) {
    return { layer, from: 0, to: clip.lengthSec, fresh: false, rest: false };
  }
  const starts = -placeOf(clip, layer);
  const ends = starts + takeSeconds(take);
  let from = Math.max(fromSec, starts, 0);
  let to = Math.min(toSec, ends, heardSec);
  if (to - from < SAME_SEC) return null;
  if (from < MIN_AUDIO_CLIP_SEC) from = starts < SAME_SEC ? 0 : MIN_AUDIO_CLIP_SEC;
  let rest = true;
  if (heardSec - to < MIN_AUDIO_CLIP_SEC) {
    rest = ends < heardSec - SAME_SEC;
    to = rest ? heardSec - MIN_AUDIO_CLIP_SEC : Math.min(clip.lengthSec, ends);
  }
  return to - from >= SAME_SEC ? { layer, from, to, fresh: true, rest } : null;
}

function part(clip: AudioClip, from: number, to: number, beatSec: number): AudioClip {
  const { blend, ...rest } = clip;
  return fitFades({
    ...rest,
    ...(from === 0 && blend && { blend }),
    start: from === 0 ? clip.start : clip.start + from / beatSec,
    offsetSec: Math.max(0, clip.offsetSec + from),
    lengthSec: to - from,
    fadeInSec: from === 0 ? clip.fadeInSec : 0,
    fadeOutSec: to < clip.lengthSec - SAME_SEC ? 0 : clip.fadeOutSec,
  });
}

/** Without the oldest beyond MAX_LAYERS. The one that is heard stays. */
function atMost(layers: readonly ClipLayer[], clip: Pick<AudioClip, 'takeId'>): ClipLayer[] {
  const kept = [...layers];
  while (kept.length > MAX_LAYERS) {
    kept.splice(
      kept.findIndex((layer) => !isHeard(clip, layer)),
      1,
    );
  }
  return kept;
}

/** Whether a list has the same audio in the same place already, under whatever name. */
function has(layers: readonly ClipLayer[], { takeId, shiftSec }: ClipLayer): boolean {
  return layers.some(
    (known) => known.takeId === takeId && Math.abs(known.shiftSec - shiftSec) < SAME_SEC,
  );
}

/** Add a layer if it is not there yet. Under its own name, or a new one if another has it. */
function addLayer(layers: ClipLayer[], layer: ClipLayer): void {
  if (has(layers, layer)) return;
  const taken = layers.some(({ id }) => id === layer.id);
  layers.push(taken ? { ...layer, id: newId() } : layer);
}

/**
 * A list of layers, as saved, made into one that a clip playing `takeId` can
 * have: what is heard is among them, every try once and under its own name.
 * Null when that leaves no choice.
 */
export function repairLayers(
  layers: readonly ClipLayer[],
  takeId: string,
): readonly ClipLayer[] | null {
  const sound: ClipLayer[] = [];
  for (const layer of layers) addLayer(sound, layer);
  addLayer(sound, { id: newId(), takeId, shiftSec: 0 });
  return sound.length > 1 ? atMost(sound, { takeId }) : null;
}

/** Two pieces that carry straight on from each other as one, with the layers of both. */
function joined(a: AudioClip, b: AudioClip, beatSec: number): AudioClip {
  const layers = [...layersOf(a)];
  const back = (b.start - a.start) * beatSec;
  for (const layer of layersOf(b)) {
    if (layersOf(a).some((known) => sameTry(a, known, b, layer, beatSec))) continue;
    addLayer(layers, { ...layer, shiftSec: placeOf(b, layer) - back - a.offsetSec });
  }
  const whole = {
    ...a,
    lengthSec: b.offsetSec + b.lengthSec - a.offsetSec,
    fadeOutSec: b.fadeOutSec,
  };
  return fitFades(withLayers(whole, atMost(layers, whole)));
}

/**
 * The pieces that stand in for a row of clips once the chosen try plays in it:
 * one unbroken piece of it, and what is left of the first and last clip around it.
 */
function choose(
  row: readonly AudioClip[],
  spans: readonly Span[],
  clipId: string,
  beatSec: number,
): AudioClip[] {
  const [head, tail] = [row[0]!, row[row.length - 1]!];
  const [start, end] = [spans[0]!, spans[spans.length - 1]!];
  const heard = row
    .map((clip, index) => {
      const { layer, from, to, fresh } = spans[index]!;
      return fresh ? part(hearing(clip, layer), from, to, beatSec) : clip;
    })
    .reduce((a, b) => joined(a, b, beatSec));
  const pieces: AudioClip[] = [];
  if (start.from > 0) pieces.push(part(head, 0, start.from, beatSec));
  // It keeps the name of a clip that begins in it, the one asked about before all others.
  const names = (start.from > 0 ? row.slice(1) : row).map(({ id }) => id);
  pieces.push({ ...heard, id: names.find((id) => id === clipId) ?? names[0] ?? newId() });
  if (end.rest) pieces.push({ ...part(tail, end.to, tail.lengthSec, beatSec), id: newId() });
  return pieces;
}

/**
 * Play a layer between two beats, all along the part the clip belongs to. Only
 * where that try has audio: elsewhere what was heard stays. Pieces that then
 * play the same try straight on become one clip again.
 */
export function chooseLayer(
  tracks: Tracks,
  clipId: string,
  layerId: string,
  from: number,
  to: number,
  context: EditContext,
): Tracks {
  const found = findClip(tracks, clipId);
  if (!found || !isAudioClip(found.clip) || Number.isNaN(from) || Number.isNaN(to)) return tracks;
  const { track, clip } = found;
  const beatSec = secPerBeat(context.bpm);
  const group = compGroup(track, clipId, context.bpm);
  const owner = [clip, ...group].find((each) => layersOf(each).some(({ id }) => id === layerId));
  const wanted = owner && layersOf(owner).find(({ id }) => id === layerId);
  const take = context.takes.find(({ id }) => id === wanted?.takeId);
  if (!owner || !wanted || !take) return tracks;

  const spans = group.map((each): Span | null => {
    const layer = layersOf(each).find((one) => sameTry(owner, wanted, each, one, beatSec));
    if (!layer) return null;
    const next = track.clips[track.clips.findIndex(({ id }) => id === each.id) + 1];
    const room = next ? (next.start - each.start) * beatSec : Infinity;
    const place = (beat: number) => (beat - each.start) * beatSec;
    return spanIn(each, layer, take, place(from), place(to), Math.min(each.lengthSec, room));
  });

  /** Whether the chosen try runs on over the cut between a piece and the next, and nobody faded it there. */
  const runsOn = (index: number): boolean => {
    const [a, b] = [group[index], group[index + 1]];
    const [one, other] = [spans[index], spans[index + 1]];
    return (
      !!(a && b && one && other) &&
      (one.fresh || other.fresh) &&
      one.to > a.lengthSec - SAME_SEC &&
      other.from === 0 &&
      a.fadeOutSec === 0 &&
      b.fadeInSec === 0 &&
      Math.abs(gapSec(a, b, beatSec)) < SAME_SEC &&
      Math.abs(placeOf(a, one.layer) + a.lengthSec - placeOf(b, other.layer)) < SAME_SEC
    );
  };

  // What takes the place of each clip on the track. A row that became one stands where its first was.
  const made = new Map<string, readonly AudioClip[]>();
  for (let first = 0; first < group.length;) {
    let next = first + 1;
    while (runsOn(next - 1)) next += 1;
    const row = group.slice(first, next);
    const chosen = spans.slice(first, next).filter((span) => span !== null);
    first = next;
    const seconds = chosen.reduce((sum, span) => sum + span.to - span.from, 0);
    if (!chosen.some((span) => span.fresh) || seconds < MIN_AUDIO_CLIP_SEC - SAME_SEC) continue;
    for (const { id } of row) made.set(id, []);
    made.set(row[0]!.id, choose(row, chosen, clipId, beatSec));
  }
  if (made.size === 0) return tracks;
  return mapTrack(tracks, track.id, (each) =>
    withClips(
      each,
      (each.clips as readonly AudioClip[]).flatMap((one) => made.get(one.id) ?? [one]),
    ),
  );
}

/**
 * The part a clip belongs to when the tempo is not known: clips in a row whose
 * layers have a name in common, touching or not.
 */
function relatives(track: Track, clipId: string): readonly AudioClip[] {
  return rowAround(
    track,
    clipId,
    (a, b) =>
      !!(a.layers || b.layers) &&
      layersOf(a).some(({ id }) => layersOf(b).some((other) => other.id === id)),
  );
}

/**
 * Take a layer away from the whole part. Nothing happens if it is heard
 * anywhere in it. Without `bpm`, pieces that no longer touch are part of it as well.
 */
export function removeLayer(tracks: Tracks, clipId: string, layerId: string, bpm?: number): Tracks {
  const found = findClip(tracks, clipId);
  if (!found) return tracks;
  const { track } = found;
  const row = bpm === undefined ? relatives(track, clipId) : compGroup(track, clipId, bpm);
  const owners = row.filter((clip) => layersOf(clip).some(({ id }) => id === layerId));
  if (owners.length === 0 || owners.some((clip) => activeLayer(clip).id === layerId)) return tracks;
  const without = (clip: AudioClip) =>
    withLayers(
      clip,
      layersOf(clip).filter(({ id }) => id !== layerId),
    );
  return changeClips(tracks, track.id, (clip) => (owners.includes(clip) ? without(clip) : clip));
}

/**
 * Settle on what is heard: the other tries are let go of, and it sounds as it
 * did. Without `bpm`, pieces that no longer touch are settled as well.
 */
export function keepChosen(tracks: Tracks, clipId: string, bpm?: number): Tracks {
  const found = findClip(tracks, clipId);
  if (!found) return tracks;
  const { track } = found;
  const row = bpm === undefined ? relatives(track, clipId) : compGroup(track, clipId, bpm);
  if (!row.some((clip) => clip.layers)) return tracks;
  return changeClips(tracks, track.id, (clip) => {
    const index = row.indexOf(clip);
    if (index < 0) return clip;
    const plain = withLayers(clip, []);
    return index > 0 ? { ...plain, blend: true } : plain;
  });
}

function changeClips(
  tracks: Tracks,
  trackId: string,
  change: (clip: AudioClip) => AudioClip,
): Tracks {
  return mapTrack(tracks, trackId, (track) =>
    track.kind === 'audio' ? withClips(track, track.clips.map(change)) : track,
  );
}

/** Where a clip lies and what it plays: enough to line others up with it. */
type Stretch = Pick<AudioClip, 'id' | 'start' | 'offsetSec' | 'lengthSec'>;

/** The tries on a track that a clip put down there would cover, lined up with it, oldest first. */
export function takesUnder(track: Track, clip: Stretch, context: EditContext): ClipLayer[] {
  if (track.kind !== 'audio') return [];
  const beatSec = secPerBeat(context.bpm);
  const takes = new Map(context.takes.map((take) => [take.id, take]));
  const old: ClipLayer[] = [];
  for (const other of track.clips) {
    const ahead = (clip.start - other.start) * beatSec;
    const overlap = Math.min(other.lengthSec - ahead, clip.lengthSec) - Math.max(0, -ahead);
    if (other.id === clip.id || overlap < MIN_AUDIO_CLIP_SEC) continue;
    for (const layer of layersOf(other)) {
      const place = placeOf(other, layer) + ahead;
      const take = takes.get(layer.takeId);
      const ends = take ? takeSeconds(take) - place : Infinity;
      if (Math.min(ends, clip.lengthSec) - Math.max(0, -place) < MIN_AUDIO_CLIP_SEC) continue;
      addLayer(old, { ...layer, shiftSec: place - clip.offsetSec });
    }
  }
  const madeAt = ({ takeId }: ClipLayer) => takes.get(takeId)?.createdAt ?? 0;
  return old.sort((a, b) => madeAt(a) - madeAt(b));
}

/** Put a new recording on a track, with everything it covers as layers under it. */
export function recordOver(
  tracks: Tracks,
  trackId: string,
  clip: AudioClip,
  context: EditContext,
): Tracks {
  const track = tracks.find(({ id }) => id === trackId);
  if (track?.kind !== 'audio') return tracks;
  const own = clip.layers ?? [{ id: newId(), takeId: clip.takeId, shiftSec: 0 }];
  const old = takesUnder(track, clip, context).filter((layer) => !has(own, layer));
  const over = withLayers(clip, atMost([...old, ...own], clip));
  return placeClip(tracks, trackId, over, context);
}

/**
 * The clip of a recording that went round a stretch of the song, with a layer
 * for every time round. The last whole one is heard. `offsetSec` is where in
 * the take the first began. Null when there is nothing in it to hear.
 */
export function loopClip({
  take,
  offsetSec,
  startBeat,
  loopBeats,
  bpm,
  id = newId(),
}: {
  readonly take: Take;
  readonly offsetSec: number;
  readonly startBeat: number;
  readonly loopBeats: number;
  readonly bpm: number;
  readonly id?: string;
}): AudioClip | null {
  const roundSec = loopBeats * secPerBeat(bpm);
  const first = Math.max(0, offsetSec);
  const audioSec = takeSeconds(take) - first;
  if (!(roundSec >= MIN_AUDIO_CLIP_SEC) || !(audioSec >= MIN_AUDIO_CLIP_SEC)) return null;
  const whole = Math.floor((audioSec + SAME_SEC) / roundSec);
  const more = audioSec - whole * roundSec >= LEAST_ROUND_SEC ? 1 : 0;
  const heard = Math.max(0, whole - 1);
  const clip: AudioClip = {
    id,
    start: startBeat,
    takeId: take.id,
    offsetSec: first + heard * roundSec,
    lengthSec: Math.min(roundSec, audioSec - heard * roundSec),
    fadeInSec: 0,
    fadeOutSec: 0,
  };
  const layers = Array.from({ length: Math.max(1, whole + more) }, (_, round) => ({
    id: newId(),
    takeId: take.id,
    shiftSec: (round - heard) * roundSec,
  }));
  return withLayers(clip, atMost(layers, clip));
}
