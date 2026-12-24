import { COMPRESSOR_RANGE } from '@/engine/fx/types';
import { BAND_RANGE, BANDS_RANGE, MASTER_RANGE, type MasterBand } from '@/engine/master/types';
import { useTracks } from '@/state/tracks';
import { CompressorKnobs } from '../CompressorSection';
import { EqKnobs } from '../EqSection';
import sheet from '../sheets.module.css';
import { Slide } from '../Slide';
import { ratios, sayDb, sayHz, sayMs, sayPercent, sayRatio } from '../tapers';
import { Fold, OnSwitch } from './Fold';
import styles from './Master.module.css';

const LOW_HZ = ratios(BANDS_RANGE.lowHz);
const HIGH_HZ = ratios(BANDS_RANGE.highHz);
const ATTACK = ratios(BANDS_RANGE.attackMs);
const RELEASE = ratios(BANDS_RANGE.releaseMs);
const RATIO = ratios(BAND_RANGE.ratio);

const BANDS = [
  ['low', 'Lows'],
  ['mid', 'Middle'],
  ['high', 'Highs'],
] as const;

const onOff = (on: boolean) => (on ? 'On' : 'Off');
const sayWidth = (width: number) => (width === 0 ? 'Mono' : sayPercent(width));

/** Every knob of the master, in the order the song goes through them. */
export function MasterKnobs() {
  const master = useTracks((state) => state.song.master);
  const set = useTracks((state) => state.setMaster);
  if (!master.on) return null;
  const { eq, bands, compressor } = master;

  return (
    <div className={styles.folds}>
      <Fold heading="EQ" state={onOff(eq.on)}>
        <OnSwitch
          label="Use EQ"
          name="Master EQ"
          on={eq.on}
          onChange={(on) => set({ eq: { on } })}
        />
        {eq.on && <EqKnobs of="Master EQ" eq={eq} turn={(to) => set({ eq: to })} body />}
      </Fold>

      <Fold heading="Three bands" state={onOff(bands.on)}>
        <OnSwitch
          label="Hold lows, middle and highs apart"
          name="Master three bands"
          on={bands.on}
          onChange={(on) => set({ bands: { on } })}
        />
        {bands.on && (
          <>
            <div>
              <Slide
                label="Low split"
                name="Master, where the lows end"
                taper={LOW_HZ}
                say={sayHz}
                value={bands.lowHz}
                onChange={(lowHz) => set({ bands: { lowHz } })}
              />
              <Slide
                label="High split"
                name="Master, where the highs begin"
                taper={HIGH_HZ}
                say={sayHz}
                value={bands.highHz}
                onChange={(highHz) => set({ bands: { highHz } })}
              />
              <Slide
                label="Attack"
                name="Master bands, attack"
                taper={ATTACK}
                say={sayMs}
                value={bands.attackMs}
                onChange={(attackMs) => set({ bands: { attackMs } })}
              />
              <Slide
                label="Release"
                name="Master bands, release"
                taper={RELEASE}
                say={sayMs}
                value={bands.releaseMs}
                onChange={(releaseMs) => set({ bands: { releaseMs } })}
              />
            </div>
            {BANDS.map(([key, name]) => (
              <Band
                key={key}
                name={name}
                band={bands[key]}
                turn={(to) => set({ bands: { [key]: to } })}
              />
            ))}
          </>
        )}
      </Fold>

      <Fold heading="Compressor" state={onOff(compressor.on)}>
        <OnSwitch
          label="Use compressor"
          name="Master compressor"
          on={compressor.on}
          onChange={(on) => set({ compressor: { on } })}
        />
        {compressor.on && (
          <div>
            <CompressorKnobs
              of="Master compressor"
              compressor={compressor}
              turn={(to) => set({ compressor: to })}
            />
            <Slide
              label="Knee"
              name="Master compressor, knee"
              {...COMPRESSOR_RANGE.kneeDb}
              step={1}
              say={sayDb}
              value={compressor.kneeDb}
              onChange={(kneeDb) => set({ compressor: { kneeDb } })}
            />
            <Slide
              label="Mix"
              name="Master compressor, how much of it is compressed"
              {...COMPRESSOR_RANGE.mix}
              say={sayPercent}
              value={compressor.mix}
              onChange={(mix) => set({ compressor: { mix } })}
            />
          </div>
        )}
      </Fold>

      <Fold
        heading="Drive and width"
        state={`${sayPercent(master.drive)}, ${sayWidth(master.width)}`}
      >
        <div>
          <Slide
            label="Drive"
            name="Master drive"
            {...MASTER_RANGE.drive}
            say={sayPercent}
            value={master.drive}
            onChange={(drive) => set({ drive })}
          />
          <Slide
            label="Width"
            name="Master width"
            {...MASTER_RANGE.width}
            middle={1}
            say={sayWidth}
            value={master.width}
            onChange={(width) => set({ width })}
            ends={['Mono', 'Wide']}
          />
        </div>
      </Fold>

      <Fold
        heading="Gain and ceiling"
        state={`${sayDb(master.gainDb)}, ${sayDb(master.ceilingDb)}`}
      >
        <div>
          <Slide
            label="Gain"
            name="Master gain into the limiter"
            {...MASTER_RANGE.gainDb}
            step={0.1}
            middle={0}
            say={sayDb}
            value={master.gainDb}
            onChange={(gainDb) => set({ gainDb })}
          />
          <Slide
            label="Ceiling"
            name="Master ceiling, the highest a peak goes"
            {...MASTER_RANGE.ceilingDb}
            step={0.1}
            say={sayDb}
            value={master.ceilingDb}
            onChange={(ceilingDb) => set({ ceilingDb })}
          />
        </div>
      </Fold>
    </div>
  );
}

function Band({
  name,
  band,
  turn,
}: {
  name: string;
  band: MasterBand;
  turn: (to: Partial<MasterBand>) => void;
}) {
  const named = (part: string) => `Master ${name.toLowerCase()}, ${part}`;
  return (
    <div role="group" aria-label={name}>
      <h4 className={sheet.label}>{name}</h4>
      <Slide
        label="Threshold"
        name={named('threshold')}
        {...BAND_RANGE.thresholdDb}
        step={1}
        say={sayDb}
        value={band.thresholdDb}
        onChange={(thresholdDb) => turn({ thresholdDb })}
      />
      <Slide
        label="Ratio"
        name={named('ratio')}
        taper={RATIO}
        say={sayRatio}
        value={band.ratio}
        onChange={(ratio) => turn({ ratio })}
      />
      <Slide
        label="Level"
        name={named('level afterwards')}
        {...BAND_RANGE.gainDb}
        step={0.5}
        middle={0}
        say={sayDb}
        value={band.gainDb}
        onChange={(gainDb) => turn({ gainDb })}
      />
    </div>
  );
}
