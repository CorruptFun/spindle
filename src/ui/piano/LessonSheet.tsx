import { STAGE_NAMES, STAGE_ORDER } from '@/piano/lessons';
import type { Lesson } from '@/piano/types';
import { Sheet } from '@/ui/components/Sheet';
import { LessonGlyph } from './LessonGlyph';
import styles from './LessonSheet.module.css';
import { Stars } from './Shelf';

interface LessonSheetProps {
  open: boolean;
  onClose: () => void;
  /** The lessons this screen's keyboard can show, in order. */
  lessons: readonly Lesson[];
  /** Some lessons need a wider keyboard than this screen has, and are left out. */
  someLeftOut: boolean;
  /** The id of the lesson being followed, or null when just playing. */
  active: string | null;
  /** The most stars earned in each lesson, by id. */
  stars: Readonly<Record<string, number>>;
  /** A lesson was chosen; null is "just play". */
  onPick: (id: string | null) => void;
}

/**
 * Every lesson, in the order to learn them, each with its picture and the
 * stars it has earned. The first tile turns the lights off and leaves the
 * keyboard to play with.
 */
export function LessonSheet({
  open,
  onClose,
  lessons,
  someLeftOut,
  active,
  stars,
  onPick,
}: LessonSheetProps) {
  return (
    <Sheet open={open} onClose={onClose} heading="Lessons">
      <div className={styles.lessons}>
        <ul className={styles.tiles}>
          <li>
            <button
              type="button"
              className={`${styles.tile} ${styles.free}`}
              aria-pressed={active === null}
              onClick={() => onPick(null)}
            >
              <span className={styles.glyph} aria-hidden="true">
                <LessonGlyph glyph="keys" />
              </span>
              <span className={styles.title}>Just play</span>
            </button>
          </li>
        </ul>

        {STAGE_ORDER.map((stage) => {
          const inStage = lessons.filter((lesson) => lesson.stage === stage);
          if (inStage.length === 0) return null;
          return (
            <section key={stage}>
              <h3 className={styles.label}>{STAGE_NAMES[stage]}</h3>
              <ul className={styles.tiles}>
                {inStage.map((lesson) => {
                  const earned = stars[lesson.id] ?? 0;
                  return (
                    <li key={lesson.id}>
                      <button
                        type="button"
                        className={styles.tile}
                        aria-pressed={lesson.id === active}
                        aria-label={`${lesson.name}, ${earned} of 3 stars`}
                        onClick={() => onPick(lesson.id)}
                      >
                        <span className={styles.glyph} aria-hidden="true">
                          <LessonGlyph glyph={lesson.glyph} />
                        </span>
                        <span className={styles.title} aria-hidden="true">
                          {lesson.name}
                        </span>
                        <Stars earned={earned} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}

        {someLeftOut && (
          <p className={styles.note}>
            A wider screen has room for more keys, and a few more lessons. Try turning the device
            sideways.
          </p>
        )}
      </div>
    </Sheet>
  );
}
