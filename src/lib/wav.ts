/** WAV files: plain samples behind a short header, which every audio program can open. */

const PCM = 1;
const FLOAT = 3;
/** Says that the real format is named further on. */
const EXTENSIBLE = 0xfffe;
/** The rest of the name every ordinary format has in the extensible form. */
const SUBFORMAT_TAIL = [0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113];
const MAX_CHANNELS = 32;

function writeText(view: DataView, at: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) view.setUint8(at + i, text.charCodeAt(i));
}

/**
 * 16-bit samples, with a steady hiss of less than two steps under them. Rounded
 * without it, what is about as soft as one step comes out as buzzing. It is the
 * same hiss every time, so that a song written twice is the same file. Silence
 * is left silent.
 */
function writeDithered(file: Int16Array, channels: readonly Float32Array[], frames: number): void {
  let state = 0x2545f491;
  channels.forEach((samples, channel) => {
    for (let i = 0, at = channel; i < frames; i += 1, at += channels.length) {
      const sample = (samples[i] ?? 0) * 0x8000;
      // Not-a-number counts as silence too. The file is zeros already.
      if (!sample) continue;
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      // Two even chances added up, half a random number each: a triangle from -1 to 1.
      const hiss = ((state & 0xffff) + (state >>> 16)) / 0x10000 - 1;
      const value = Math.round(sample + hiss);
      file[at] = value > 0x7fff ? 0x7fff : value < -0x8000 ? -0x8000 : value;
    }
  });
}

/**
 * One array of samples per channel, all as long as the first. In 16 and 24 bits
 * anything beyond full scale is held at it; 32 is floating point and keeps it.
 * 16 bits are few enough to need dither.
 */
export function encodeWav(
  channels: readonly Float32Array[],
  sampleRate: number,
  bits: 16 | 24 | 32,
): ArrayBuffer {
  const frames = channels[0]?.length ?? 0;
  const width = bits / 8;
  const frameBytes = channels.length * width;
  const dataBytes = frames * frameBytes;
  // Floating point wants a longer format chunk and a count of frames besides.
  const float = bits === 32;
  const dataStart = float ? 58 : 44;
  // The most a WAV file can say it holds.
  if (dataBytes > 0xffffffff - dataStart) throw new RangeError('Too long for a WAV file');
  // Chunks in a WAV file have an even length; 24-bit mono can leave an odd byte.
  const file = new ArrayBuffer(dataStart + dataBytes + (dataBytes % 2));
  const view = new DataView(file);

  writeText(view, 0, 'RIFF');
  view.setUint32(4, file.byteLength - 8, true);
  writeText(view, 8, 'WAVEfmt ');
  view.setUint32(16, float ? 18 : 16, true);
  view.setUint16(20, float ? FLOAT : PCM, true);
  view.setUint16(22, channels.length, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frameBytes, true);
  view.setUint16(32, frameBytes, true);
  view.setUint16(34, bits, true);
  if (float) {
    writeText(view, 38, 'fact');
    view.setUint32(42, 4, true);
    view.setUint32(46, frames, true);
  }
  writeText(view, dataStart - 8, 'data');
  view.setUint32(dataStart - 4, dataBytes, true);

  if (bits === 16) {
    // Every browser there is runs where the low byte comes first, as it does in the file.
    writeDithered(new Int16Array(file, dataStart), channels, frames);
    return file;
  }
  const full = 2 ** (bits - 1);
  channels.forEach((samples, channel) => {
    let at = dataStart + channel * width;
    for (let i = 0; i < frames; i += 1, at += frameBytes) {
      if (float) {
        view.setFloat32(at, samples[i] || 0, true);
        continue;
      }
      const wanted = Math.round((samples[i] ?? 0) * full);
      // The first comparison is false for NaN, which then counts as silence.
      const value = wanted >= full ? full - 1 : wanted < -full ? -full : wanted || 0;
      view.setInt16(at + 1, value >> 8, true);
      view.setUint8(at, value & 0xff);
    }
  });
  return file;
}

function readText(view: DataView, at: number): string {
  return String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(at + i)));
}

interface Format {
  readonly sampleRate: number;
  readonly channels: number;
  readonly bits: 16 | 24 | 32;
}

function readFormat(view: DataView, at: number, size: number): Format | null {
  if (size < 16) return null;
  let code = view.getUint16(at, true);
  if (code === EXTENSIBLE) {
    if (size < 40 || SUBFORMAT_TAIL.some((byte, i) => view.getUint8(at + 26 + i) !== byte))
      return null;
    code = view.getUint16(at + 24, true);
  }
  const channels = view.getUint16(at + 2, true);
  const sampleRate = view.getUint32(at + 4, true);
  const bits = view.getUint16(at + 14, true);
  if (channels < 1 || channels > MAX_CHANNELS || sampleRate < 1) return null;
  if (view.getUint16(at + 12, true) !== channels * (bits / 8)) return null;
  if (code === PCM && (bits === 16 || bits === 24)) return { sampleRate, channels, bits };
  if (code === FLOAT && bits === 32) return { sampleRate, channels, bits };
  return null;
}

/** Reads 16 and 24-bit and 32-bit float files. null for any other kind, and for a damaged one. */
export function decodeWav(
  bytes: Uint8Array,
): { sampleRate: number; channels: Float32Array[] } | null {
  // A DataView reads at any address; the bytes may be a slice of something bigger.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12 || readText(view, 0) !== 'RIFF' || readText(view, 8) !== 'WAVE')
    return null;

  let format: Format | null = null;
  let data: { at: number; size: number } | null = null;
  let at = 12;
  while (at + 8 <= bytes.length && !(format && data)) {
    const id = readText(view, at);
    const size = view.getUint32(at + 4, true);
    at += 8;
    if (size > bytes.length - at) return null;
    if (id === 'fmt ') {
      format = readFormat(view, at, size);
      if (!format) return null;
    } else if (id === 'data') data = { at, size };
    at += size + (size % 2);
  }
  if (!format || !data) return null;

  const { bits, sampleRate } = format;
  const width = bits / 8;
  const frameBytes = format.channels * width;
  if (data.size % frameBytes !== 0) return null;
  const frames = data.size / frameBytes;
  const start = data.at;
  const channels = Array.from({ length: format.channels }, (_, channel) => {
    const samples = new Float32Array(frames);
    let from = start + channel * width;
    for (let i = 0; i < frames; i += 1, from += frameBytes) {
      if (bits === 16) samples[i] = view.getInt16(from, true) / 0x8000;
      else if (bits === 24)
        samples[i] = (view.getInt16(from + 1, true) * 256 + view.getUint8(from)) / 0x800000;
      else {
        // Not-a-number would spread through every filter it met.
        const value = view.getFloat32(from, true);
        samples[i] = Number.isFinite(value) ? value : 0;
      }
    }
    return samples;
  });
  return { sampleRate, channels };
}
