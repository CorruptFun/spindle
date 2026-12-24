/** From the song as it is edited to the things that happen when it plays. */
import { RIDE_PARAMS, type RideParam, type RidePoint, type StripRides } from '@/engine/fx/types';
import { STEPS_PER_BAR, STEPS_PER_BEAT } from '@/engine/sequencer/types';
import { startsAnew, stepDurationSec, swingDelaySec } from '@/engine/sequencer/core';
import type {
  AudioEvent,
  DrumHit,
  NoteEvent,
  SongScore,
  StripSettings,
} from '@/engine/tracks/types';
import { mixLoop } from '../layers';
import { isSilentLane } from '../pattern';
import type { StudioProject } from '../types';
import { isCompCut } from './comp';
import { heardNotes } from './notes';
import { instrumentOf, ringsUntil } from './sample';
import { secPerBeat, songEnd } from './time';
import {
  BEATS_PER_BAR,
  takeSeconds,
  type AudioClip,
  type AudioTrack,
  type Automation,
  type DrumTrack,
  type NoteTrack,
  type Scale,
  type Take,
  type Tracks,
} from './types';
import { voiceBufferId } from './voice';

/** Two pieces of a take this close to continuous are one. A tenth of a millisecond. */
const JOIN_SEC = 1e-4;
/** How long both tries sound where a part is cut from one to the other. */
const BLEND_SEC = 0.01;
/** Less than this and the player's own short fades do it just as well. */
const LEAST_BLEND_SEC = 0.002;

export interface ScoreOptions {
  /** The song's scale, which voices are made for. */
  readonly scale?: Scale | null;
  /** Whether a made version of a recording is there to be played. Without this, none is. */
  readonly ready?: (bufferId: string) => boolean;
  /** The song's recordings, to know where they run out. */
  readonly takes?: readonly Take[];
}

/**
 * An audio track's clips as events. After a tempo change a recording can run
 * into the clip behind it; that one then cuts it off, here and not in the song,
 * so going back to the old tempo brings it back. Pieces that carry straight on
 * from each other, like the halves of a split, are played as one so that the
 * cut cannot be heard. From one try at a part to another the cut is blended.
 */
function audioEvents(track: AudioTrack, bpm: number, options: ScoreOptions): AudioEvent[] {
  const beatSec = secPerBeat(bpm);
  const { scale = null, ready } = options;
  const lengths = new Map(options.takes?.map((take) => [take.id, takeSeconds(take)]));
  const bufferOf = (takeId: string) => {
    const made = ready && voiceBufferId(track, takeId, scale);
    return made && ready(made) ? made : takeId;
  };
  const events: AudioEvent[] = [];
  /** The clip that the latest event ends with. */
  let lastClip: AudioClip | null = null;
  track.clips.forEach((clip, index) => {
    const atSec = clip.start * beatSec;
    const next = track.clips[index + 1];
    const room = next ? next.start * beatSec - atSec : Infinity;
    if (room <= 0) return;
    const cutShort = room < clip.lengthSec - JOIN_SEC;
    const event: AudioEvent = {
      stripId: track.id,
      bufferId: bufferOf(clip.takeId),
      atSec,
      offsetSec: clip.offsetSec,
      durationSec: Math.min(clip.lengthSec, room),
      fadeInSec: clip.fadeInSec,
      fadeOutSec: cutShort ? 0 : clip.fadeOutSec,
    };
    const last = events.at(-1);
    if (
      last &&
      last.bufferId === event.bufferId &&
      last.fadeOutSec === 0 &&
      event.fadeInSec === 0 &&
      Math.abs(last.atSec + last.durationSec - event.atSec) < JOIN_SEC &&
      Math.abs(last.offsetSec + last.durationSec - event.offsetSec) < JOIN_SEC
    ) {
      events[events.length - 1] = {
        ...last,
        durationSec: event.atSec + event.durationSec - last.atSec,
        fadeOutSec: event.fadeOutSec,
      };
    } else {
      const blended =
        last &&
        lastClip &&
        isCompCut(lastClip, clip, bpm) &&
        blend(last, event, lengths.get(lastClip.takeId));
      if (blended) events.splice(-1, 1, ...blended);
      else events.push(event);
    }
    lastClip = clip;
  });
  return events;
}

/**
 * Two events that meet, made to run into each other. Halfway each is at 0.707,
 * so two different recordings are together as loud as either. Null when one of
 * them has no more audio to do it with, or someone gave the cut a fade.
 */
function blend(a: AudioEvent, b: AudioEvent, audioSec = Infinity): [AudioEvent, AudioEvent] | null {
  if (a.fadeOutSec > 0 || b.fadeInSec > 0) return null;
  const half = Math.min(
    BLEND_SEC / 2,
    audioSec - a.offsetSec - a.durationSec,
    b.offsetSec,
    a.durationSec / 4,
    b.durationSec / 4,
  );
  if (half < LEAST_BLEND_SEC / 2) return null;
  const fadeSec = half * Math.SQRT2;
  return [
    { ...a, durationSec: a.durationSec + half, fadeOutSec: fadeSec },
    {
      ...b,
      atSec: b.atSec - half,
      offsetSec: b.offsetSec - half,
      durationSec: b.durationSec + half,
      fadeInSec: fadeSec,
    },
  ];
}

/**
 * The hits of the drum track. Steps in a row on a pad that is held or goes
 * round are one long touch, as they are when the loop plays by itself. The
 * touch runs on from one clip into the next where that carries on with the same
 * loop, like the halves of a split, and otherwise ends with its clip.
 */
