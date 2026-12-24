import { describe, expect, it } from 'vitest';
import {
  addAudioTrack,
  deleteClip,
  duplicateClip,
  EMPTY_HISTORY,
  historyUses,
  MIN_AUDIO_CLIP_SEC,
  moveClip,
  newSong,
  placeClip,
  remember,
  splitClip,
  trimClipEnd,
  trimClipStart,
  undo,
  usedTakes,
  type AudioClip,
  type ClipLayer,
  type EditContext,
  type Take,
  type Tracks,
} from '.';
import {
  activeLayer,
  chooseLayer,
  compGroup,
  keepChosen,
  layersOf,
  loopClip,
  MAX_LAYERS,
  recordOver,
  removeLayer,
} from './comp';

const RATE = 1000;
const take = (id: string, seconds: number, createdAt = 0): Take => ({
  id,
  name: id,
  kind: 'recording',
  sampleRate: RATE,
  frames: seconds * RATE,
  channels: 1,
  createdAt,
});
const TAKES = [take('A', 10, 1), take('B', 10, 2), take('C', 3, 3)];
/** A beat is half a second. */
const at120: EditContext = { bpm: 120, takes: TAKES };

const layer = (id: string, takeId: string, shiftSec: number): ClipLayer => ({
  id,
  takeId,
  shiftSec,
});

function clip(id: string, start: number, lengthSec: number, more: Partial<AudioClip> = {}) {
  return {
    id,
    start,
    takeId: 'A',
    offsetSec: 0,
    lengthSec,
    fadeInSec: 0,
    fadeOutSec: 0,
    ...more,
  };
}

/** Beats 4 to 12 (four seconds) of take A from 1 s, with B from 3 s and C from 1 s before it begins. */
const tried = (more: Partial<AudioClip> = {}) =>
  clip('comp', 4, 4, {
    offsetSec: 1,
    layers: [layer('a', 'A', 0), layer('b', 'B', 2), layer('c', 'C', -2)],
    ...more,
  });

function withClips(...clips: AudioClip[]): Tracks {
  const tracks = addAudioTrack(newSong('t').tracks, 'voice');
  return tracks.map((track) => (track.kind === 'audio' ? { ...track, clips } : track));
}

const clips = (tracks: Tracks) => tracks[1]!.clips as readonly AudioClip[];
const group = (tracks: Tracks, id: string, bpm = 120) => compGroup(tracks[1]!, id, bpm);
/** Start, seconds, take and place in it of every clip. */
const shape = (tracks: Tracks) =>
  clips(tracks).map((c) => [round(c.start), round(c.lengthSec), c.takeId, round(c.offsetSec)]);
const round = (value: number) => Math.round(value * 1e6) / 1e6;

/** What plays at a beat: the take and the place in it. The later clip wins where two overlap. */
function heardAt(tracks: Tracks, beat: number, bpm = 120): [string, number] | null {
  const sec = 60 / bpm;
  const under = clips(tracks).filter((c) => c.start <= beat && beat < c.start + c.lengthSec / sec);
  const c = under[under.length - 1];
  return c ? [c.takeId, round(c.offsetSec + (beat - c.start) * sec)] : null;
}

/** Whatever was done, this holds. */
function expectSound(tracks: Tracks, takes: readonly Take[] = TAKES): void {
  let end = -Infinity;
  for (const c of clips(tracks)) {
    expect(c.start).toBeGreaterThanOrEqual(end - 1e-6);
    end = c.start + c.lengthSec * 2;
    expect(c.lengthSec).toBeGreaterThanOrEqual(MIN_AUDIO_CLIP_SEC - 1e-9);
    expect(c.offsetSec).toBeGreaterThanOrEqual(0);
    const whole = takes.find((t) => t.id === c.takeId)!.frames / RATE;
    expect(c.offsetSec + c.lengthSec).toBeLessThanOrEqual(whole + 1e-9);
    expect(c.fadeInSec + c.fadeOutSec).toBeLessThanOrEqual(c.lengthSec + 1e-9);
    if (!c.layers) continue;
    expect(c.layers.length).toBeGreaterThan(1);
    expect(new Set(c.layers.map((l) => l.id)).size).toBe(c.layers.length);
    expect(c.layers.filter((l) => l.takeId === c.takeId && l.shiftSec === 0)).toHaveLength(1);
  }
  expect(new Set(clips(tracks).map((c) => c.id)).size).toBe(clips(tracks).length);
}

