import { describe, expect, it } from 'vitest';
import { readZip, zipStored } from './zip';

const ascii = (s: string) => new TextEncoder().encode(s);
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

const ENTRIES = [
  { name: 'song.json', bytes: ascii('{"a":1}') },
  { name: 'audio/1.wav', bytes: [Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5)] },
  { name: 'Ünd noch ein Lied.txt', bytes: new Uint8Array(0) },
];

const made = () => bytesOf(zipStored(ENTRIES));

/** Where the first of these bytes are, as four bytes little end first. */
function find(bytes: Uint8Array, signature: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at + 4 <= bytes.length; at += 1)
    if (view.getUint32(at, true) === signature) return at;
  throw new Error('not found');
}

describe('zip', () => {
  it('reads back what was written', async () => {
    const read = readZip(await made());
    expect([...(read?.keys() ?? [])]).toEqual(ENTRIES.map((entry) => entry.name));
    expect(read?.get('audio/1.wav')).toEqual(Uint8Array.of(1, 2, 3, 4, 5));
    expect(read?.get('song.json')).toEqual(ascii('{"a":1}'));
  });

  it('writes and reads an empty archive', async () => {
    expect(readZip(await bytesOf(zipStored([])))).toEqual(new Map());
  });

  it('refuses two entries of one name, and no name', () => {
    const entry = { name: 'a', bytes: new Uint8Array(1) };
    expect(() => zipStored([entry, entry])).toThrow(RangeError);
    expect(() => zipStored([{ name: '', bytes: new Uint8Array(1) }])).toThrow(RangeError);
  });

  it('gives null for a file cut short anywhere, or with something before it', async () => {
    const bytes = await made();
    for (let n = 0; n < bytes.length; n += 1) expect(readZip(bytes.subarray(0, n))).toBeNull();
    for (let n = 1; n < 40; n += 1) expect(readZip(bytes.subarray(n))).toBeNull();
  });

  it('gives null when the content no longer matches its sum', async () => {
    const bytes = await made();
    const at = 30 + 'song.json'.length;
    bytes[at] = (bytes[at] ?? 0) ^ 1;
    expect(readZip(bytes)).toBeNull();
  });

  it.each([
    ['encrypted', 8, 2, 1],
    ['compressed', 10, 2, 8],
    ['bigger than it says', 20, 4, 6],
    ['zip64', 24, 4, 0xffffffff],
    ['pointing outside', 42, 4, 0x7fffffff],
    ['with a name running off the end', 28, 2, 0xffff],
  ])('gives null for an entry that is %s', async (_, field, width, value) => {
    const bytes = await made();
    const at = find(bytes, 0x02014b50) + field;
    const view = new DataView(bytes.buffer);
    if (width === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    expect(readZip(bytes)).toBeNull();
  });

  it('never throws, whatever single byte is changed', async () => {
    const bytes = await made();
    for (let at = 0; at < bytes.length; at += 1) {
      for (const flip of [0x01, 0x80, 0xff]) {
        const damaged = bytes.slice();
        damaged[at] = (damaged[at] ?? 0) ^ flip;
        expect(() => readZip(damaged)).not.toThrow();
      }
    }
  });
});
