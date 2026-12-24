import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { stopHearing } from '@/state/hear-sound';
import { usePads } from '@/state/pads';
import { useSounds } from '@/state/sounds';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { Sheet } from '@/ui/components/Sheet';
import { familyStyle } from '@/ui/theme/family-colors';
import { ChopPad } from './ChopSheet';
import { OwnSound } from './OwnSound';
import { bankOf, placeName } from './pad-names';
import { PadChoice } from './PadChoice';
import styles from './PadSoundSheet.module.css';
import { useSamplerView } from './sampler-view';
import { SoundSources } from './SoundSources';
import { SoundList } from './SoundsSheet';
import { Cap, WordButton } from './tracks/controls';
import { SheetNotice } from './tracks/SheetNotice';
import sheet from './tracks/sheets.module.css';
import { useNamedPads } from './use-named-pads';
import { useUndoKeys } from './use-studio-keys';

interface PadSoundSheetProps {
  /** Asked for from outside. The pads and the steps ask by themselves: see sampler-view. */
  open: boolean;
  onClose: () => void;
}

/** What a pad sounds like, that sound cut into parts for more pads, and the sounds kept for every song. */
export function PadSoundSheet({ open, onClose }: PadSoundSheetProps) {
  const asked = useSamplerView((state) => state.sheet);
  const show = useSamplerView((state) => state.show);
  const hide = useSamplerView((state) => state.hide);
  const pad = useStudio((state) => state.selectedPad);
  const own = useStudio((state) => state.project.pads?.[pad] ?? null);
  const named = useNamedPads()[pad];
  // Nothing of one's own on the pad is nothing to cut up.
  const page = asked === null || (asked === 'chop' && !own) ? 'pad' : asked;
  const close = () => {
    hide();
    onClose();
  };
  /** Another page starts at its top, however far down the last one was left. */
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    top.current?.parentElement?.scrollTo(0, 0);
  }, [page]);
  /** What was pressed to come here went with the last page or the last pad: the new name is where to go on from. */
  useLayoutEffect(() => {
    const dialog = top.current?.closest('dialog');
    if (!dialog?.open || document.activeElement !== document.body) return;
    dialog.querySelector('h2')?.focus();
  }, [page, pad]);
  if (!named) return null;
  const headings = { pad: named.name, chop: `Chop ${named.name}`, sounds: 'My sounds' };

  return (
    <Sheet
      open={open || asked !== null}
      onClose={close}
      heading={headings[page]}
      lead={
        page !== 'sounds' && (
          <span className={styles.chip} style={familyStyle(named.family)} aria-hidden="true" />
        )
      }
      actions={
        <>
          <PlayBeat />
          {page !== 'chop' && <History />}
          {page !== 'pad' && <WordButton onClick={() => show('pad')}>Back</WordButton>}
        </>
      }
    >
      <Quiet />
      <div ref={top} className={sheet.stack} style={familyStyle(named.family)}>
        <SheetNotice />
        {page === 'pad' && <PadPage key={pad} pad={pad} />}
        {page === 'chop' && own && <ChopPad key={own.takeId} pad={pad} own={own} onDone={close} />}
        {page === 'sounds' && (
          <SoundList
            verb={
              own
                ? `put it on ${placeName(pad)} instead of “${own.name}”`
                : `put it on ${named.empty ? placeName(pad) : named.name}`
            }
            onChoose={(soundId) =>
              void useSounds
                .getState()
                .putOnPad(soundId, pad)
                .then((there) => {
                  if (there && useSamplerView.getState().sheet === 'sounds') show('pad');
                })
            }
            onPlayed={close}
          />
        )}
      </div>
    </Sheet>
  );
}

/** With the sheet gone there is nothing left on screen that stops what was started in it. */
function Quiet() {
  useEffect(
    () => () => {
      void usePads.getState().stopRecordingPad();
      const { auditioning, auditionTake } = useTracks.getState();
      if (auditioning) auditionTake(auditioning);
      useSounds.getState().stop();
      stopHearing();
    },
    [],
  );
  return null;
}

/** The beat goes on behind the sheet, and what is changed is heard in it. */
function PlayBeat() {
  const playing = useStudio((state) => state.playing);
  const togglePlay = useStudio((state) => state.togglePlay);
  const recording = usePads((state) => state.recordingPad !== null);
  return (
    <Cap
      icon={playing ? 'stop' : 'play'}
      label="Play the beat"
      look="main"
      pressed={playing}
      enabled={!recording}
      onPress={togglePlay}
    />
  );
}

/** All that is done to the pads here can be taken back, and put on again. */
function History() {
  useUndoKeys();
  const canUndo = useStudio((state) => state.undo !== null);
  const canRedo = useStudio((state) => state.canRedo);
  const undo = useStudio((state) => state.undoLoop);
  const redo = useStudio((state) => state.redoLoop);
  // What is being recorded is not on its pad yet: Cancel is for that.
  const free = usePads((state) => state.recordingPad === null);
  return (
    <div className={styles.history} role="group" aria-label="History">
      <Cap icon="undo" label="Undo" enabled={canUndo && free} onPress={undo} />
      <Cap icon="redo" label="Redo" enabled={canRedo && free} onPress={redo} />
    </div>
  );
}

function PadPage({ pad }: { pad: number }) {
  const own = useStudio((state) => state.project.pads?.[pad] ?? null);
  const selectPad = useStudio((state) => state.selectPad);
  const hearPad = usePads((state) => state.hearPad);
  const recording = usePads((state) => state.recordingPad !== null);
  const free = usePads((state) => state.recordingPad === null && state.busyPad === null);
  const [choosing, setChoosing] = useState(false);

  return (
    <>
      <div className={styles.where}>
        <span className={sheet.note}>{upperFirst(placeName(pad))}</span>
        <WordButton enabled={free} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>
          Other pads
        </WordButton>
      </div>
      {choosing && (
        <PadChoice
          label="Pad"
          chosen={pad}
          enabled={free}
          onChoose={(next) => {
            selectPad(next);
            void hearPad(next);
          }}
        />
      )}
      {own && (
        <div className={styles.own} data-away={recording} inert={recording}>
          <OwnSound key={own.takeId} pad={pad} own={own} />
        </div>
      )}
      <SoundSources key={`from-${own?.takeId ?? ''}`} pad={pad} own={own} bare={bankOf(pad) > 0} />
    </>
  );
}

const upperFirst = (words: string): string => words[0]!.toUpperCase() + words.slice(1);