/** Where a layer's recording would begin, in seconds of the song: the same however it is cut up. */
const originOf = (c: AudioClip, l: ClipLayer) => round(c.start / 2 - c.offsetSec - l.shiftSec);

describe('layers of a clip', () => {
  it('are the clip itself when it has no others', () => {
    const plain = clip('x', 0, 2, { offsetSec: 3 });
    expect(layersOf(plain)).toMatchObject([{ takeId: 'A', shiftSec: 0 }]);
    expect(activeLayer(plain)).toEqual(layersOf(plain)[0]);
    expect(activeLayer(tried()).id).toBe('a');
  });

  it('tell rounds of one recording apart', () => {
    const round = clip('x', 0, 2, {
      offsetSec: 4,
      layers: [layer('1', 'A', -4), layer('2', 'A', -2), layer('3', 'A', 0)],
    });
    expect(activeLayer(round).id).toBe('3');
  });
});

describe('choosing a layer', () => {
  it('for the whole clip swaps it and re-bases every shift', () => {
    const tracks = withClips(tried({ fadeInSec: 0.5, fadeOutSec: 0.25 }));
    const next = chooseLayer(tracks, 'comp', 'b', 4, 12, at120);
    expect(clips(next)).toEqual([
      {
        ...tried(),
        takeId: 'B',
        offsetSec: 3,
        fadeInSec: 0.5,
        fadeOutSec: 0.25,
        layers: [layer('a', 'A', -2), layer('b', 'B', 0), layer('c', 'C', -4)],
      },
    ]);
    expect(clips(chooseLayer(next, 'comp', 'a', -Infinity, Infinity, at120))).toEqual(
      clips(tracks),
    );
  });

  it('for a part of it splits it there, with the outer fades kept', () => {
    const tracks = withClips(tried({ fadeInSec: 0.5, fadeOutSec: 0.25 }));
    const next = chooseLayer(tracks, 'comp', 'b', 6, 8, at120);
    expect(shape(next)).toEqual([
      [4, 1, 'A', 1],
      [6, 1, 'B', 4],
      [8, 2, 'A', 3],
    ]);
    expect(clips(next).map((c) => [c.fadeInSec, c.fadeOutSec])).toEqual([
      [0.5, 0],
      [0, 0],
      [0, 0.25],
    ]);
    expect(clips(next)[0]!.id).toBe('comp');
    expectSound(next);
    for (const c of clips(next)) {
      expect(layersOf(c).map((l) => [l.id, originOf(c, l)])).toEqual([
        ['a', 1],
        ['b', -1],
        ['c', 3],
      ]);
    }
  });

  it('joins the pieces again when they play the same layer', () => {
    const before = withClips(tried({ fadeInSec: 0.5, fadeOutSec: 0.25 }));
    const cut = chooseLayer(before, 'comp', 'b', 6, 8, at120);
    for (const id of clips(cut).map((c) => c.id)) {
      const back = chooseLayer(cut, id, 'a', 6, 8, at120);
      expect(clips(back)).toEqual([{ ...clips(before)[0]!, id: clips(back)[0]!.id }]);
      expect(clips(back)[0]!.id).toBe(id);
    }
  });

  it('moves a cut when the range runs over it', () => {
    const cut = chooseLayer(withClips(tried()), 'comp', 'b', 8, 12, at120);
    expect(shape(chooseLayer(cut, 'comp', 'b', 7, 9, at120))).toEqual([
      [4, 1.5, 'A', 1],
      [7, 2.5, 'B', 4.5],
    ]);
    expect(shape(chooseLayer(cut, 'comp', 'a', 7, 9, at120))).toEqual([
      [4, 2.5, 'A', 1],
      [9, 1.5, 'B', 5.5],
    ]);
  });

  it('only covers where that recording has audio', () => {
    // C begins a second into the clip and is three seconds long: beats 6 to 12.
    const tracks = withClips(tried());
    expect(shape(chooseLayer(tracks, 'comp', 'c', 4, 12, at120))).toEqual([
      [4, 1, 'A', 1],
      [6, 3, 'C', 0],
    ]);
    const short = { bpm: 120, takes: [TAKES[0]!, TAKES[1]!, take('C', 1)] };
    expect(shape(chooseLayer(tracks, 'comp', 'c', 4, 12, short))).toEqual([
      [4, 1, 'A', 1],
      [6, 1, 'C', 0],
      [8, 2, 'A', 3],
    ]);
    expect(chooseLayer(tracks, 'comp', 'c', 4, 6, at120)).toBe(tracks);
  });

  it('never leaves slivers', () => {
    const tracks = withClips(tried());
    // A hundredth of a beat left over at either end goes with the rest.
    expect(shape(chooseLayer(tracks, 'comp', 'b', 4.01, 11.99, at120))).toEqual([[4, 4, 'B', 3]]);
    expect(chooseLayer(tracks, 'comp', 'b', 6, 6.01, at120)).toBe(tracks);
    // C has nothing for the first 20 ms, so what was there stays for as long as a clip must last.
    const late = withClips(
      tried({ layers: [layer('a', 'A', 0), layer('c', 'C', -1.02)], lengthSec: 2 }),
    );
    const next = chooseLayer(late, 'comp', 'c', 4, 8, at120);
    expect(shape(next)).toEqual([
      [4, 0.05, 'A', 1],
      [4.1, 1.95, 'C', 0.03],
    ]);
    expectSound(next);
  });

  it('may move a cut by less than a clip can last', () => {
    const cut = chooseLayer(withClips(tried()), 'comp', 'b', 8, 12, at120);
    expect(shape(chooseLayer(cut, 'comp', 'b', 7.98, 8, at120))).toEqual([
      [4, 1.99, 'A', 1],
      [7.98, 2.01, 'B', 4.99],
    ]);
  });

  it('changes nothing when there is nothing to change', () => {
    const tracks = withClips(tried());
    expect(chooseLayer(tracks, 'comp', 'a', 4, 12, at120)).toBe(tracks);
    expect(chooseLayer(tracks, 'comp', 'zzz', 4, 12, at120)).toBe(tracks);
    expect(chooseLayer(tracks, 'nobody', 'b', 4, 12, at120)).toBe(tracks);
    expect(chooseLayer(tracks, 'comp', 'b', 20, 30, at120)).toBe(tracks);
    expect(chooseLayer(tracks, 'comp', 'b', NaN, 8, at120)).toBe(tracks);
    expect(chooseLayer(tracks, 'comp', 'b', 4, 12, { bpm: 120, takes: [] })).toBe(tracks);
  });

  it('does not join what someone split or faded apart on purpose', () => {
    let tracks = splitClip(withClips(tried()), 'comp', 6, at120);
    tracks = splitClip(tracks, clips(tracks)[1]!.id, 8, at120);
    const last = chooseLayer(tracks, 'comp', 'b', 10, 12, at120);
    expect(shape(last).map(([start]) => start)).toEqual([4, 6, 8, 10]);
    const faded = clips(tracks).map((c, i) => (i === 1 ? { ...c, fadeInSec: 0.2 } : c));
    expect(shape(chooseLayer(withClips(...faded), 'comp', 'b', 4, 12, at120))).toEqual([
      [4, 1, 'B', 3],
      [6, 3, 'B', 4],
    ]);
    const out = clips(tracks).map((c, i) => (i === 1 ? { ...c, fadeOutSec: 0.2 } : c));
    expect(shape(chooseLayer(withClips(...out), 'comp', 'b', 4, 12, at120))).toEqual([
      [4, 2, 'B', 3],
      [8, 2, 'B', 5],
    ]);
  });

  it('works after the tempo has changed', () => {
    const at100: EditContext = { bpm: 100, takes: TAKES };
    const tracks = withClips(tried());
    const cut = chooseLayer(tracks, 'comp', 'b', 6, 8, at100);
    expect(shape(cut)).toEqual([
      [4, 1.2, 'A', 1],
      [6, 1.2, 'B', 4.2],
      [8, 1.6, 'A', 3.4],
    ]);
    const back = chooseLayer(cut, 'comp', 'a', 0, 99, at100);
    expect(shape(back)).toEqual(shape(tracks));
    // Cut at 120, then faster: each piece runs into the one behind it, and is still one of them.
    const fast: EditContext = { bpm: 150, takes: TAKES };
    const made = chooseLayer(tracks, 'comp', 'b', 8, 12, at120);
    expect(group(made, 'comp', 150)).toHaveLength(2);
    const all = chooseLayer(made, 'comp', 'b', 4, 13, fast);
    expect(shape(all)).toEqual([
      [4, 2, 'B', 3],
      [8, 2, 'B', 5],
    ]);
    expect(shape(chooseLayer(made, 'comp', 'b', 6, 13, fast))).toEqual([
      [4, 0.8, 'A', 1],
      [6, 1.2, 'B', 3.8],
      [8, 2, 'B', 5],
    ]);
  });

  it('holds up under any row of choices', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let song = 0; song < 40; song += 1) {
      let tracks = withClips(tried({ fadeInSec: 0.1, fadeOutSec: 0.1 }));
      for (let step = 0; step < 12; step += 1) {
        const id = ['a', 'b', 'c'][Math.floor(random() * 3)]!;
        const [from, to] = [3 + random() * 10, 3 + random() * 10].sort((x, y) => x - y);
        const some = clips(tracks)[Math.floor(random() * clips(tracks).length)]!.id;
        const before = tracks;
        tracks = chooseLayer(tracks, some, id, from!, to!, at120);
        expectSound(tracks);
        // Asking again changes nothing more.
        expect(chooseLayer(tracks, some, id, from!, to!, at120)).toBe(tracks);
        expect(group(tracks, some)).toHaveLength(clips(tracks).length);
        expect(clips(tracks).some((c) => c.id === some)).toBe(true);
        const origin = { a: 1, b: -1, c: 3 }[id]!;
        const [takeId, length] = { a: ['A', 10], b: ['B', 10], c: ['C', 3] }[id] as [
          string,
          number,
        ];
        for (let beat = 4.0625; beat < 12; beat += 0.125) {
          const at = beat / 2 - origin;
          const edges = [from!, to!, 6, 4, 12].concat(clips(before).map((c) => c.start));
          // Within reach of an edge a sliver may have gone either way.
          if (edges.some((edge) => Math.abs(edge - beat) < 0.11)) continue;
          const covered = beat > from! && beat < to! && to! - from! > 0.2 && at >= 0 && at < length;
          expect(heardAt(tracks, beat)).toEqual(
            covered ? [takeId, round(at)] : heardAt(before, beat),
          );
        }
      }
    }
  });
});

