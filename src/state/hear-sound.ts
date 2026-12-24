import { cutPad } from '@/studio/pads';
import type { OwnPad } from '@/studio/types';
import { useStudio } from './studio';
import { padDesk, soundDesk } from './tracks';

let going: { readonly source: AudioBufferSourceNode; readonly onOver?: () => void } | null = null;

function over(source: AudioBufferSourceNode): void {
  if (going?.source !== source) return;
  const { onOver } = going;
  going = null;
  source.onended = null;
  source.disconnect();
  onOver?.();
}

export function stopHearing(): void {
  if (!going) return;
  const { source } = going;
  source.stop();
  over(source);
}

/**
 * Play a sound of the open song that is on no pad yet, such as one part of a
 * recording that is being cut up. One at a time. `onOver` is called when it
 * has ended or something else is heard. False when it cannot be played.
 */
export function hearSound(sound: OwnPad, onOver?: () => void): boolean {
  stopHearing();
  const engine = soundDesk().engine();
  const recording = padDesk().audioOf(sound.takeId);
  if (!engine || !recording) return false;
  void engine.resume();
  const { context, mixer } = engine;
  // One that is to last so many beats does so here as well.
  const { bpm } = useStudio.getState().project;
  const { channels, sampleRate } = cutPad(sound, recording, context.sampleRate, bpm).audio;
  const buffer = new AudioBuffer({
    length: channels[0]!.length,
    numberOfChannels: channels.length,
    sampleRate,
  });
  channels.forEach((samples, channel) => buffer.getChannelData(channel).set(samples));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(mixer.songInput);
  source.onended = () => over(source);
  going = { source, onOver };
  source.start();
  return true;
}
