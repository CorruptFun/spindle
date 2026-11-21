import type { KeysVoiceId } from '@/engine/keys/types';
import type { Lesson } from '@/piano/types';
import { LessonGlyph, PianoMark, VoiceGlyph } from './LessonGlyph';
import styles from './Shelf.module.css';

export interface VoiceChoice {
  readonly id: KeysVoiceId;
  readonly name: string;
}

interface SoundTilesProps {
  voices: readonly VoiceChoice[];
  active: KeysVoiceId;
  showNames: boolean;
  onPick: (voice: KeysVoiceId) => void;
}

/**
 * Choosing the keyboard's sound. One tile per sound, its picture first so it
 * can be chosen without reading; the chosen one is a light cap, like the drum
 * kits in the Studio.
 */
export function SoundTiles({ voices, active, showNames, onPick }: SoundTilesProps) {
  return (
    <div className={styles.sounds} role="group" aria-label="Sound" data-names={showNames}>
      {voices.map((voice) => (
        <button
          key={voice.id}
          type="button"
          className={styles.sound}
          aria-pressed={voice.id === active}
          aria-label={voice.name}
          onClick={() => {
            if (voice.id !== active) onPick(voice.id);
          }}
        >
          <span className={styles.soundGlyph} aria-hidden="true">
            <VoiceGlyph voice={voice.id} />
          </span>
          {showNames && (
            <span className={styles.soundName} aria-hidden="true">
              {voice.name}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

interface SongTilesProps {
  songs: readonly Lesson[];
  /** The id of the song whose keys are lighting up, if any. */
  active: string | null;
  onPick: (id: string | null) => void;
}

/**
 * The children's songs as picture tiles, always on screen. Tapping one lights
 * its keys; tapping it again puts the lights out and leaves the keyboard to
 * play with.
 */
export function SongTiles({ songs, active, onPick }: SongTilesProps) {
  return (
    <div className={styles.songs} role="group" aria-label="Songs">
      {songs.map((song) => {
        const isActive = song.id === active;
        return (
          <button
            key={song.id}
            type="button"
            className={styles.song}
            data-active={isActive}
            aria-pressed={isActive}
            aria-label={song.name}
            onClick={() => onPick(isActive ? null : song.id)}
          >
            <span className={styles.songGlyph} aria-hidden="true">
              <LessonGlyph glyph={song.glyph} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface LessonStripProps {
  /** The lesson being followed, or null when just playing. */
  lesson: Lesson | null;
  /** The most stars this lesson has earned, 0 to 3. */
  best: number;
  /** Open the list of lessons. */
  onChoose: () => void;
}

/**
 * What is being learned, and the way to change it: one wide key, like the
 * strip at the head of a deck, that opens the list of lessons.
 */
export function LessonStrip({ lesson, best, onChoose }: LessonStripProps) {
  return (
    <button
      type="button"
      className={styles.strip}
      aria-haspopup="dialog"
      aria-label={
        lesson
          ? `Lesson: ${lesson.name}. ${best} of 3 stars. Choose a different lesson`
          : 'Choose a lesson'
      }
      onClick={onChoose}
    >
      <span className={styles.stripGlyph} aria-hidden="true">
        {lesson ? <LessonGlyph glyph={lesson.glyph} /> : <PianoMark name="star" />}
      </span>
      <span className={styles.stripName} aria-hidden="true">
        {lesson ? lesson.name : 'Lessons'}
      </span>
      {lesson && <Stars earned={best} />}
    </button>
  );
}

/** Three stars in a row, as many filled as were earned. */
export function Stars({ earned }: { earned: number }) {
  return (
    <span className={styles.stars} aria-hidden="true">
      {[1, 2, 3].map((star) => (
        <span key={star} className={styles.star} data-earned={star <= earned}>
          <PianoMark name={star <= earned ? 'star' : 'starOff'} />
        </span>
      ))}
    </span>
  );
}