describe('the group a clip belongs to', () => {
  it('is the clips it touches that share its layers', () => {
    const cut = chooseLayer(withClips(tried()), 'comp', 'b', 6, 8, at120);
    const ids = clips(cut).map((c) => c.id);
    for (const id of ids) expect(group(cut, id).map((c) => c.id)).toEqual(ids);
    const apart = moveClip(cut, ids[2]!, 9, 'voice', at120);
    expect(group(apart, 'comp').map((c) => c.id)).toEqual(ids.slice(0, 2));
    expect(group(apart, ids[2]!)).toHaveLength(1);
  });

  it('is only the clip when its neighbours are other recordings, or halves of a plain split', () => {
    const tracks = withClips(clip('x', 0, 2, { takeId: 'B' }), tried());
    expect(group(tracks, 'comp')).toHaveLength(1);
    const halves = splitClip(withClips(clip('x', 0, 2)), 'x', 2, at120);
    expect(group(halves, 'x')).toHaveLength(1);
    expect(group(tracks, 'nobody')).toEqual([]);
    expect(compGroup(tracks[0]!, 'comp', 120)).toEqual([]);
  });

  it('does not take in a duplicate, which is a part of its own', () => {
    const tracks = duplicateClip(withClips(tried()), 'comp', at120, 'again');
    expect(clips(tracks)).toHaveLength(2);
    expect(group(tracks, 'comp')).toHaveLength(1);
    const next = chooseLayer(tracks, 'comp', 'b', 0, 99, at120);
    expect(clips(next).map((c) => c.takeId)).toEqual(['B', 'A']);
    const own = layersOf(clips(tracks)[1]!);
    expect(own.map(({ takeId, shiftSec }) => [takeId, shiftSec])).toEqual([
      ['A', 0],
      ['B', 2],
      ['C', -2],
    ]);
  });
});

