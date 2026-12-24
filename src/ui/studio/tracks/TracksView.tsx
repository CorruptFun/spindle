import { useCallback, useEffect, useRef, useState } from 'react';
import type { ModeDefinition } from '@/config/modes';
import { takeMidi } from '@/state/piano';
import { useTracks } from '@/state/tracks';
import { AddTrackSheet } from './AddTrackSheet';
import { ExportSheet } from './ExportSheet';
import { InputSheet } from './InputSheet';
import { LoopsSheet } from './LoopsSheet';
import { RecordingsSheet } from './RecordingsSheet';
import { PianoRoll } from './roll/PianoRoll';
import { SongsSheet } from './SongsSheet';
import { Timeline, type TimelineHandle } from './Timeline';
import { ToolRow } from './ToolRow';
import { TracksBar } from './TracksBar';
import { TrackSheet } from './TrackSheet';
import { UnfinishedSheet } from './UnfinishedSheet';
import { useScreenSize, useTall } from './use-screen-size';
import { useTracksKeys } from './use-tracks-keys';
import styles from './TracksView.module.css';

export type SheetName = 'songs' | 'recordings' | 'input' | 'export' | 'loops' | 'track';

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

  // Both only where both can be used; elsewhere the notes take the timeline's place.
  const tall = useTall();
  const rollAlone = useTracks((state) => state.openClipId !== null) && (size === 'phone' || !tall);

  // Back from the notes: the keyboard goes on from the clip they belong to.
  const wasAway = useRef(false);
  useEffect(() => {
    if (wasAway.current && !rollAlone && document.activeElement === document.body) {
      document
        .querySelector<HTMLElement>('[data-clip-id][data-selected="true"] > button')
        ?.focus({ preventScroll: true });
    }
    wasAway.current = rollAlone;
  }, [rollAlone]);

  return (
    <section className={styles.view} data-size={size} aria-label="Tracks" aria-busy={!ready}>
      <div className={styles.bars} data-one={rollAlone}>
        <TracksBar size={size} onOpen={setSheet} />
        {!rollAlone && <ToolRow size={size} onOpen={setSheet} onZoom={zoom} />}
      </div>
      <Timeline
        ref={timeline}
        size={size}
        away={rollAlone}
        onOpenTrack={setOpenTrack}
        onAddTrack={() => setSheet('track')}
      />
      <PianoRoll size={size} />

      <SongsSheet open={sheet === 'songs'} onClose={close} />
      <RecordingsSheet open={sheet === 'recordings'} onClose={close} />
      <InputSheet mode={mode} open={sheet === 'input'} onClose={close} />
      <ExportSheet open={sheet === 'export'} onClose={close} />
      <LoopsSheet open={sheet === 'loops'} onClose={close} />
      <AddTrackSheet open={sheet === 'track'} onClose={close} />
      <TrackSheet trackId={openTrack} onClose={closeTrack} />
      <UnfinishedSheet />
    </section>
  );
}
