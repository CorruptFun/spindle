import { describe, expect, it } from 'vitest';
import {
  activeLayer,
  addAudioTrack,
  addNoteTrack,
  chooseLayer,
  deleteClip,
  layersOf,
  MAX_LAYERS,
  moveClip,
  newSong,
  trimClipStart,
  type AudioClip,
  type SongDoc,
  type Take,
  type Tracks,
} from '@/studio/tracks';
import {
  followTakes,
  isTaken,
  takeCounts,
  takePart,
  takesOfTune,
  tuneOf,
  withoutTake,
  withRecording,
  withTune,
} from './takes';

const RATE = 1000;
const BPM = 120;

const take = (id: string, seconds: number, createdAt = 1): Take => ({
  id,
  name: id,
  kind: 'recording',
  sampleRate: RATE,
  frames: seconds * RATE,
  channels: 1,
  createdAt,
});

function songWithTrack(): { song: SongDoc; trackId: string } {
  const song = newSong('s');
  const tracks = addAudioTrack(song.tracks);
  return { song: { ...song, tracks }, trackId: tracks[1]!.id };
}

const audioClips = (tracks: Tracks) =>
  tracks.flatMap((track) => (track.kind === 'audio' ? track.clips : [])) as AudioClip[];

/** Where in its take each layer is at the clip's start. */
const places = (clip: AudioClip) => layersOf(clip).map((layer) => clip.offsetSec + layer.shiftSec);

describe('a recording that went round', () => {
  // Four beats at 120 are two seconds; the count-in and the way in are 2.1.
  const place = (trackId: string) => ({ trackId, startBeat: 4, offsetSec: 2.1, loopSec: 2 });

  it('is one clip with a take for every time round, the last whole one heard', () => {
    const { song, trackId } = songWithTrack();
    const { tracks, clipId, crowded } = withRecording(song, take('a', 9), place(trackId), BPM);
    const [clip] = audioClips(tracks);
    expect(clip).toMatchObject({ id: clipId, start: 4, takeId: 'a', lengthSec: 2 });
    expect(clip!.offsetSec).toBeCloseTo(6.1);
    expect(places(clip!).map((at) => at.toFixed(3))).toEqual(['2.100', '4.100', '6.100', '8.100']);
    expect(crowded).toBe(false);
  });

  it('does not lose the first take to what came in while the last was being stopped', () => {
    const { song, trackId } = songWithTrack();
    const long = take('a', 2.1 + MAX_LAYERS * 2 + 0.9);
    const [clip] = audioClips(withRecording(song, long, place(trackId), BPM).tracks);
    expect(places(clip!)[0]).toBeCloseTo(2.1);
    expect(clip!.layers).toHaveLength(MAX_LAYERS);

    // The same with takes there already: together they are no more than a part can hold.
    const first = withRecording(song, take('b', 2.1 + 6.2), place(trackId), BPM);
    const second = withRecording(
      { ...song, ...first },
      { ...long, createdAt: 2 },
      place(trackId),
      BPM,
    );
    const [both] = audioClips(second.tracks);
    expect(both!.layers!.map((layer) => layer.takeId)).toEqual([
      ...Array(3).fill('b'),
      ...Array(MAX_LAYERS - 3).fill('a'),
    ]);
    expect(second.crowded).toBe(false);
  });

  it('keeps its rounds when the song has another tempo by the time it is recovered', () => {
    const { song, trackId } = songWithTrack();
    const [clip] = audioClips(withRecording(song, take('a', 6.1), place(trackId), 90).tracks);
    expect(clip).toMatchObject({ start: 4, lengthSec: expect.closeTo(2) });
    expect(places(clip!).map((at) => at.toFixed(3))).toEqual(['2.100', '4.100']);
  });

  it('is only listed when it was stopped in the count-in', () => {
    const { song, trackId } = songWithTrack();
    const made = withRecording(song, take('a', 2.12), place(trackId), BPM);
    expect(made).toMatchObject({ clipId: null, tracks: song.tracks });
    expect(made.takes).toHaveLength(1);
  });
});