describe('putting layers away', () => {
  it('removes one from every piece, but not one that is heard', () => {
    const cut = chooseLayer(withClips(tried()), 'comp', 'b', 6, 8, at120);
    const next = removeLayer(cut, 'comp', 'c');
    expect(clips(next).map((c) => layersOf(c).map((l) => l.id))).toEqual([
      ['a', 'b'],
      ['a', 'b'],
      ['a', 'b'],
    ]);
    expect(removeLayer(cut, 'comp', 'b')).toBe(cut);
    expect(removeLayer(cut, 'comp', 'a')).toBe(cut);
    expect(removeLayer(cut, 'comp', 'zzz')).toBe(cut);
    expect(removeLayer(cut, 'nobody', 'c')).toBe(cut);
  });

  it('leaves a plain clip when no choice is left', () => {
    let tracks = removeLayer(withClips(tried()), 'comp', 'b');
    tracks = removeLayer(tracks, 'comp', 'c');
    expect(clips(tracks)[0]).not.toHaveProperty('layers');
    expect([...usedTakes(tracks)]).toEqual(['A']);
  });

  it('keeps only what is heard', () => {
    const cut = chooseLayer(withClips(tried()), 'comp', 'b', 6, 8, at120);
    const kept = keepChosen(cut, clips(cut)[1]!.id);
    expect(shape(kept)).toEqual(shape(cut));
    for (const c of clips(kept)) expect(c).not.toHaveProperty('layers');
    expect(group(kept, 'comp')).toHaveLength(1);
    expect([...usedTakes(kept)].sort()).toEqual(['A', 'B']);
    expect(keepChosen(kept, 'comp')).toBe(kept);
    expect(keepChosen(kept, 'comp', 120)).toBe(kept);
    expect(keepChosen(cut, 'nobody')).toBe(cut);
  });
});

