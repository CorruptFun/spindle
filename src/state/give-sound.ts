import type { PcmAudio } from '@/engine/core/types';
import type { OwnPad } from '@/studio/types';
import { rootOf } from './song-sounds';
import { useStudio } from './studio';
import { soundDesk, useTracks } from './tracks';

/** A sound of one's own: what is on a pad, or one that is kept for every song. */
export type SoundFrom = { readonly pad: number } | { readonly soundId: string };

async function soundFrom(from: SoundFrom): Promise<{ sound: OwnPad; audio: PcmAudio } | null> {
  const desk = soundDesk();
  if ('pad' in from) {
    const sound = useStudio.getState().project.pads?.[from.pad];
    const found = sound && (await desk.read(sound.takeId));
    return found ? { sound, audio: found.audio } : null;
  }
  const kept = await desk.fetch(from.soundId);
  const sound = kept && (await desk.copyIn(kept));
  return sound ? { sound, audio: kept.audio } : null;
}

/**
 * Let an instrument track that is there already play a sound of one's own, at
 * the key it is heard at. Resolves to whether it does. For a track made for the
 * sound: useTracks.padToInstrument and soundToInstrument.
 */
export function giveSound(trackId: string, from: SoundFrom): Promise<boolean> {
  return soundDesk().work(async () => {
    const isThere = (): boolean =>
      useTracks.getState().song.tracks.some(({ id, kind }) => id === trackId && kind === 'notes');
    if (!isThere()) return false;
    const found = await soundFrom(from);
    if (!found) return false;
    const rootMidi = await rootOf(found.sound, found.audio);
    if (!isThere()) return false;
    useTracks.getState().setSample(trackId, { sound: found.sound, rootMidi });
    await soundDesk().save();
    return true;
  });
}