describe('recording over', () => {
  const at = (trackId: string, startBeat: number) => ({ trackId, startBeat, offsetSec: 0 });

  it('keeps what was there as a take, and a file takes its place', () => {
    const { song, trackId } = songWithTrack();
    const old = withRecording(song, take('old', 4), at(trackId, 0), BPM);
    const over = withRecording({ ...song, ...old }, take('new', 1, 2), at(trackId, 2), BPM);
    const [before, clip, after] = audioClips(over.tracks);
    expect([before, clip, after].map((each) => each!.takeId)).toEqual(['old', 'new', 'old']);
    expect(clip!.layers!.map((layer) => layer.takeId)).toEqual(['old', 'new']);
    expect(places(clip!)[0]).toBeCloseTo(1);

    const file: Take = { ...take('file', 1, 2), kind: 'import' };
    const placed = withRecording({ ...song, ...old }, file, at(trackId, 2), BPM);
    expect(audioClips(placed.tracks)[1]).not.toHaveProperty('layers');
  });

  it('says when more takes meet than one part can hold', () => {
    const { song, trackId } = songWithTrack();
    let now: SongDoc = song;
    for (let n = 0; n < MAX_LAYERS; n += 1) {
      now = { ...now, ...withRecording(now, take(`t${n}`, 2, n + 1), at(trackId, 0), BPM) };
    }
    expect(audioClips(now.tracks)[0]!.layers).toHaveLength(MAX_LAYERS);
    const over = withRecording(now, take('more', 2, 99), at(trackId, 0), BPM);
    expect(over.crowded).toBe(true);
    expect(audioClips(over.tracks)[0]!.layers!.map((layer) => layer.takeId)).not.toContain('t0');
    expect(over.takes.map(({ id }) => id)).toContain('t0');
  });

  it('knows newer work, which a recovered take leaves alone, from what it was sung over', () => {
    const { song, trackId } = songWithTrack();
    const made = { ...song, ...withRecording(song, take('old', 4, 5), at(trackId, 0), BPM) };
    expect(isTaken(made, take('lost', 2, 9), at(trackId, 0), BPM)).toBe(false);
    expect(isTaken(made, take('lost', 2, 3), at(trackId, 0), BPM)).toBe(true);
    expect(isTaken(made, take('lost', 2, 3), at(trackId, 8), BPM)).toBe(false);
  });
});

describe('the clip whose takes are open', () => {
  function part() {
    const { song, trackId } = songWithTrack();
    const place = { trackId, startBeat: 0, offsetSec: 0, loopSec: 4 };
    const { tracks, takes, clipId } = withRecording(song, take('a', 12), place, BPM);
    const context = { bpm: BPM, takes };
    const [clip] = audioClips(tracks);
    const cut = chooseLayer(tracks, clipId!, clip!.layers![0]!.id, 2, 4, context);
    return { song, trackId, tracks, cut, clipId: clipId! };
  }

  it('is another piece of the part when its own has gone', () => {
    const { tracks, cut, clipId } = part();
    const pieces = audioClips(cut);
    expect(pieces).toHaveLength(3);
    const middle = pieces.find(({ id }) => id !== clipId)!.id;
    expect(followTakes(tracks, cut, clipId, BPM)).toBe(clipId);
    expect(followTakes(cut, tracks, middle, BPM)).toBe(clipId);
  });

  it('is nothing when there is no choice left', () => {
    const { song, tracks, clipId } = part();
    expect(followTakes(tracks, song.tracks, clipId, BPM)).toBeNull();
    expect(followTakes(tracks, deleteClip(tracks, clipId), clipId, BPM)).toBeNull();
    expect(followTakes(tracks, tracks, null, BPM)).toBeNull();
  });
});