describe('two parts of one recording, each with its own second try', () => {
  /** Take A for eight seconds, with C over beats 2 to 4 and again over beats 8 to 10. */
  const twice = (): Tracks => {
    const over = (id: string, start: number) => clip(id, start, 1, { takeId: 'C' });
    let tracks = withClips(clip('old', 0, 8));
    tracks = recordOver(tracks, 'voice', over('one', 2), at120);
    return recordOver(tracks, 'voice', over('two', 8), at120);
  };
  const choices = (tracks: Tracks) => clips(tracks).map((c) => layersOf(c).length);

  it('are one part as long as what is between them is there', () => {
    const tracks = twice();
    expect(choices(tracks)).toEqual([1, 2, 1, 2, 1]);
    for (const { id } of clips(tracks)) expect(group(tracks, id)).toHaveLength(5);
    const first = clips(tracks)[0]!;
    // From any piece of it, a plain one as well.
    expect(choices(keepChosen(tracks, first.id, 120))).toEqual([1, 1, 1, 1, 1]);
    expect(choices(keepChosen(tracks, first.id))).toEqual([1, 1, 1, 1, 1]);
    expect(removeLayer(tracks, 'one', layersOf(first)[0]!.id)).toBe(tracks);
    const all = chooseLayer(tracks, 'two', layersOf(first)[0]!.id, 0, 99, at120);
    expect(shape(all)).toEqual([[0, 8, 'A', 0]]);
    expect(layersOf(clips(all)[0]!)).toHaveLength(3);
  });

  it('are two parts once it is gone, and with the tempo that is known', () => {
    const whole = twice();
    const tracks = deleteClip(whole, clips(whole)[2]!.id);
    expect(group(tracks, 'one').map((c) => c.id)).toEqual(['old', 'one']);
    expect(choices(keepChosen(tracks, 'one', 120))).toEqual([1, 1, 2, 1]);
  });
});

