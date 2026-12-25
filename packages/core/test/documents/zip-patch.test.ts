/** Sheets Task 2: change one part of a ZIP and carry every other part over as it is. */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { crc32, patchZip, readZip, writeZip, zipOpenSize } from '../../src/index.js';

const FIXTURES = path.join(import.meta.dirname, '../fixtures/sheets');
const MAX = 100_000_000;
const files = readdirSync(FIXTURES).filter((n) => /\.xls[xm]$/.test(n));

interface Raw {
  name: string;
  date: number;
  packed: Buffer;
}

/** The parts as they lie in the file: name, DOS date and compressed bytes, in directory order. */
function raw(buf: Buffer): Raw[] {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const out: Raw[] = [];
  let at = buf.readUInt32LE(end + 16);
  for (let n = 0; n < buf.readUInt16LE(end + 10); n++) {
    const nameLen = buf.readUInt16LE(at + 28);
    const local = buf.readUInt32LE(at + 42);
    const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    out.push({
      name: buf.subarray(at + 46, at + 46 + nameLen).toString(),
      date: buf.readUInt32LE(at + 12),
      packed: buf.subarray(dataAt, dataAt + buf.readUInt32LE(at + 20)),
    });
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return out;
}

/** A ZIP as streaming writers make it: sizes after the data, one part stored, one folder entry. */
function streamed(): Buffer {
  const parts = [
    { name: 'dir/', data: Buffer.alloc(0), method: 0, flags: 0 },
    { name: 'dir/late.xml', data: Buffer.from('<x/>'.repeat(50)), method: 8, flags: 8 },
    { name: 'stored.bin', data: Buffer.from([1, 2, 3, 4]), method: 0, flags: 0 },
  ];
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const p of parts) {
    const packed = p.method === 8 ? deflateRawSync(p.data) : p.data;
    const name = Buffer.from(p.name);
    const crc = crc32(p.data);
    const late = p.flags === 8;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(p.flags, 6);
    local.writeUInt16LE(p.method, 8);
    local.writeUInt32LE(0x5a21_6b2c, 10);
    local.writeUInt32LE(late ? 0 : crc, 14);
    local.writeUInt32LE(late ? 0 : packed.length, 18);
    local.writeUInt32LE(late ? 0 : p.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const after = Buffer.alloc(late ? 16 : 0);
    if (late) {
      after.writeUInt32LE(0x08074b50, 0);
      after.writeUInt32LE(crc, 4);
      after.writeUInt32LE(packed.length, 8);
      after.writeUInt32LE(p.data.length, 12);
    }
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    local.copy(central, 6, 4, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(p.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed, after);
    centrals.push(central, name);
    offset += 30 + name.length + packed.length + after.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

describe('patchZip', () => {
  it.each(files)('%s: the other parts keep their compressed bytes and dates', (name) => {
    const bytes = readFileSync(path.join(FIXTURES, name));
    const next = Buffer.from('<changed/>');
    const out = patchZip(bytes, new Map([['xl/workbook.xml', next]]));
    if (!out) throw new Error('no zip');
    const before = raw(bytes);
    const after = raw(out);
    expect(after.map((p) => p.name)).toEqual(before.map((p) => p.name));
    for (const [i, part] of before.entries()) {
      if (part.name === 'xl/workbook.xml') continue;
      expect(after[i]?.date).toBe(part.date);
      expect(after[i]?.packed.equals(part.packed)).toBe(true);
    }
    expect(readZip(out, MAX)?.get('xl/workbook.xml')?.equals(next)).toBe(true);
  });

  it('an empty change set reads back equal', () => {
    const bytes = readFileSync(path.join(FIXTURES, 'WithThreeCharts.xlsx'));
    const out = patchZip(bytes, new Map());
    expect(out && readZip(out, MAX)).toEqual(readZip(bytes, MAX));
  });

  it('null removes a part and a new name is added at the end', () => {
    const bytes = writeZip([
      { name: 'a', data: Buffer.from('1') },
      { name: 'b', data: Buffer.from('2') },
    ]);
    const out = patchZip(bytes, new Map([['a', null], ['c/é.xml', Buffer.from('3')], ['gone', null]]));
    const parts = out && readZip(out, MAX);
    expect(parts && [...parts].map(([n, d]) => [n, d.toString()])).toEqual([['b', '2'], ['c/é.xml', '3']]);
  });

  it('survives sizes written after the data, a stored part and a folder entry', () => {
    const bytes = streamed();
    expect(readZip(bytes, MAX)?.size).toBe(2);
    const out = patchZip(bytes, new Map([['stored.bin', Buffer.from('new')]]));
    if (!out) throw new Error('no zip');
    expect(raw(out).map((p) => p.name)).toEqual(['dir/', 'dir/late.xml', 'stored.bin']);
    const parts = readZip(out, MAX);
    expect(parts?.get('dir/late.xml')?.toString()).toBe('<x/>'.repeat(50));
    expect(parts?.get('stored.bin')?.toString()).toBe('new');
  });

  it('gives null for ZIP64, an encrypted part, two parts with one name and a cut file', () => {
    const one = writeZip([{ name: 'a', data: Buffer.from('hello hello hello') }]);
    const end = one.length - 22;
    const dir = one.readUInt32LE(end + 16);
    const change = (fn: (b: Buffer) => void) => {
      const copy = Buffer.from(one);
      fn(copy);
      return copy;
    };
    const bad = [
      change((b) => b.writeUInt32LE(0xffffffff, dir + 20)),
      change((b) => b.writeUInt16LE(0xffff, end + 10)),
      change((b) => b.writeUInt16LE(0x0801, dir + 8)),
      change((b) => b.writeUInt32LE(0, 0)),
      one.subarray(0, one.length - 5),
      Buffer.from('not a zip, only words, and more words'),
      writeZip([{ name: 'a', data: Buffer.from('1') }, { name: 'a', data: Buffer.from('2') }]),
    ];
    for (const bytes of bad) {
      expect(patchZip(bytes, new Map())).toBeNull();
      expect(readZip(bytes, MAX)).toBeNull();
    }
  });

  it('a part whose bytes no longer match its checksum is not read', () => {
    const bytes = streamed();
    bytes[bytes.indexOf(Buffer.from([1, 2, 3, 4]))] = 9;
    expect(readZip(bytes, MAX)).toBeNull();
  });

  it('says how large a ZIP opens to without opening it', () => {
    expect(zipOpenSize(writeZip([{ name: 'a', data: Buffer.alloc(5000) }, { name: 'b', data: Buffer.alloc(7) }]))).toBe(5007);
    expect(zipOpenSize(Buffer.from('no zip'))).toBeNull();
  });
});
