/**
 * Zip files with nothing compressed: recordings hardly shrink, and this way the
 * bytes go in and come out as they are.
 */

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const LOCAL_BYTES = 30;
const CENTRAL_BYTES = 46;
const END_BYTES = 22;
const VERSION = 20;
const UTF8_NAMES = 0x0800;
/** Traditional and strong encryption. */
const ENCRYPTED = 0x0041;
/** These, in a count or a size, mean that the real one is in a zip64 record. */
const MANY = 0xffff;
const HUGE = 0xffffffff;

let table: Uint32Array | null = null;

function crcTable(): Uint32Array {
  if (table) return table;
  table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let bit = 0; bit < 8; bit += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
}

function crc32(parts: readonly Uint8Array[]): number {
  const sums = crcTable();
  let crc = HUGE;
  for (const part of parts) {
    for (let i = 0; i < part.length; i += 1) {
      crc = (sums[(crc ^ (part[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
    }
  }
  return (crc ^ HUGE) >>> 0;
}

function dosTime(date: Date): { time: number; day: number } {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    day:
      (Math.max(0, date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/**
 * A zip made a file at a time, so that only one of them has to be in memory:
 * what is added goes into a Blob at once, and `finish` puts the Blobs together.
 */
export function zipWriter(): {
  add(name: string, bytes: Uint8Array | readonly Uint8Array[]): void;
  finish(): Blob;
} {
  const { time, day } = dosTime(new Date());
  const body: Blob[] = [];
  const directory: Uint8Array[] = [];
  const names = new Set<string>();
  let offset = 0;
  let directoryBytes = 0;

  return {
    add(entryName, bytes) {
      const name = new TextEncoder().encode(entryName);
      if (name.length === 0 || name.length >= MANY || names.has(entryName)) {
        throw new RangeError(`Not a name for a file in a zip: "${entryName}"`);
      }
      if (names.size + 1 >= MANY) throw new RangeError('Too many files for a zip');
      names.add(entryName);
      const parts = bytes instanceof Uint8Array ? [bytes] : bytes;
      const size = parts.reduce((sum, part) => sum + part.length, 0);
      const end = offset + LOCAL_BYTES + name.length + size;
      if (end >= HUGE) throw new RangeError('Too big for a zip');

      // Version, flags, method, time, date, sum, the two sizes and the name's length: both headers have them.
      const shared = (view: DataView, at: number) => {
        view.setUint16(at, VERSION, true);
        view.setUint16(at + 2, UTF8_NAMES, true);
        view.setUint16(at + 6, time, true);
        view.setUint16(at + 8, day, true);
        view.setUint32(at + 10, crc, true);
        view.setUint32(at + 14, size, true);
        view.setUint32(at + 18, size, true);
        view.setUint16(at + 22, name.length, true);
      };
      const crc = crc32(parts);

      const local = new Uint8Array(LOCAL_BYTES + name.length);
      const localView = new DataView(local.buffer);
      localView.setUint32(0, LOCAL, true);
      shared(localView, 4);
      local.set(name, LOCAL_BYTES);
      body.push(new Blob([local, ...parts] as Uint8Array<ArrayBuffer>[]));

      const central = new Uint8Array(CENTRAL_BYTES + name.length);
      const centralView = new DataView(central.buffer);
      centralView.setUint32(0, CENTRAL, true);
      centralView.setUint16(4, VERSION, true);
      shared(centralView, 6);
      centralView.setUint32(42, offset, true);
      central.set(name, CENTRAL_BYTES);
      directory.push(central);

      directoryBytes += central.length;
      offset = end;
    },

    finish() {
      const tail = new Uint8Array(END_BYTES);
      const view = new DataView(tail.buffer);
      view.setUint32(0, END, true);
      view.setUint16(8, names.size, true);
      view.setUint16(10, names.size, true);
      view.setUint32(12, directoryBytes, true);
      view.setUint32(16, offset, true);
      return new Blob([...body, ...(directory as Uint8Array<ArrayBuffer>[]), tail], {
        type: 'application/zip',
      });
    },
  };
}

export function zipStored(
  entries: readonly { name: string; bytes: Uint8Array | readonly Uint8Array[] }[],
): Blob {
  const zip = zipWriter();
  for (const entry of entries) zip.add(entry.name, entry.bytes);
  return zip.finish();
}

/** Where the record that closes the file starts; only its comment may come after it. */
function findEnd(view: DataView): number | null {
  const last = view.byteLength - END_BYTES;
  for (let at = last; at >= 0 && at >= last - MANY; at -= 1) {
    if (view.getUint32(at, true) === END && view.getUint16(at + 20, true) === last - at) return at;
  }
  return null;
}

/**
 * The files in a zip that has nothing compressed, as views into `bytes`. null
 * for anything damaged, cut short, compressed, encrypted or in the zip64 form.
 */
export function readZip(bytes: Uint8Array): Map<string, Uint8Array> | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEnd(view);
  if (end === null) return null;
  const count = view.getUint16(end + 10, true);
  const directoryBytes = view.getUint32(end + 12, true);
  const directory = view.getUint32(end + 16, true);
  if (view.getUint32(end + 4, true) !== 0 || view.getUint16(end + 8, true) !== count) return null;
  if (count === MANY || directory + directoryBytes !== end) return null;

  const files = new Map<string, Uint8Array>();
  const decoder = new TextDecoder();
  let at = directory;
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + CENTRAL_BYTES > end || view.getUint32(at, true) !== CENTRAL) return null;
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameBytes = view.getUint16(at + 28, true);
    const skip = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const next = at + CENTRAL_BYTES + nameBytes + skip;
    if (flags & ENCRYPTED || method !== 0 || packed !== size || next > end) return null;

    // Entries that share their bytes could ask for far more work than the file is long.
    total += size;
    if (total > directory) return null;
    if (local + LOCAL_BYTES > directory || view.getUint32(local, true) !== LOCAL) return null;
    const start =
      local + LOCAL_BYTES + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    if (start + size > directory) return null;

    const name = decoder.decode(bytes.subarray(at + CENTRAL_BYTES, at + CENTRAL_BYTES + nameBytes));
    const content = bytes.subarray(start, start + size);
    if (files.has(name) || crc32([content]) !== crc) return null;
    files.set(name, content);
    at = next;
  }
  return at === end ? files : null;
}
