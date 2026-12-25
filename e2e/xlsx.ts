import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

// A second reader of Excel files for the specs, with none of Majarra's own code: what it finds in a
// file that Majarra saved is what any other program finds.

const LOCAL_HEADER = 30;
const ENTRY = 46;

/** Every part of the file by its name. */
export function partsOf(file: string): Map<string, Buffer> {
  const zip = readFileSync(file);
  const end = zip.lastIndexOf(Buffer.from('PK\u0005\u0006', 'latin1'));
  if (end < 0) throw new Error(`${file} is no zip file`);
  const parts = new Map<string, Buffer>();
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const [method, packed, name, extra, note, start] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    const from = start + LOCAL_HEADER + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
    const bytes = zip.subarray(from, from + packed);
    parts.set(zip.toString('utf8', at + ENTRY, at + ENTRY + name), method === 0 ? bytes : inflateRawSync(bytes));
    at += ENTRY + name + extra + note;
  }
  return parts;
}

const plain = (text: string): string => text.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[name] ?? '');
const words = (xml: string): string => plain([...xml.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]).join(''));

/** What the cells of one sheet hold, by address; a formula has its last result. */
export function cellsOf(file: string, sheet = 'xl/worksheets/sheet1.xml'): Record<string, string | number> {
  const parts = partsOf(file);
  const shared = [...(parts.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => words(m[1] ?? ''));
  const cells: Record<string, string | number> = {};
  for (const [, about = '', inside = ''] of (parts.get(sheet)?.toString('utf8') ?? '').matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const at = /\br="([A-Z]+\d+)"/.exec(about)?.[1];
    const type = /\bt="(\w+)"/.exec(about)?.[1];
    const value = /<v>([^<]*)<\/v>/.exec(inside)?.[1];
    if (at === undefined) continue;
    if (type === 'inlineStr') cells[at] = words(inside);
    else if (value !== undefined) cells[at] = type === 's' ? (shared[Number(value)] ?? '') : type === 'str' ? plain(value) : Number(value);
  }
  return cells;
}