describe('the takes of a part', () => {
  /** Three times round beats four to twelve, then the first quarter of the first round chosen. */
  function part() {
    const { song, trackId } = songWithTrack();
    const place = { trackId, startBeat: 4, offsetSec: 1, loopSec: 4 };
    const { tracks, takes, clipId } = withRecording(song, take('a', 13), place, BPM);
    const context = { bpm: BPM, takes };
    const first = audioClips(tracks)[0]!.layers![0]!;
    const cut = chooseLayer(tracks, clipId!, first.id, 4, 6, context);
    return {
      song: { ...song, takes },
      trackId,
      tracks: cut,
      clipId: clipId!,
      context,
      whole: tracks,
    };
  }

  it('say what is heard where the older recording has only been recorded over in part', () => {
    const { song, trackId } = songWithTrack();
    const plain = withRecording(
      song,
      take('a', 8, 1),
      { trackId, startBeat: 0, offsetSec: 0 },
      BPM,
    );
    const over = withRecording(
      { ...song, tracks: plain.tracks, takes: plain.takes },
      take('b', 2, 2),
      { trackId, startBeat: 4, offsetSec: 0 },
      BPM,
    );
    const context = { bpm: BPM, takes: over.takes };
    const found = takePart(over.tracks, over.clipId!, context)!;
    const heard = Object.fromEntries(found.lanes.map((lane) => [lane.takeId, lane.heard]));
    expect(heard).toEqual({
      a: [
        { from: 0, to: expect.closeTo(4) },
        { from: expect.closeTo(8), to: expect.closeTo(16) },
      ],
      b: [{ from: 4, to: expect.closeTo(8) }],
    });
  });

  it('run all along it, however it is cut up, the newest last', () => {
    const { tracks, context } = part();
    const pieces = audioClips(tracks);
    expect(pieces).toHaveLength(2);
    for (const { id } of pieces) {
      const found = takePart(tracks, id, context)!;
      expect(found).toMatchObject({ from: 4, to: expect.closeTo(12) });
      expect(found.pieces).toEqual([
        { from: 4, to: expect.closeTo(6) },
        { from: expect.closeTo(6), to: expect.closeTo(12) },
      ]);
      expect(found.lanes.map(({ beginsSec }) => beginsSec)).toEqual([
        expect.closeTo(1),
        expect.closeTo(-3),
        expect.closeTo(-7),
      ]);
      expect(found.lanes.map(({ heard }) => heard)).toEqual([
        [{ from: 4, to: expect.closeTo(6) }],
        [],
        [{ from: expect.closeTo(6), to: expect.closeTo(12) }],
      ]);
    }
  });

  it('come in the order they were made, each only as long as it has sound', () => {
    const { song, trackId, tracks } = part();
    const over = { trackId, startBeat: 8, offsetSec: 0 };
    const made = withRecording({ ...song, tracks }, take('late', 1, 5), over, BPM);
    const found = takePart(made.tracks, made.clipId, { bpm: BPM, takes: made.takes })!;
    expect(found.lanes.map(({ takeId }) => takeId)).toEqual(['a', 'a', 'a', 'late']);
    expect(found.lanes[3]!.sound).toEqual({ from: 8, to: expect.closeTo(10) });
    expect(found.lanes[2]!.heard).toHaveLength(2);
  });

  it('are none for a clip without a choice', () => {
    const { song, trackId } = songWithTrack();
    const place = { trackId, startBeat: 0, offsetSec: 0 };
    const { tracks, takes, clipId } = withRecording(song, take('a', 4), place, BPM);
    expect(takePart(tracks, clipId, { bpm: BPM, takes })).toBeNull();
    expect(takePart(tracks, null, { bpm: BPM, takes })).toBeNull();
    expect(takeCounts(tracks, { bpm: BPM, takes }).size).toBe(0);
  });

  it('are counted on the longest piece of the part', () => {
    const { tracks, context } = part();
    const longest = audioClips(tracks)[1]!;
    expect([...takeCounts(tracks, context)]).toEqual([[longest.id, 3]]);
  });

  it('can be taken away while they are not heard', () => {
    const { tracks, clipId, context } = part();
    const { lanes } = takePart(tracks, clipId, context)!;
    expect(withoutTake(tracks, clipId, lanes[0]!.layerIds[0]!, context)).toBeNull();
    const less = withoutTake(tracks, clipId, lanes[1]!.layerIds[0]!, context)!;
    expect(takePart(less, clipId, context)!.lanes).toHaveLength(2);
    expect(audioClips(less).every((clip) => layersOf(clip).length === 2)).toBe(true);
  });
});

