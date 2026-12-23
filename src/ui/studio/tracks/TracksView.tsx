import { useCallback, useRef, useState } from 'react';
import type { ModeDefinition } from '@/config/modes';
import { useTracks } from '@/state/tracks';
import { ExportSheet } from './ExportSheet';
import { InputSheet } from './InputSheet';
import { LoopsSheet } from './LoopsSheet';
import { RecordingsSheet } from './RecordingsSheet';
import { SongsSheet } from './SongsSheet';
import { Timeline, type TimelineHandle } from './Timeline';
import { ToolRow } from './ToolRow';
import { TracksBar } from './TracksBar';
import { TrackSheet } from './TrackSheet';
import { UnfinishedSheet } from './UnfinishedSheet';
import { useScreenSize } from './use-screen-size';
import { useTracksKeys } from './use-tracks-keys';
import styles from './TracksView.module.css';

export type SheetName = 'songs' | 'recordings' | 'input' | 'export' | 'loops';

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

  return (
    <section className={styles.view} data-size={size} aria-label="Tracks" aria-busy={!ready}>
      <TracksBar size={size} onOpen={setSheet} />
      <ToolRow size={size} onOpen={setSheet} onZoom={zoom} />
      <Timeline ref={timeline} size={size} onOpenTrack={setOpenTrack} />

      <SongsSheet open={sheet === 'songs'} onClose={close} />
      <RecordingsSheet open={sheet === 'recordings'} onClose={close} />
      <InputSheet mode={mode} open={sheet === 'input'} onClose={close} />
      <ExportSheet open={sheet === 'export'} onClose={close} />
      <LoopsSheet open={sheet === 'loops'} onClose={close} />
      <TrackSheet trackId={openTrack} onClose={closeTrack} />
      <UnfinishedSheet />
    </section>
  );
}
