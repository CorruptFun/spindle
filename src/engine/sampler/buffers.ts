/**
 * Pad sounds as the browser plays them. There can be thirty-two of up to twelve
 * seconds, in two banks of pads: each is held once, however many play it.
 */
import { pcmFrames, type PcmAudio } from '../core/types';
import type { PadSound } from './types';

const buffers = new WeakMap<PcmAudio, AudioBuffer>();

/** The buffer for some audio: the same one each time. */
export function bufferFor(audio: PcmAudio): AudioBuffer {
  const made = buffers.get(audio);
  if (made) return made;
  const frames = pcmFrames(audio);
  const buffer = new AudioBuffer({
    length: frames,
    numberOfChannels: audio.channels.length,
    sampleRate: audio.sampleRate,
  });
  audio.channels.forEach((data, channel) => {
    buffer.getChannelData(channel).set(data.length > frames ? data.subarray(0, frames) : data);
  });
  buffers.set(audio, buffer);
  return buffer;
}

/**
 * The same sound with its samples in the browser's buffer and nowhere else.
 * Where there are no buffers it stays as it is.
 */
export function heldOnce(sound: PadSound): PadSound {
  if (typeof AudioBuffer === 'undefined') return sound;
  const buffer = bufferFor(sound.audio);
  const { sampleRate, numberOfChannels } = buffer;
  const audio: PcmAudio = {
    sampleRate,
    get channels() {
      return Array.from({ length: numberOfChannels }, (_, i) => buffer.getChannelData(i));
    },
  };
  buffers.set(audio, buffer);
  return { ...sound, audio };
}
