import { EQ_BODY_HZ, EQ_DB, EQ_LOW_CUT_HZ, EQ_MID_HZ, type Equaliser } from '@/engine/fx/types';
import { acrossOf, curvePath } from './eq-curve';
import { eqWords } from './effect-words';
import { Fold } from './Folds';
import styles from './Mixer.module.css';
import type { EffectProps } from './sheet-parts';
import { Slide } from './Slide';
import { ratios, sayDb, sayHz, startingAtOff } from './tapers';

const LOW_CUT = startingAtOff(ratios(EQ_LOW_CUT_HZ));
const MID_HZ = ratios(EQ_MID_HZ);
const BODY_HZ = ratios(EQ_BODY_HZ);
const BAND = { min: -EQ_DB, max: EQ_DB, step: 0.5, middle: 0, say: sayDb };

/** Lows, middle and highs, each louder or softer. */
export function PlainEq({ track, change }: EffectProps) {
  const { eq } = track.effects;
  // Switched off in Pro, it changes nothing, and the sliders say so. From there they start afresh.
  const shown = eq.on ? eq : { ...eq, lowCutHz: 0, lowDb: 0, midDb: 0, highDb: 0 };
  // The one being turned comes first, which makes one step to undo of each slider's moves.
  const turn = (to: Partial<Equaliser>) => change({ eq: { ...to, ...shown, on: true, ...to } });
  const named = (part: string) => `${track.name} EQ, ${part}`;
  return (
    <Fold heading="EQ" words={eqWords(eq)} on={eq.on}>
      <div>
        <Slide
          label="Low"
          name={named('low')}
          {...BAND}
          value={shown.lowDb}
          onChange={(lowDb) => turn({ lowDb })}
        />
        <Slide
          label="Mid"
          name={named('mid')}
          {...BAND}
          value={shown.midDb}
          onChange={(midDb) => turn({ midDb })}
        />
        <Slide
          label="High"
          name={named('high')}
          {...BAND}
          value={shown.highDb}
          onChange={(highDb) => turn({ highDb })}
        />
      </div>
    </Fold>
  );
}

/** Every knob of the equaliser, under a picture of what they do together. */
export function EqSection({ track, change }: EffectProps) {
  const { eq } = track.effects;
  const name = `${track.name} EQ`;
  const turn = (to: Partial<Equaliser>) => change({ eq: { on: true, ...to } });
  return (
    <Fold heading="EQ" words={eqWords(eq)} on={eq.on} name={name} onSwitch={(on) => turn({ on })}>
      <EqKnobs of={name} eq={eq} turn={turn} body />
    </Fold>
  );
}

/** The picture and the knobs, for whatever has an equaliser. `of` begins each knob's spoken name. */
export function EqKnobs({
  of,
  eq,
  turn,
  body = false,
}: {
  of: string;
  eq: Equaliser;
  turn: (to: Partial<Equaliser>) => void;
  /** Also the second band in the middle, lower down. */
  body?: boolean;
}) {
  const named = (part: string) => `${of}, ${part}`;
  return (
    <>
      <EqPicture eq={eq} />
      <div>
        <Slide
          label="Low cut"
          name={named('low cut')}
          taper={LOW_CUT}
          say={sayHz}
          value={eq.lowCutHz}
          onChange={(lowCutHz) => turn({ lowCutHz })}
        />
        <Slide
          label="Low"
          name={named('low')}
          {...BAND}
          value={eq.lowDb}
          onChange={(lowDb) => turn({ lowDb })}
        />
        {body && (
          <>
            <Slide
              label="Body"
              name={named('body')}
              {...BAND}
              value={eq.bodyDb}
              onChange={(bodyDb) => turn({ bodyDb })}
            />
            <Slide
              label="Body frequency"
              name={named('body frequency')}
              taper={BODY_HZ}
              say={sayHz}
              value={eq.bodyHz}
              onChange={(bodyHz) => turn({ bodyHz })}
            />
          </>
        )}
        <Slide
          label="Mid"
          name={named('mid')}
          {...BAND}
          value={eq.midDb}
          onChange={(midDb) => turn({ midDb })}
        />
        <Slide
          label="Mid frequency"
          name={named('mid frequency')}
          taper={MID_HZ}
          say={sayHz}
          value={eq.midHz}
          onChange={(midHz) => turn({ midHz })}
        />
        <Slide
          label="High"
          name={named('high')}
          {...BAND}
          value={eq.highDb}
          onChange={(highDb) => turn({ highDb })}
        />
      </div>
    </>
  );
}

const WIDTH = 320;
const HEIGHT = 96;
const MARKS = [
  [100, '100'],
  [1000, '1k'],
  [10000, '10k'],
] as const;

/** Low sounds at the left, high ones at the right; louder above the middle line, softer below it. */
function EqPicture({ eq }: { eq: Equaliser }) {
  const line = curvePath(eq, WIDTH, HEIGHT);
  return (
    <div className={styles.picture} aria-hidden="true">
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none">
        {MARKS.map(([hz]) => (
          <path key={hz} className={styles.mark} d={`M${acrossOf(hz) * WIDTH} 0V${HEIGHT}`} />
        ))}
        <path className={styles.mark} d={`M0 ${HEIGHT / 2}H${WIDTH}`} />
        <path className={styles.area} d={`${line}V${HEIGHT / 2}H0Z`} />
        <path className={styles.curve} d={line} />
      </svg>
      {MARKS.map(([hz, name]) => (
        <span key={hz} className={styles.markName} style={{ left: `${acrossOf(hz) * 100}%` }}>
          {name}
        </span>
      ))}
    </div>
  );
}