describe('recording over clips', () => {
  const fresh = (start: number, lengthSec: number, more: Partial<AudioClip> = {}) =>
    clip('new', start, lengthSec, { takeId: 'C', ...more });
  const heard = (c: AudioClip) => layersOf(c).map((l) => [l.takeId, originOf(c, l)]);

  it('on empty space makes a clip with no layers', () => {
    const tracks = withClips(clip('x', 0, 2));
    expect(recordOver(tracks, 'voice', fresh(4, 2), at120)).toEqual(
      placeClip(tracks, 'voice', fresh(4, 2), at120),
    );
  });

  it('keeps what was there as a layer, lined up in time', () => {
    const tracks = withClips(clip('old', 0, 6, { offsetSec: 2 }));
    const next = recordOver(tracks, 'voice', fresh(4, 2, { offsetSec: 0.5 }), at120);
    expectSound(next);
    expect(shape(next)).toEqual([
      [0, 2, 'A', 2],
      [4, 2, 'C', 0.5],
      [8, 2, 'A', 6],
    ]);
    expect(clips(next)[0]).toEqual({ ...clip('old', 0, 2, { offsetSec: 2 }) });
    expect(heard(clips(next)[1]!)).toEqual([
      ['A', -2],
      ['C', 1.5],
    ]);
    // The old one again, all the way through, is one clip as it was, with the new one under it.
    const back = chooseLayer(next, 'new', layersOf(clips(next)[1]!)[0]!.id, 4, 8, at120);
    expect(shape(back)).toEqual([[0, 6, 'A', 2]]);
    expect(heard(clips(back)[0]!)).toEqual([
      ['A', -2],
      ['C', 1.5],
    ]);
  });

  it('takes over the layers of what it covers, each once and the newest last', () => {
    const cut = chooseLayer(withClips(tried()), 'comp', 'b', 6, 8, at120);
    const next = recordOver(cut, 'voice', clip('new', 2, 6, { takeId: 'D' }), {
      bpm: 120,
      takes: [...TAKES, take('D', 6, 4)],
    });
    expect(clips(next)).toHaveLength(1);
    expect(heard(clips(next)[0]!)).toEqual([
      ['A', 1],
      ['B', -1],
      ['C', 3],
      ['D', 1],
    ]);
  });

  it('leaves out recordings with nothing to hear there', () => {
    // C is silent until beat 6.
    const next = recordOver(withClips(tried()), 'voice', clip('new', 4, 1, { takeId: 'B' }), at120);
    expect(heard(clips(next)[0]!).map(([id]) => id)).toEqual(['A', 'B', 'B']);
    expect(clips(next)).toHaveLength(2);
  });

  it('drops the oldest beyond the most there can be, never the one that is heard', () => {
    let tracks = withClips();
    const takes: Take[] = [];
    for (let i = 0; i < MAX_LAYERS + 3; i += 1) {
      takes.push(take(`t${i}`, 4, i));
      const over = clip(`c${i}`, 0, 4, { takeId: `t${i}` });
      tracks = recordOver(tracks, 'voice', over, { bpm: 120, takes: [...takes] });
    }
    const names = layersOf(clips(tracks)[0]!).map((l) => l.takeId);
    expect(names).toHaveLength(MAX_LAYERS);
    expect(names[0]).toBe('t3');
    expect(names[MAX_LAYERS - 1]).toBe(`t${MAX_LAYERS + 2}`);
    expect(clips(tracks)[0]!.takeId).toBe(`t${MAX_LAYERS + 2}`);
  });

  it('does nothing on a track of another kind', () => {
    const tracks = withClips();
    expect(recordOver(tracks, tracks[0]!.id, fresh(0, 2), at120)).toBe(tracks);
    expect(recordOver(tracks, 'nobody', fresh(0, 2), at120)).toBe(tracks);
  });
});

