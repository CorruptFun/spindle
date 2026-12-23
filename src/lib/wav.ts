/** A WAV file: plain samples behind a 44-byte header, which every audio program can open. */

const HEADER_BYTES = 44;
/** The most a WAV file can say it holds. */
const MAX_BYTES = 0xffffffff - HEADER_BYTES;

function writeText(view: DataView, at: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) view.setUint8(at + i, text.charCodeAt(i));
}

/** One array of samples per channel, all as long as the first; anything beyond full scale is held at it. */
export function encodeWav(
  channels: readonly Float32Array[],
  sampleRate: number,
  bits: 16 | 24,
): ArrayBuffer {
  const frames = channels[0]?.length ?? 0;
  const width = bits / 8;
  const frameBytes = channels.length * width;
  const dataBytes = frames * frameBytes;
  if (dataBytes > MAX_BYTES) throw new RangeError('Too long for a WAV file');
  // Chunks in a WAV file have an even length; 24-bit mono can leave an odd byte.
  const file = new ArrayBuffer(HEADER_BYTES + dataBytes + (dataBytes % 2));
  const view = new DataView(file);

  writeText(view, 0, 'RIFF');
  view.setUint32(4, file.byteLength - 8, true);
  writeText(view, 8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels.length, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frameBytes, true);
  view.setUint16(32, frameBytes, true);
  view.setUint16(34, bits, true);
  writeText(view, 36, 'data');
  view.setUint32(40, dataBytes, true);

  const full = 2 ** (bits - 1);
  channels.forEach((samples, channel) => {
    let at = HEADER_BYTES + channel * width;
    for (let i = 0; i < frames; i += 1, at += frameBytes) {
      const wanted = Math.round((samples[i] ?? 0) * full);
      // The first comparison is false for NaN, which then counts as silence.
      const value = wanted >= full ? full - 1 : wanted < -full ? -full : wanted || 0;
      view.setInt16(at + width - 2, bits === 16 ? value : value >> 8, true);
      if (bits === 24) view.setUint8(at, value & 0xff);
    }
  });
  return file;
}
