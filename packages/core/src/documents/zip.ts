import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

export { crc32 };

/**
 * P12-O1: the ZIP container Office files are made of: write one (deflated parts), read one back to
 * check it, and change some parts of one while the rest stay as they are. Reading refuses anything
 * odd rather than guess: parts that open to more than `maxBytes`, too many parts, a wrong checksum,
 * or a method other than stored or deflate.
 */

/** The bytes after the last part of a ZIP, without a comment. */
const END_RECORD = 22;

export interface ZipPart {
  readonly name: string;
  readonly data: Uint8Array;
}

/** A fixed time (1 January 2026) so the same parts always make the same bytes. */
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/** A new part's directory record. Its place in the file is filled in when it is added. */
function recordFor(name: string, data: Uint8Array, packed: Uint8Array): Buffer {
  const bytes = Buffer.from(name, 'utf8');
  const record = Buffer.alloc(46 + bytes.length);
  record.writeUInt32LE(0x02014b50, 0);
  record.writeUInt16LE(20, 4);
  record.writeUInt16LE(20, 6);
  record.writeUInt16LE(0x0800, 8);
  record.writeUInt16LE(8, 10);
  record.writeUInt16LE(DOS_TIME, 12);
  record.writeUInt16LE(DOS_DATE, 14);
  record.writeUInt32LE(crc32(data), 16);
  record.writeUInt32LE(packed.length, 20);
  record.writeUInt32LE(data.length, 24);
  record.writeUInt16LE(bytes.length, 28);
  bytes.copy(record, 46);
  return record;
}

/** Lays parts one after the other and closes the file with their directory. */
class ZipWriter {
  readonly #out: Buffer[] = [];
  readonly #records: Buffer[] = [];
  #offset = 0;

  /** `record` is kept and changed: pass a copy. */
  add(record: Buffer, packed: Buffer, extra: Buffer = Buffer.alloc(0)): void {
    const nameLen = record.readUInt16LE(28);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    record.copy(local, 4, 6, 30);
    local.writeUInt16LE(extra.length, 28);
    record.writeUInt32LE(this.#offset, 42);
    this.#out.push(local, record.subarray(46, 46 + nameLen), extra, packed);
    this.#records.push(record);
    this.#offset += local.length + nameLen + extra.length + packed.length;
  }

  finish(): Buffer {
    const directory = Buffer.concat(this.#records);
    const end = Buffer.alloc(END_RECORD);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.#records.length, 8);
    end.writeUInt16LE(this.#records.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(this.#offset, 16);
    return Buffer.concat([...this.#out, directory, end]);
  }
}

export function writeZip(parts: readonly ZipPart[]): Buffer {
  const zip = new ZipWriter();
  for (const part of parts) {
    const packed = deflateRawSync(part.data);
    zip.add(recordFor(part.name, part.data, packed), packed);
  }
  return zip.finish();
}

export const ZIP_PARTS_MAX = 5000;

/** One entry of a ZIP's directory, checked against its local header. */
interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly crc: number;
  readonly packedSize: number;
  readonly size: number;
  /** Where its directory record, local header and compressed bytes lie in the file. */
  readonly record: Buffer;
  readonly localAt: number;
  readonly dataAt: number;
}

/** What a ZIP holds, or null when it is damaged, encrypted, split, ZIP64 or names one part twice. */
function directoryOf(buf: Buffer): ZipEntry[] | null {
  let end = -1;
  for (let i = buf.length - END_RECORD; i >= Math.max(0, buf.length - END_RECORD - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const count = buf.readUInt16LE(end + 10);
  const dirSize = buf.readUInt32LE(end + 12);
  const dirAt = buf.readUInt32LE(end + 16);
  if (count > ZIP_PARTS_MAX || dirAt + dirSize > end) return null;
  const entries: ZipEntry[] = [];
  const names = new Set<string>();
  let at = dirAt;
  for (let n = 0; n < count; n++) {
    if (at + 46 > end || buf.readUInt32LE(at) !== 0x02014b50) return null;
    const flags = buf.readUInt16LE(at + 8);
    const method = buf.readUInt16LE(at + 10);
    const packedSize = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const recordLen = 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
    const localAt = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
    if (at + recordLen > end || flags & 1 || (method !== 0 && method !== 8) || names.has(name)) return null;
    if (packedSize === 0xffffffff || size === 0xffffffff) return null;
    if (localAt + 30 > buf.length || buf.readUInt32LE(localAt) !== 0x04034b50) return null;
    const dataAt = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
    if (dataAt + packedSize > buf.length) return null;
    names.add(name);
    entries.push({ name, method, crc: buf.readUInt32LE(at + 16), packedSize, size, record: buf.subarray(at, at + recordLen), localAt, dataAt });
    at += recordLen;
  }
  return entries;
}

const bufferOf = (bytes: Uint8Array): Buffer => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** How many bytes a ZIP says it opens to, or null when it is not one this can read safely. */
export function zipOpenSize(bytes: Uint8Array): number | null {
  const entries = directoryOf(bufferOf(bytes));
  return entries && entries.reduce((sum, e) => sum + e.size, 0);
}

/** The parts of a ZIP by name, or null when it is not one this can read safely. */
export function readZip(bytes: Uint8Array, maxBytes: number): Map<string, Buffer> | null {
  const buf = bufferOf(bytes);
  const entries = directoryOf(buf);
  if (!entries) return null;
  const parts = new Map<string, Buffer>();
  let total = 0;
  for (const { name, method, crc, packedSize, size, dataAt } of entries) {
    total += size;
    if (total > maxBytes) return null;
    const packed = buf.subarray(dataAt, dataAt + packedSize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(packed);
    else {
      try {
        data = inflateRawSync(packed, { maxOutputLength: Math.max(1, size) });
      } catch {
        return null;
      }
    }
    if (data.length !== size || crc32(data) !== crc) return null;
    if (!name.endsWith('/')) parts.set(name, data);
  }
  return parts;
}

/**
 * The same ZIP with some parts changed, removed (null) or added at the end. Every other part keeps
 * its compressed bytes, date and place in the file. Null when the ZIP is not one this can read.
 */
export function patchZip(bytes: Uint8Array, changes: ReadonlyMap<string, Uint8Array | null>): Buffer | null {
  const buf = bufferOf(bytes);
  const entries = directoryOf(buf);
  if (!entries) return null;
  const zip = new ZipWriter();
  const known = new Set<string>();
  for (const entry of entries) {
    known.add(entry.name);
    const next = changes.get(entry.name);
    if (next === null) continue;
    const record = Buffer.from(entry.record);
    // The sizes go in the local header, so the entry no longer says that they follow its data.
    record.writeUInt16LE(record.readUInt16LE(8) & ~8, 8);
    if (next === undefined) {
      const extraAt = entry.localAt + 30 + buf.readUInt16LE(entry.localAt + 26);
      zip.add(record, buf.subarray(entry.dataAt, entry.dataAt + entry.packedSize), buf.subarray(extraAt, entry.dataAt));
      continue;
    }
    const packed = deflateRawSync(next);
    record.writeUInt16LE(8, 10);
    record.writeUInt32LE(crc32(next), 16);
    record.writeUInt32LE(packed.length, 20);
    record.writeUInt32LE(next.length, 24);
    zip.add(record, packed);
  }
  for (const [name, data] of changes) {
    if (!data || known.has(name)) continue;
    const packed = deflateRawSync(data);
    zip.add(recordFor(name, data, packed), packed);
  }
  return zip.finish();
}