function drumHits(track: DrumTrack, beat: StudioProject): DrumHit[] {
  const hits: DrumHit[] = [];
  const stepSec = stepDurationSec(beat.bpm);
  const loops = beat.slots.map((loop) => {
    const { bars, lanes } = mixLoop(loop);
    const playing = lanes.flatMap((lane, pad) =>
      isSilentLane(lane) ? [] : [{ pad, lane, mode: beat.pads?.[pad]?.mode ?? 'once' }],
    );
    return { steps: bars * STEPS_PER_BAR, playing };
  });

  const down = new Map<number, DrumHit>();
  const letGo = (pad: number, atSec: number): void => {
    const touch = down.get(pad);
    if (!touch) return;
    down.delete(pad);
    hits.push({ ...touch, durationSec: atSec - touch.atSec });
  };
  /** Where the last clip left off: in the song, and in its loop. */
  let last = { slot: -1, end: 0, step: 0 };
  const letAllGo = (): void => {
    for (const pad of [...down.keys()]) letGo(pad, last.end * stepSec);
  };

  for (const clip of track.clips) {
    const loop = loops[clip.slot];
    if (!loop) continue;
    const first = Math.round(clip.start * STEPS_PER_BEAT);
    const offset = Math.round(clip.offset * STEPS_PER_BEAT);
    const count = Math.round(clip.length * STEPS_PER_BEAT);
    const carriesOn =
      last.slot === clip.slot && last.end === first && last.step === offset % loop.steps;
    if (!carriesOn) letAllGo();
    for (let n = 0; n < count; n += 1) {
      const step = (offset + n) % loop.steps;
      const atSec = (first + n) * stepSec + swingDelaySec(step, beat.swing, stepSec);
      for (const { pad, lane, mode } of loop.playing) {
        const velocity = lane[step] ?? 0;
        if (mode === 'once') {
          if (velocity > 0) hits.push({ pad, velocity, atSec });
          continue;
        }
        if (down.has(pad)) {
          if (velocity > 0 && !startsAnew(mode, lane, step)) continue;
          letGo(pad, atSec);
        }
        if (velocity > 0) down.set(pad, { pad, velocity, atSec });
      }
    }
    last = { slot: clip.slot, end: first + count, step: (offset + count) % loop.steps };
  }
  letAllGo();
  return hits.sort((a, b) => a.atSec - b.atSec);
}

function noteEvents(track: NoteTrack, beatSec: number): NoteEvent[] {
  return track.clips.flatMap((clip) =>
    heardNotes(clip).map((note) => ({
      stripId: track.id,
      midi: note.midi,
      velocity: note.velocity,
      atSec: (clip.start + note.start - clip.offset) * beatSec,
      // A note does not outlast its clip.
      durationSec: Math.min(note.length, clip.offset + clip.length - note.start) * beatSec,
    })),
  );
}

function ridesOf(automation: Automation, beatSec: number): StripRides | null {
  const rides: Partial<Record<RideParam, readonly RidePoint[]>> = {};
  for (const param of RIDE_PARAMS) {
    const points = automation[param];
    if (!points?.length) continue;
    rides[param] = points.map(({ beat, value }) => ({ atSec: beat * beatSec, value }));
  }
  return Object.keys(rides).length > 0 ? rides : null;
}

export function buildScore(
  tracks: Tracks,
  beat: StudioProject,
  options: ScoreOptions = {},
): SongScore {
  const beatSec = secPerBeat(beat.bpm);
  const drums = tracks.find((track): track is DrumTrack => track.kind === 'drums');
  const instruments = tracks.filter((track): track is NoteTrack => track.kind === 'notes');
  const notes = instruments
    .flatMap((track) => noteEvents(track, beatSec))
    .sort((a, b) => a.atSec - b.atSec);
  const endSec = songEnd(tracks, beat.bpm) * beatSec;
  const ringSec = ringsUntil(instruments, notes) - endSec;
  return {
    events: tracks.flatMap((track) =>
      track.kind === 'audio' ? audioEvents(track, beat.bpm, options) : [],
    ),
    hits: drums ? drumHits(drums, beat) : [],
    drumStripId: drums?.id ?? '',
    instruments: new Map(instruments.map((track) => [track.id, instrumentOf(track)])),
    notes,
    rides: new Map(
      tracks.flatMap((track) => {
        const rides = ridesOf(track.automation, beatSec);
        return rides ? [[track.id, rides] as const] : [];
      }),
    ),
    secPerBeat: beatSec,
    beatsPerBar: BEATS_PER_BAR,
    endSec,
    ...(ringSec > 0 && { ringSec }),
  };
}

/** One track of a score alone, as long as the whole song. */
export function scoreOf(score: SongScore, stripId: string): SongScore {
  const only = <T>(map: ReadonlyMap<string, T>) =>
    new Map([...map].filter(([id]) => id === stripId));
  return {
    ...score,
    events: score.events.filter((event) => event.stripId === stripId),
    hits: stripId === score.drumStripId ? score.hits : [],
    notes: score.notes.filter((note) => note.stripId === stripId),
    instruments: only(score.instruments),
    rides: only(score.rides),
  };
}

/** The tracks that can be heard. When anything is soloed, only soloed tracks sound, muted or not. */
export function audibleTracks(tracks: Tracks): Set<string> {
  const solo = tracks.some((track) => track.soloed);
  return new Set(
    tracks.filter((track) => (solo ? track.soloed : !track.muted)).map((track) => track.id),
  );
}

/** Each track's place in the mix. */
export function stripSettings(tracks: Tracks): Map<string, StripSettings> {
  const audible = audibleTracks(tracks);
  return new Map(
    tracks.map((track) => [
      track.id,
      {
        volume: track.volume,
        pan: track.pan,
        audible: audible.has(track.id),
        effects: track.effects,
      },
    ]),
  );
}
