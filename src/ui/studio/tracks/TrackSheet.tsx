import { useEffect } from 'react';
import type { ModeDefinition } from '@/config/modes';
import { useTracks } from '@/state/tracks';
import type { EffectsChange } from '@/studio/tracks/effects';
import type { Track } from '@/studio/tracks/types';
import { Sheet } from '@/ui/components/Sheet';
import { BackingSection } from './BackingSection';
import { CleanSection } from './CleanSection';
import { CompressorSection, PlainCompressor } from './CompressorSection';
import { WordButton } from './controls';
import { DeEsserSection } from './DeEsserSection';
import { DriveSection } from './DriveSection';
import { EffectsSection, SendsFold } from './EffectsSection';
import { EqSection, PlainEq } from './EqSection';
import { Folds } from './Folds';
import { GateSection } from './GateSection';
import { InstrumentSection } from './InstrumentSection';
import styles from './Mixer.module.css';
import { NameField } from './NameField';
import { ScaleSection } from './ScaleSection';
import { SheetNotice } from './SheetNotice';
import { SideActions } from './SideActions';
import sheet from './sheets.module.css';
import { FOLLOWS, SlideRow } from './Slide';
import { SpaceSection } from './SpaceSection';
import { sayPan, sayPercent } from './tapers';
import { trackStyle } from './track-colors';
import { ArmKey, PanSlider, TrackKeys, TrackMeter, VolumeSlider } from './TrackHead';
import { TuningSection } from './TuningSection';
import { VoiceSection } from './VoiceSection';

interface TrackSheetProps {
  mode: ModeDefinition;
  trackId: string | null;
  onClose: () => void;
}

/** Everything about one track: its name, its strip of the mixer with its effects, its place, and the way out. */
export function TrackSheet({ mode, trackId, onClose }: TrackSheetProps) {
  const tracks = useTracks((state) => state.song.tracks);
  const row = tracks.findIndex((track) => track.id === trackId);
  const track = tracks[row];

  // Undone from under the sheet: a step forward again brings back the track, not the sheet.
  const gone = trackId !== null && track === undefined;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);

  return (
    <Sheet
      open={track !== undefined}
      onClose={onClose}
      heading={track?.name ?? ''}
      style={trackStyle(Math.max(0, row))}
      side
      actions={<SideActions />}
    >
      {track && <Strip key={track.id} mode={mode} track={track} row={row} onClose={onClose} />}
    </Sheet>
  );
}

interface StripProps {
  mode: ModeDefinition;
  track: Track;
  row: number;
  onClose: () => void;
}

function Strip({ mode, track, row, onClose }: StripProps) {
  const renameTrack = useTracks((state) => state.renameTrack);
  const changeEffects = useTracks((state) => state.changeEffects);
  const change = (to: EffectsChange) => changeEffects(track.id, to);
  const full = mode.id === 'pro';

  return (
    <div className={sheet.stack}>
      <SheetNotice />
      <div>
        <label className={sheet.label} htmlFor="track-name">
          Name
        </label>
        <div className={styles.nameLine}>
          <NameField
            id="track-name"
            name={track.name}
            onRename={(name) => renameTrack(track.id, name)}
          />
          <TrackKeys track={track} />
          {track.kind !== 'drums' && <ArmKey id={track.id} name={track.name} />}
        </div>
      </div>
      {track.kind === 'notes' && <InstrumentSection track={track} onLeave={onClose} />}
      {track.kind === 'audio' && <VoiceSection track={track} />}
      <div>
        <SlideRow label="Volume" value={sayPercent(track.volume)}>
          <VolumeSlider track={track} />
        </SlideRow>
        <SlideRow label="Pan" value={track.automation.pan?.length ? FOLLOWS : sayPan(track.pan)}>
          <PanSlider track={track} />
        </SlideRow>
        <SlideRow label="Level">
          <TrackMeter id={track.id} name={track.name} orientation="horizontal" />
        </SlideRow>
      </div>
      {track.kind === 'audio' ? (
        <>
          <CleanSection track={track} />
          <TuningSection track={track} full={full} onClose={onClose} />
          <BackingSection track={track} full={full} />
          <ScaleSection trackId={track.id} />
        </>
      ) : (
        <EffectsSection track={track} change={change} />
      )}
      {/* In the order the sound goes through them. */}
      <Folds open>
        {full ? (
          <>
            <GateSection track={track} change={change} />
            <EqSection track={track} change={change} />
            <DeEsserSection track={track} change={change} />
            <CompressorSection track={track} change={change} />
            <DriveSection track={track} change={change} />
          </>
        ) : (
          <>
            <PlainEq track={track} change={change} />
            <PlainCompressor track={track} change={change} />
          </>
        )}
        {track.kind === 'audio' ? <SendsFold track={track} change={change} /> : <SpaceSection />}
      </Folds>
      {track.kind !== 'drums' && <Place trackId={track.id} row={row} onClose={onClose} />}
    </div>
  );
}

/** Where the track stands among the others, and taking it away. */
function Place({ trackId, row, onClose }: { trackId: string; row: number; onClose: () => void }) {
  const count = useTracks((state) => state.song.tracks.length);
  const shiftTrack = useTracks((state) => state.shiftTrack);
  const removeTrack = useTracks((state) => state.removeTrack);
  const still = useTracks((state) => state.recording !== 'off');
  return (
    <div className={`${styles.place} ${sheet.line}`} role="group" aria-label="The track’s place">
      <WordButton enabled={!still && row > 1} onClick={() => shiftTrack(trackId, -1)}>
        Move up
      </WordButton>
      <WordButton enabled={!still && row < count - 1} onClick={() => shiftTrack(trackId, 1)}>
        Move down
      </WordButton>
      <WordButton
        enabled={!still}
        onClick={() => {
          removeTrack(trackId);
          onClose();
        }}
      >
        Remove track
      </WordButton>
    </div>
  );
}
