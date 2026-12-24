import { useId, useState, type ReactNode } from 'react';
import { BANK_SIZE } from '@/engine/sampler/types';
import { usePads } from '@/state/pads';
import { useSettings } from '@/state/settings';
import { useSounds } from '@/state/sounds';
import { useStudio } from '@/state/studio';
import { useTracks } from '@/state/tracks';
import { MAX_PAD_NAME } from '@/studio/pads';
import { PAD_GROUPS, type OwnPad, type PadMode } from '@/studio/types';
import { fitChoices, fitNote, NO_FIT } from './fit-note';
import { Opened } from './Opened';
import { placeName } from './pad-names';
import { PadChoice } from './PadChoice';
import { PadTrimmer } from './PadTrimmer';
import styles from './OwnSound.module.css';
import { showInstrument, useSamplerView } from './sampler-view';
import { Segments } from './tracks/controls';
import { Icon, type IconName } from './tracks/icons';
import { NameField } from './tracks/NameField';
import sheet from './tracks/sheets.module.css';
import { Slide } from './tracks/Slide';

const MODES: readonly { value: PadMode; name: string; does: string }[] = [
  { value: 'once', name: 'Once', does: 'A tap plays it to its end.' },
  { value: 'hold', name: 'Hold', does: 'It sounds for as long as the pad is held.' },
  { value: 'loop', name: 'Loop', does: 'A tap starts it going round, another stops it.' },
];
const GROUPS = Array.from({ length: PAD_GROUPS + 1 }, (_, group) => ({
  value: group,
  name: group === 0 ? 'None' : String(group),
}));

const sayPitch = (value: number): string => {
  if (value === 0) return 'As it is';
  const by = Math.abs(value);
  return `${by} ${by === 1 ? 'semitone' : 'semitones'} ${value > 0 ? 'up' : 'down'}`;
};
const sayPercent = (value: number): string => `${Math.round(value * 100)}%`;
const PITCH_RANGE = 12;

/** The person's own sound: which part of it plays and how, and what else can be made of it. */
export function OwnSound({ pad, own }: { pad: number; own: OwnPad }) {
  const nameId = useId();
  const changePad = usePads((state) => state.changePad);
  const hearPad = usePads((state) => state.hearPad);
  const missing = usePads((state) => state.missing.has(pad));
  const peaks = useTracks((state) => state.peaks.get(own.takeId) ?? null);
  const bpm = useStudio((state) => state.project.bpm);
  const full = useSettings((state) => state.mode === 'pro');
  const change = (to: Parameters<typeof changePad>[1]) => changePad(pad, to);

  return (
    <>
      {peaks && !missing ? (
        <PadTrimmer own={own} peaks={peaks} onChange={change} onHear={() => void hearPad(pad)} />
      ) : (
        <p className={sheet.note} role="status">
          This sound is not there yet, or cannot be read from this device. Until then the pad{' '}
          {pad < BANK_SIZE ? 'has the kit’s sound' : 'is silent'}.
        </p>
      )}
      <Part label="How it plays" note={MODES.find(({ value }) => value === own.mode)?.does}>
        <Segments
          label="How it plays"
          options={MODES}
          value={own.mode}
          onChange={(mode) => change({ mode })}
        />
      </Part>
      <button
        type="button"
        role="switch"
        className={sheet.switch}
        aria-checked={own.reverse}
        onClick={() => change({ reverse: !own.reverse })}
      >
        Backwards
        <span className={sheet.slot} aria-hidden="true">
          <span className={sheet.cap} />
        </span>
      </button>
      <div className={styles.sliders}>
        <Slide
          label="Pitch"
          value={own.semitones}
          say={sayPitch}
          min={-PITCH_RANGE}
          max={PITCH_RANGE}
          step={1}
          middle={0}
          onChange={(semitones) => change({ semitones })}
        />
        <Slide
          label="Level"
          value={own.level}
          say={sayPercent}
          onChange={(level) => change({ level })}
        />
      </div>
      {(full || own.mode === 'loop' || own.fitBeats !== null) && (
        <Part label="Lasts how many beats" note={fitNote(own, bpm)}>
          <Segments
            label="Beats it lasts"
            options={fitChoices(own.fitBeats)}
            value={own.fitBeats ?? NO_FIT}
            onChange={(beats) => change({ fitBeats: beats === NO_FIT ? null : beats })}
          />
        </Part>
      )}
      {full && (
        <Part
          label="Group"
          note="Pads in one group cut each other off, like an open and a closed hat."
        >
          <Segments
            label="Group"
            options={GROUPS}
            value={own.group}
            onChange={(group) => change({ group })}
          />
        </Part>
      )}
      <div>
        <label className={sheet.label} htmlFor={nameId}>
          Name
        </label>
        <NameField
          id={nameId}
          name={own.name}
          maxLength={MAX_PAD_NAME}
          saysFull
          onRename={(name) => change({ name })}
        />
      </div>
      <Uses pad={pad} own={own} ready={!missing} />
    </>
  );
}

