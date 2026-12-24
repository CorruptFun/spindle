import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModeDefinition } from '@/config/modes';
import { takeMidi } from '@/state/piano';
import { useTracks } from '@/state/tracks';
import { AddSheet } from './AddSheet';
import { AddTrackSheet } from './AddTrackSheet';
import { ClipSheet } from './ClipSheet';
import { ExportSheet } from './ExportSheet';
import { useClipWatch } from './input-clip';
import { InputSheet } from './InputSheet';
import { LoopsSheet } from './LoopsSheet';
import { MasterSheet } from './master/MasterSheet';
import { RecordingsSheet } from './RecordingsSheet';
import { PianoRoll } from './roll/PianoRoll';
import { SongsSheet } from './SongsSheet';
import { TakesPanel } from './takes/TakesPanel';
import { Timeline, type TimelineHandle } from './Timeline';
import { ToolRow } from './ToolRow';
import { TracksBar } from './TracksBar';
import { TrackSheet } from './TrackSheet';
import { UnfinishedSheet } from './UnfinishedSheet';
import { useScreenSize, useTall } from './use-screen-size';
import { useTracksKeys } from './use-tracks-keys';
import { VoicePanel } from './voice-notes/VoicePanel';
import styles from './TracksView.module.css';

export type SheetName =
  'songs' | 'recordings' | 'input' | 'export' | 'loops' | 'track' | 'clip' | 'add' | 'master';

/** The Studio's second face: the song on a timeline, to record over, arrange, balance and export. */
export function TracksView({ mode }: { mode: ModeDefinition }) {
  const size = useScreenSize();
  const ready = useTracks((state) => state.ready);
  const timeline = useRef<TimelineHandle>(null);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [openTrack, setOpenTrack] = useState<string | null>(null);
  const close = useCallback(() => setSheet(null), []);
  const closeTrack = useCallback(() => setOpenTrack(null), []);
  const zoom = useCallback((direction: -1 | 1) => timeline.current?.zoom(direction), []);

  useTracksKeys();
  useClipWatch();

  // A MIDI keyboard plays the instrument track in hand rather than the Piano room.
  useEffect(
    () =>
      takeMidi((event) => {
        const { playNote, releaseNote } = useTracks.getState();
        if (event.kind === 'on') return playNote(event.midi, event.velocity);
        return event.kind === 'off' && releaseNote(event.midi);
      }),
    [],
  );

  // Both only where both can be used; elsewhere what is inside a clip takes the timeline's place.
  const tall = useTall();
  const inside = useTracks(
    ({ openClipId, takesClipId, voiceClipId }) =>
      (openClipId ?? takesClipId ?? voiceClipId) !== null,
  );
  const insideAlone = inside && (size === 'phone' || !tall);

  // Back from the notes or the takes: the keyboard goes on from the clip they belong to.
  const wasInside = useRef(false);
  useEffect(() => {
    if (wasInside.current && !inside && document.activeElement === document.body) {
      document
        .querySelector<HTMLElement>('[data-clip-id][data-selected="true"] > button')
        ?.focus({ preventScroll: true });
    }
    wasInside.current = inside;
  }, [inside]);

  // Back from a sheet whose track or clip has gone, and what opened it as well.
  const inSheet = sheet !== null || openTrack !== null;
  const wasInSheet = useRef(false);
  useEffect(() => {
    if (wasInSheet.current && !inSheet && document.activeElement === document.body) {
      document.querySelector<HTMLElement>('[data-timeline]')?.focus({ preventScroll: true });
    }
    wasInSheet.current = inSheet;
  }, [inSheet]);

  return (
    <section className={styles.view} data-size={size} aria-label="Tracks" aria-busy={!ready}>
      <div className={styles.bars} data-one={insideAlone}>
        <TracksBar size={size} onOpen={setSheet} />
        {!insideAlone && <ToolRow size={size} onOpen={setSheet} onZoom={zoom} />}
      </div>
      <Timeline
        ref={timeline}
        size={size}
        away={insideAlone}
        onOpenTrack={setOpenTrack}
        onOpenClip={() => setSheet('clip')}
        onAddTrack={() => setSheet('track')}
      />
      <PianoRoll size={size} />
      <TakesPanel size={size} />
      <VoicePanel size={size} />

      <SongsSheet open={sheet === 'songs'} onClose={close} />
      <RecordingsSheet open={sheet === 'recordings'} onClose={close} />
      <InputSheet mode={mode} open={sheet === 'input'} onClose={close} />
      <ExportSheet open={sheet === 'export'} onClose={close} />
      <MasterSheet mode={mode} open={sheet === 'master'} onClose={close} />
      <LoopsSheet open={sheet === 'loops'} onClose={close} />
      <AddTrackSheet open={sheet === 'track'} onClose={close} />
      <AddSheet open={sheet === 'add'} onClose={close} onOpen={setSheet} />
      <ClipSheet open={sheet === 'clip'} onClose={close} />
      <TrackSheet mode={mode} trackId={openTrack} onClose={closeTrack} />
      <UnfinishedSheet />
    </section>
  );
}