describe('a recording that went round', () => {
  /** Two bars at 120: four seconds a time, after half a second of count-in. */
  const rounds = (seconds: number, more: Partial<Parameters<typeof loopClip>[0]> = {}) =>
    loopClip({
      take: take('loop', seconds),
      offsetSec: 0.5,
      startBeat: 8,
      loopBeats: 8,
      bpm: 120,
      id: 'clip',
      ...more,
    });
  const places = (c: AudioClip | null) => c && layersOf(c).map((l) => c.offsetSec + l.shiftSec);

  it('is one clip with a layer for every time round, the last whole one heard', () => {
    const c = rounds(0.5 + 4 * 2 + 1.5)!;
    expect(c).toMatchObject({ id: 'clip', start: 8, lengthSec: 4, offsetSec: 4.5, takeId: 'loop' });
    expect(places(c)).toEqual([0.5, 4.5, 8.5]);
    expect(activeLayer(c).shiftSec).toBe(0);
    expectSound(withClips(c), [take('loop', 10)]);
  });

  it('drops a last bit too short to be of use', () => {
    expect(places(rounds(0.5 + 8 + 0.4))).toEqual([0.5, 4.5]);
    expect(places(rounds(0.5 + 8))).toEqual([0.5, 4.5]);
  });

  it('is as long as its audio when it did not get round once', () => {
    const c = rounds(0.5 + 2.5)!;
    expect(c).toMatchObject({ lengthSec: 2.5, offsetSec: 0.5 });
    expect(c).not.toHaveProperty('layers');
    expect(rounds(0.5 + 0.3)!.lengthSec).toBeCloseTo(0.3);
    expect(rounds(0.5)).toBeNull();
    expect(rounds(0.5 + 4)).not.toHaveProperty('layers');
  });

  it('keeps the latest when it went round more often than there is room for', () => {
    const c = rounds(0.5 + 4 * 20 + 1)!;
    expect(places(c)).toHaveLength(MAX_LAYERS);
    expect(c.offsetSec).toBe(0.5 + 4 * 19);
    expect(places(c)!.slice(-2)).toEqual([76.5, 80.5]);
  });

  it('can be made the best of, and recorded over again', () => {
    const song: EditContext = { bpm: 120, takes: [take('loop', 13), take('more', 9, 5)] };
    const first = rounds(12.5)!;
    let tracks = recordOver(withClips(), 'voice', first, song);
    tracks = chooseLayer(tracks, 'clip', layersOf(first)[0]!.id, 10, 12, song);
    expect(shape(tracks)).toEqual([
      [8, 1, 'loop', 8.5],
      [10, 1, 'loop', 1.5],
      [12, 2, 'loop', 10.5],
    ]);
    const again = loopClip({
      take: song.takes[1]!,
      offsetSec: 1,
      startBeat: 8,
      loopBeats: 8,
      bpm: 120,
      id: 'second',
    })!;
    const over = clips(recordOver(tracks, 'voice', again, song));
    expect(over).toHaveLength(1);
    expect(places(over[0]!)).toEqual([0.5, 4.5, 8.5, 1, 5]);
    expect(activeLayer(over[0]!).takeId).toBe('more');
  });
});

describe('other edits', () => {
  const origins = (tracks: Tracks) =>
    clips(tracks).map((c) => layersOf(c).map((l) => originOf(c, l)));

  it('leave the layers lined up: split, trim', () => {
    const halves = splitClip(withClips(tried()), 'comp', 7, at120);
    expect(origins(halves)).toEqual([
      [1, -1, 3],
      [1, -1, 3],
    ]);
    const trimmed = trimClipEnd(
      trimClipStart(withClips(tried()), 'comp', 5, at120),
      'comp',
      10,
      at120,
    );
    expect(origins(trimmed)).toEqual([[1, -1, 3]]);
    expect(shape(trimmed)).toEqual([[5, 2.5, 'A', 1.5]]);
  });

  it('carry them along: move, and to another track', () => {
    const tracks = addAudioTrack(withClips(tried()), 'other');
    const moved = moveClip(tracks, 'comp', 6, 'other', at120);
    expect((moved[2]!.clips as readonly AudioClip[])[0]!.layers).toBe(
      tried().layers && clips(tracks)[0]!.layers,
    );
    expect((moved[2]!.clips as readonly AudioClip[])[0]).toMatchObject({ start: 6, offsetSec: 1 });
  });

  it('are undone whole, and undo knows every recording it could bring back', () => {
    const before = withClips(tried());
    const after = chooseLayer(before, 'comp', 'b', 6, 8, at120);
    const { scale, space, master } = newSong('s');
    const history = remember(EMPTY_HISTORY, { tracks: before, scale, space, master });
    expect(historyUses(history, 'C')).toBe(true);
    expect(undo(history, { tracks: after, scale, space, master })!.step.tracks).toBe(before);
  });

  it('count every recording a clip could play', () => {
    expect([...usedTakes(withClips(tried()))].sort()).toEqual(['A', 'B', 'C']);
  });
});