/** A setting with its name above it and what it means under it. */
function Part({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div>
      <span className={sheet.label} aria-hidden="true">
        {label}
      </span>
      {children}
      {note !== undefined && <p className={sheet.under}>{note}</p>}
    </div>
  );
}

/** What else can be made of the sound: parts for more pads, a sound for every song, an instrument, another pad. */
function Uses({ pad, own, ready }: { pad: number; own: OwnPad; ready: boolean }) {
  const show = useSamplerView((state) => state.show);
  const keepPad = useSounds((state) => state.keepPad);
  const busy = useSounds((state) => state.busy);
  const padToInstrument = useTracks((state) => state.padToInstrument);
  const pads = useStudio((state) => state.project.pads);
  const [moving, setMoving] = useState(false);
  const [copy, setCopy] = useState<Copy | null>(null);
  // Undone, or replaced since, it is not there any more.
  const isThere = copy !== null && pads?.[copy.to]?.takeId === own.takeId;
  const free = ready && !busy;

  return (
    <div>
      <div className={sheet.loops}>
        <Use icon="split" word="Chop" enabled={free} onPress={() => show('chop')} />
        <Use icon="keep" word="Keep" enabled={free} onPress={() => void keepPad(pad)} />
        <Use
          icon="keyboard"
          word="Play as notes"
          enabled={free}
          onPress={() => void padToInstrument(pad).then((done) => done && showInstrument())}
        />
        <Use
          icon="duplicate"
          word="Copy or move"
          expanded={moving}
          enabled
          onPress={() => {
            setCopy(null);
            setMoving(!moving);
          }}
        />
      </div>
      {moving && (
        <Opened>
          <ToAnotherPad
            pad={pad}
            onDone={(done) => {
              setMoving(false);
              setCopy(done);
            }}
          />
        </Opened>
      )}
      <p className={isThere ? sheet.under : undefined} role="status">
        {isThere &&
          `Copied to ${placeName(copy.to)}${copy.over === null ? '.' : `, in place of “${copy.over}”. Undo brings that back.`}`}
      </p>
    </div>
  );
}

function Use({
  icon,
  word,
  enabled,
  expanded,
  onPress,
}: {
  icon: IconName;
  word: string;
  enabled: boolean;
  expanded?: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      className={`${sheet.kind} ${styles.use}`}
      aria-disabled={!enabled}
      aria-expanded={expanded}
      onClick={() => {
        if (enabled) onPress();
      }}
    >
      <span className={sheet.kindMark}>
        <Icon name={icon} />
      </span>
      {word}
    </button>
  );
}

const WAYS = [
  { value: 'copy', name: 'Copy it' },
  { value: 'swap', name: 'Change places' },
] as const;

/** Where a copy went, and the name of what it took the place of. */
interface Copy {
  readonly to: number;
  readonly over: string | null;
}

/** The same sound on a second pad, or the two of them the other way round. */
function ToAnotherPad({ pad, onDone }: { pad: number; onDone: (copy: Copy | null) => void }) {
  const movePad = usePads((state) => state.movePad);
  const copyPad = usePads((state) => state.copyPad);
  const pads = useStudio((state) => state.project.pads);
  const [way, setWay] = useState<(typeof WAYS)[number]['value']>('copy');

  const put = (to: number) => {
    if (to === pad) return;
    if (way === 'swap') {
      movePad(pad, to);
      onDone(null);
      return;
    }
    copyPad(pad, to);
    onDone({ to, over: pads?.[to]?.name ?? null });
  };

  return (
    <div className={styles.moving}>
      <Segments label="How" options={WAYS} value={way} onChange={setWay} />
      <PadChoice label="Which pad" onChoose={put} />
    </div>
  );
}
