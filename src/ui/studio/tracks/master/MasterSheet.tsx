import type { CSSProperties } from 'react';
import type { ModeDefinition } from '@/config/modes';
import { NO_MASTER } from '@/engine/master/types';
import { useTracks } from '@/state/tracks';
import { MASTER_STYLES, LOUDNESS_TARGETS, styleOf, withStyle } from '@/studio/tracks/master';
import { Sheet } from '@/ui/components/Sheet';
import { Busy } from '../Busy';
import { WordButton } from '../controls';
import { Choices, Section } from '../sheet-parts';
import { SheetNotice } from '../SheetNotice';
import { SideActions } from '../SideActions';
import sheet from '../sheets.module.css';
import { chooseLoudness, useChoices, useRemembered } from './choice';
import { MasterKnobs } from './MasterKnobs';
import { Meters } from './Meters';
import styles from './Master.module.css';
import {
  chosenTarget,
  heldMatch,
  matchAgain,
  MIXED,
  peakWords,
  readingWords,
  sinceWords,
} from './words';

interface MasterSheetProps {
  mode: ModeDefinition;
  open: boolean;
  onClose: () => void;
}

/** What is done to the whole song at the very end: how it sounds and how loud it is. */
export function MasterSheet({ mode, open, onClose }: MasterSheetProps) {
  return (
    <Sheet open={open} onClose={onClose} heading="Master" side actions={<SideActions />}>
      <div className={sheet.stack} style={{ '--track': 'var(--ink)' } as CSSProperties}>
        <SheetNotice />
        <Switch />
        <Styles />
        <LoudnessPart />
        <Meters />
        {mode.id === 'pro' && <MasterKnobs />}
      </div>
    </Sheet>
  );
}

function Switch() {
  const on = useTracks((state) => state.song.master.on);
  const setMaster = useTracks((state) => state.setMaster);
  return (
    <div>
      <button
        type="button"
        className={sheet.switch}
        role="switch"
        aria-checked={on}
        onClick={() => setMaster({ on: !on })}
      >
        Master the song
        <span className={sheet.slot} aria-hidden="true">
          <span className={sheet.cap} />
        </span>
      </button>
      <p className={sheet.note}>
        {on
          ? 'Heard in the song, its file and on a deck. Separate tracks are left as they are.'
          : 'Off: the song is as you mixed it. A style or a loudness switches it on.'}
      </p>
    </div>
  );
}

/** With nothing of a style's in it, a master that is on is as good as none. */
const PLAIN = { ...NO_MASTER, on: true };

function Styles() {
  const master = useTracks((state) => state.song.master);
  const choose = useTracks((state) => state.chooseMasterStyle);
  const style = master.on ? styleOf(master) : null;
  const plain = (['eq', 'bands', 'compressor'] as const).every((key) => !master[key].on);
  const own =
    master.on && style === null && !(plain && master.drive === 0 && master.width === PLAIN.width);
  // A style that would change nothing is not offered as though it might.
  const chosen = style ?? MASTER_STYLES.find(({ id }) => withStyle(master, id) === master)?.id;
  return (
    <Section heading="Style" state={own && <span className={sheet.note}>Your own</span>}>
      <Choices
        label="Style"
        options={MASTER_STYLES}
        value={master.on ? (chosen ?? null) : null}
        onChoose={choose}
      />
    </Section>
  );
}

const TARGETS = [{ id: MIXED, name: 'As mixed' }, ...LOUDNESS_TARGETS];

function LoudnessPart() {
  const master = useTracks((state) => state.song.master);
  const songId = useTracks((state) => state.song.id);
  const loudness = useTracks((state) => state.loudness);
  const exporting = useTracks((state) => state.exporting);
  const recording = useTracks((state) => state.recording !== 'off');
  const empty = useTracks((state) => state.song.tracks.every((track) => track.clips.length === 0));
  const measure = useTracks((state) => state.measureLoudness);
  const choices = useChoices();
  const before = useRemembered((state) => state.measured[songId] === true);
  const why = recording
    ? 'Stop recording to set or measure the loudness.'
    : empty
      ? 'There is nothing in the song to measure yet.'
      : exporting && exporting !== 'loudness'
        ? 'Wait until the file is made.'
        : null;
  const again = matchAgain(master, loudness, choices);

  return (
    <Section heading="Loudness">
      <Choices
        label="Loudness"
        options={TARGETS}
        value={chosenTarget(master, loudness, choices)}
        enabled={why === null && exporting === false}
        onChoose={(id) => void chooseLoudness(id)}
      />
      {exporting === 'loudness' ? (
        <Busy label="Measuring how loud the song is" />
      ) : why !== null ? (
        <p className={sheet.note}>{why}</p>
      ) : (
        <div className={styles.reading}>
          <div role="status">
            {loudness ? (
              <>
                <p className={styles.figure}>
                  {readingWords(loudness, heldMatch(loudness, choices))}
                </p>
                <p className={sheet.note}>{peakWords(loudness, master)}</p>
              </>
            ) : (
              <p className={sheet.note}>{sinceWords(again, before)}</p>
            )}
          </div>
          {again ? (
            <WordButton strong onClick={() => void chooseLoudness(again.id)}>
              Match again
            </WordButton>
          ) : (
            !loudness && <WordButton onClick={() => void measure()}>Measure</WordButton>
          )}
        </div>
      )}
    </Section>
  );
}
