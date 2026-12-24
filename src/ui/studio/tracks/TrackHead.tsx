import { memo, useCallback } from 'react';
import { useTracks } from '@/state/tracks';
import { presetOf } from '@/studio/tracks/effects';
import type { Track } from '@/studio/tracks/types';
import { LevelMeter } from '@/ui/components/LevelMeter';
import { Fader } from './Fader';
import { ROW_HEIGHT } from './geometry';
import { Icon } from './icons';
import { useInputClip } from './input-clip';
import { FOLLOWS } from './Slide';
import { sayPan, sayPercent } from './tapers';
import { trackStyle } from './track-colors';
import styles from './TrackHead.module.css';

interface TrackHeadProps {
  track: Track;
  row: number;
  /** Name, M, S and arm only; the rest is in the track's sheet. */
  small: boolean;
  /** The track's sheet: its name, place, volume and pan. */
  onOpen: (trackId: string) => void;
}

/** Whether there is more between a track and the mix than its fader. */
function isTreated(track: Track): boolean {
  const { effects, automation } = track;
  return (
    presetOf(effects, track.kind === 'audio' ? track.clean : undefined) !== 'clean' ||
    Boolean(automation.reverb?.length || automation.delay?.length) ||
    (track.kind === 'audio' && (track.tuning.on || track.backing.length > 0))
  );
}

/** The left end of a track: what it is, and its strip of the mixer. */
export const TrackHead = memo(function TrackHead({ track, row, small, onOpen }: TrackHeadProps) {
  const selected = useTracks((state) => state.selectedTrackId === track.id);
  const selectTrack = useTracks((state) => state.selectTrack);
  const { id, name } = track;
  const treated = isTreated(track);

  return (
    <div
      className={styles.head}
      role="group"
      aria-label={name}
      data-selected={selected}
      style={{ ...trackStyle(row), height: ROW_HEIGHT }}
      onPointerDown={() => selectTrack(id)}
    >
      <div className={styles.top}>
        <button
          type="button"
          className={styles.name}
          aria-label={`${name}. Track settings${treated ? ', effects on' : ''}`}
          aria-haspopup="dialog"
          onClick={() => {
            selectTrack(id);
            onOpen(id);
          }}
        >
          <span className={styles.swatch} aria-hidden="true" />
          <span className={styles.words}>{name}</span>
          {treated && (
            <span className={styles.treated}>
              <Icon name="effects" />
            </span>
          )}
        </button>
        {!small && track.kind !== 'drums' && <ArmKey id={id} name={name} />}
      </div>

      <div className={styles.strip}>
        <TrackKeys track={track} />
        {small && track.kind !== 'drums' && <ArmKey id={id} name={name} />}
        {!small && (
          <>
            <VolumeSlider track={track} />
            <PanSlider track={track} />
          </>
        )}
      </div>

      <div className={styles.meter}>
        <TrackMeter id={id} name={name} />
      </div>
    </div>
  );
});

/** Mute and solo. */
export function TrackKeys({ track }: { track: Track }) {
  const toggleMute = useTracks((state) => state.toggleMute);
  const toggleSolo = useTracks((state) => state.toggleSolo);
  return (
    <>
      <button
        type="button"
        className={styles.key}
        aria-pressed={track.muted}
        aria-label={`Mute ${track.name}`}
        title="Mute"
        onClick={() => toggleMute(track.id)}
      >
        <span className={styles.face}>M</span>
      </button>
      <button
        type="button"
        className={styles.key}
        aria-pressed={track.soloed}
        aria-label={`Solo ${track.name}`}
        title="Solo"
        onClick={() => toggleSolo(track.id)}
      >
        <span className={styles.face}>S</span>
      </button>
    </>
  );
}

/** Ready to record: the lamp on the track, lit while the next take goes there. */
export function ArmKey({ id, name }: { id: string; name: string }) {
  const armed = useTracks((state) => state.armedTrackId === id);
  const asking = useTracks((state) => state.armedTrackId === id && state.microphone === 'asking');
  const recording = useTracks((state) => state.recording !== 'off');
  const toggleArm = useTracks((state) => state.toggleArm);
  return (
    <button
      type="button"
      className={styles.key}
      data-look="arm"
      aria-pressed={armed}
      aria-busy={asking}
      aria-label={`Record onto ${name}`}
      title="Record here"
      aria-disabled={recording}
      onClick={() => {
        if (!recording) toggleArm(id);
      }}
    >
      <span className={styles.face}>
        <span className={styles.lamp} />
      </span>
    </button>
  );
}

/** The track's level; while it is armed, what the microphone hears as well. */
export function TrackMeter({
  id,
  name,
  orientation = 'vertical',
}: {
  id: string;
  name: string;
  orientation?: 'vertical' | 'horizontal';
}) {
  const read = useCallback(() => {
    const { armedTrackId, readTrackLevel, readInputLevel } = useTracks.getState();
    const level = readTrackLevel(id);
    // An armed instrument has no microphone, and that reads as nothing.
    return armedTrackId === id ? Math.max(level, readInputLevel()) : level;
  }, [id]);
  const clipped = useInputClip((state) => state.trackId === id);
  return (
    <>
      <LevelMeter read={read} label={`${name} level`} orientation={orientation} />
      {clipped && (
        <span
          className={styles.clipped}
          data-orientation={orientation}
          role="img"
          aria-label="Too loud: part of the recording was cut off"
          title="Too loud: part of the recording was cut off"
        >
          {orientation === 'vertical' ? '!' : 'Too loud'}
        </span>
      )}
    </>
  );
}

export function VolumeSlider({ track }: { track: Track }) {
  const setVolume = useTracks((state) => state.setVolume);
  const text = sayPercent(track.volume);
  return (
    <Fader
      name={`${track.name} volume`}
      text={text}
      tip={`Volume ${text}`}
      value={track.volume}
      onChange={(volume) => setVolume(track.id, volume)}
    />
  );
}

export function PanSlider({ track }: { track: Track }) {
  const setPan = useTracks((state) => state.setPan);
  // A line along the song stands in for the knob.
  const follows = Boolean(track.automation.pan?.length);
  const text = follows ? FOLLOWS : sayPan(track.pan);
  return (
    <Fader
      name={`${track.name} pan`}
      text={text}
      tip={follows ? 'Pan follows its line' : `Pan ${text}`}
      value={track.pan}
      min={-1}
      step={0.05}
      middle={0}
      disabled={follows}
      onChange={(pan) => setPan(track.id, pan)}
    />
  );
}
