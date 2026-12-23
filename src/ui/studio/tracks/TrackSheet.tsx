import { INSTRUMENT_IDS, type InstrumentId } from '@/engine/keys/types';
import { useTracks } from '@/state/tracks';
import { instrumentName } from '@/studio/tracks/edit';
import { Sheet } from '@/ui/components/Sheet';
import { WordButton } from './controls';
import { NameField } from './NameField';
import { SheetNotice } from './SheetNotice';
import { ArmKey, PanSlider, TrackKeys, TrackMeter, VolumeSlider } from './TrackHead';
import styles from './sheets.module.css';

interface TrackSheetProps {
  trackId: string | null;
  onClose: () => void;
}

/** Everything about one track: its name, its strip of the mixer, its place, and the way out. */
export function TrackSheet({ trackId, onClose }: TrackSheetProps) {
  const tracks = useTracks((state) => state.song.tracks);
  const renameTrack = useTracks((state) => state.renameTrack);
  const shiftTrack = useTracks((state) => state.shiftTrack);
  const removeTrack = useTracks((state) => state.removeTrack);
  const setVoice = useTracks((state) => state.setVoice);
  const still = useTracks((state) => state.recording !== 'off');
  const row = tracks.findIndex((track) => track.id === trackId);
  const track = tracks[row];

  return (
    <Sheet open={track !== undefined} onClose={onClose} heading={track?.name ?? ''}>
      {track && (
        <div className={styles.stack}>
          <SheetNotice />
          <div>
            <label className={styles.label} htmlFor="track-name">
              Name
            </label>
            <NameField
              key={track.id}
              id="track-name"
              name={track.name}
              onRename={(name) => renameTrack(track.id, name)}
            />
          </div>
          {track.kind === 'notes' && (
            <div>
              <label className={styles.label} htmlFor="track-sound">
                Sound
              </label>
              <select
                id="track-sound"
                className={styles.field}
                value={track.voice}
                disabled={still}
                onChange={(event) => setVoice(track.id, event.currentTarget.value as InstrumentId)}
              >
                {INSTRUMENT_IDS.map((voice) => (
                  <option key={voice} value={voice}>
                    {instrumentName(voice)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <div className={styles.slide}>
              <span aria-hidden="true">Volume</span>
              <VolumeSlider track={track} />
            </div>
            <div className={styles.slide}>
              <span aria-hidden="true">Pan</span>
              <PanSlider track={track} />
            </div>
            <div className={styles.slide}>
              <span aria-hidden="true">Level</span>
              <TrackMeter id={track.id} name={track.name} orientation="horizontal" />
            </div>
          </div>
          <div className={styles.line}>
            <TrackKeys track={track} />
            {track.kind !== 'drums' && <ArmKey id={track.id} name={track.name} />}
          </div>
          {track.kind !== 'drums' && (
            <div className={styles.line}>
              <WordButton enabled={!still && row > 1} onClick={() => shiftTrack(track.id, -1)}>
                Move up
              </WordButton>
              <WordButton
                enabled={!still && row < tracks.length - 1}
                onClick={() => shiftTrack(track.id, 1)}
              >
                Move down
              </WordButton>
              <WordButton
                enabled={!still}
                onClick={() => {
                  removeTrack(track.id);
                  onClose();
                }}
              >
                Remove track
              </WordButton>
            </div>
          )}
        </div>
      )}
    </Sheet>
  );
}