describe('a tune', () => {
  const sound = (channels: number[], seconds = 8) => ({
    sampleRate: RATE,
    numberOfChannels: channels.length,
    getChannelData: (channel: number) => new Float32Array(seconds * RATE).fill(channels[channel]!),
  });
  const heard = [
    { midi: 60, startSec: 0.5, lengthSec: 0.5, velocity: 1 },
    { midi: 61, startSec: 1, lengthSec: 0.25, velocity: 0.5 },
  ];

  function sung(startBeat = 6) {
    const { song, trackId } = songWithTrack();
    const place = { trackId, startBeat, offsetSec: 2 };
    const { tracks, takes, clipId } = withRecording(song, take('a', 5), place, BPM);
    const context = { bpm: BPM, takes };
    const tune = tuneOf(tracks, clipId!, () => sound([0.4]), BPM)!;
    return { tracks, context, clipId: clipId!, tune, trackId };
  }

  const laidOut = (made: ReturnType<typeof withTune>) => {
    const track = made!.tracks.at(-1)!;
    if (track.kind !== 'notes') throw new Error('not notes');
    const [clip] = track.clips;
    return clip!.notes.map((note) => [note.midi, clip!.start + note.start - clip!.offset]);
  };

  it('is the part of the take that the clip plays, in mono', () => {
    const { tracks, clipId, tune } = sung();
    expect(tune).toMatchObject({ fromSec: 2, sampleRate: RATE });
    expect(tune.samples).toHaveLength(3 * RATE);
    const stereo = tuneOf(tracks, clipId, () => sound([0.2, 0.6]), BPM)!;
    expect(stereo.samples[100]).toBeCloseTo(0.4);
    expect(tuneOf(tracks, clipId, () => undefined, BPM)).toBeNull();
  });

  it('is written out where it is sung, on a new track', () => {
    const { tracks, context, tune } = sung();
    const made = withTune(tracks, tune, heard, null, context);
    expect(made!.tracks).toHaveLength(3);
    expect(made!.tracks[2]).toMatchObject({
      name: 'Audio 1 notes',
      voice: 'lead',
      clips: [{ id: made!.clipId, start: 4, length: 8 }],
    });
    // Three seconds and a half into the song is beat 7.
    expect(laidOut(made)).toEqual([
      [60, expect.closeTo(7)],
      [61, expect.closeTo(8)],
    ]);
  });

  it('keeps to the scale only when asked', () => {
    const { tracks, context, tune } = sung();
    const made = withTune(tracks, tune, heard, { root: 0, mode: 'major' }, context);
    expect(laidOut(made).map(([midi]) => midi)).toEqual([60, 60]);
  });

  it('is found again when the clip was moved, trimmed, or another tempo set meanwhile', () => {
    const { tracks, context, clipId, tune, trackId } = sung();
    const moved = moveClip(tracks, clipId, 10, trackId, context);
    expect(laidOut(withTune(moved, tune, heard, null, context))[0]![1]).toBeCloseTo(11);
    const trimmed = trimClipStart(tracks, clipId, 6.5, context);
    expect(laidOut(withTune(trimmed, tune, heard, null, context))[0]![1]).toBeCloseTo(7);
    // The recording starts on the same beat and takes as long as it did.
    const slower = withTune(tracks, tune, heard, null, { ...context, bpm: 60 });
    expect(laidOut(slower)[0]![1]).toBeCloseTo(6.5);
  });

  it('is nowhere to be put when the recording has gone, or there is no room', () => {
    const { tracks, context, clipId, tune } = sung();
    expect(withTune(deleteClip(tracks, clipId), tune, heard, null, context)).toBeNull();
    let full = tracks;
    while (addNoteTrack(full) !== full) full = addNoteTrack(full);
    expect(withTune(full, tune, heard, null, context)).toBeNull();
  });

  it('is of the whole part when that was put together from several takes', () => {
    const { song, trackId } = songWithTrack();
    const place = { trackId, startBeat: 4, offsetSec: 0, loopSec: 4 };
    const { tracks, takes, clipId } = withRecording(song, take('a', 8), place, BPM);
    const context = { bpm: BPM, takes };
    const [clip] = audioClips(tracks);
    const other = layersOf(clip!).find(({ id }) => id !== activeLayer(clip!).id)!;
    const cut = chooseLayer(tracks, clipId!, other.id, 6, 8, context);
    /** A take in which every sample says when it is. */
    const clock = {
      sampleRate: RATE,
      numberOfChannels: 1,
      getChannelData: () => Float32Array.from({ length: 8 * RATE }, (_, i) => i / RATE),
    };
    const pieces = audioClips(cut);
    expect(pieces).toHaveLength(3);
    expect(takesOfTune(cut, pieces[1]!.id, BPM)).toEqual(['a']);
    for (const piece of pieces) {
      const tune = tuneOf(cut, piece.id, () => clock, BPM)!;
      expect(tune.samples.length).toBeGreaterThanOrEqual(4 * RATE);
      // The second time round, then the first, then the second again.
      for (const [sec, at] of [
        [0.5, 4.5],
        [1.5, 1.5],
        [3, 7],
      ] as const) {
        expect(tune.samples[sec * RATE]).toBeCloseTo(at, 2);
      }
      const made = withTune(cut, tune, heard, null, context);
      expect(laidOut(made)[0]![1]).toBeCloseTo(5);
    }
  });
});
