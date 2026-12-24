import { useEffect } from 'react';
import { useTracks } from '@/state/tracks';
import { findClip } from '@/studio/tracks/edit';
import { isAudioClip } from '@/studio/tracks/time';
import type { AudioClip } from '@/studio/tracks/types';
import { Sheet } from '@/ui/components/Sheet';
import { PadSection } from './PadSection';
import { SheetNotice } from './SheetNotice';
import { SideActions } from './SideActions';
import styles from './sheets.module.css';
import { NotesSection, RecordingName, SungSection, TakesSection } from './takes/ClipSections';

interface ClipSheetProps {
  open: boolean;
  onClose: () => void;
}

/** The chosen clip, when it is one of a recording. */
export function useChosenRecording(): AudioClip | null {
  return useTracks((state) => {
    const clip = findClip(state.song.tracks, state.selectedClipId)?.clip;
    return clip && isAudioClip(clip) ? clip : null;
  });
}

/** What can be made of the chosen recording. Each thing is a section of its own in the stack. */
export function ClipSheet({ open, onClose }: ClipSheetProps) {
  const clip = useChosenRecording();

  // Undone from under the sheet: a step forward again brings back the clip, not the sheet.
  const gone = open && clip === null;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);

  return (
    <Sheet
      open={open && clip !== null}
      onClose={onClose}
      heading="Recording"
      side
      actions={<SideActions />}
    >
      {clip && (
        <div className={styles.stack}>
          <SheetNotice />
          <RecordingName key={clip.takeId} clip={clip} />
          <TakesSection clip={clip} onClose={onClose} />
          <SungSection clip={clip} onClose={onClose} />
          <NotesSection clip={clip} onClose={onClose} />
          <PadSection key={clip.id} clip={clip} onClose={onClose} />
        </div>
      )}
    </Sheet>
  );
}
