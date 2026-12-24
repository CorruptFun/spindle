import { describe, expect, it } from 'vitest';
import { MAX_BPM } from '@/engine/sequencer/types';
import { buildScore, newSong, parseSong, songEnd, type SongDoc } from '.';
import { maxBeat } from './time';

/** A song file as somebody could have written it by hand. */
function forged(clips: readonly { start: number; length: number }[]): SongDoc {
  const song = newSong('Song');
  const drums = {
    ...song.tracks[0]!,
    clips: clips.map((clip, index) => ({ id: `c${index}`, offset: 0, slot: 0, ...clip })),
  };
  return parseSong(
    JSON.parse(JSON.stringify({ ...song, tracks: [drums, ...song.tracks.slice(1)] })),
  )!;
}

const hits = (song: SongDoc) => buildScore(song.tracks, song.beat).hits.length;

describe('a song file with more in it than a song can hold', () => {
  const longest = maxBeat(MAX_BPM);

  it('ends where the longest song does', () => {
    const song = forged([{ start: 0, length: 1e6 }]);
    expect(song.tracks[0]!.clips).toMatchObject([{ start: 0, length: longest }]);
    expect(songEnd(forged([{ start: 1e6, length: 4 }]).tracks, 120)).toBeLessThanOrEqual(longest);
  });

  it('plays one loop at a time, however many are laid on top of each other', () => {
    const one = hits(forged([{ start: 0, length: longest }]));
    const many = forged(Array.from({ length: 2000 }, (_, i) => ({ start: i / 100, length: 1100 })));
    expect(hits(many)).toBeLessThanOrEqual(one);
    const ends = many.tracks[0]!.clips.map(
      (clip) => clip.start + (clip as { length: number }).length,
    );
    many.tracks[0]!.clips.slice(1).forEach((clip, i) =>
      expect(ends[i]).toBeLessThanOrEqual(clip.start + 1e-9),
    );
  });

  it('leaves an ordinary song as it is, clips side by side and all', () => {
    const clips = [
      { start: 0, length: 8 },
      { start: 8, length: 1 / 3 },
      { start: 8 + 1 / 3, length: 16 },
      { start: 2600, length: 8 },
    ];
    expect(forged(clips).tracks[0]!.clips).toMatchObject(clips);
  });
});
