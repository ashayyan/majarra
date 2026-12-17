// App icon (2026-12-17): checks that a packaged Windows exe carries Majarra's icon, not Electron's.
// Reads the exe's PE resources and compares every image of its icon group with build/icon.ico:
// rcedit and NSIS copy the .ico's images into the exe byte for byte.
//
// Usage: node check-exe-icon.cjs <exe> <icon.ico> [--sizes 16,24,32,48,64,128,256]
//   --sizes: the sizes the exe must carry (default: every size in the .ico).
// Exits 1 with a reason when no icon group in the exe matches.
'use strict';
const { readFileSync } = require('node:fs');

const RT_ICON = 3;
const RT_GROUP_ICON = 14;

function readIco(buf) {
  if (buf.readUInt16LE(2) !== 1) throw new Error('not an .ico');
  const count = buf.readUInt16LE(4);
  const images = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16;
    const size = buf[at] || 256;
    const length = buf.readUInt32LE(at + 8);
    const offset = buf.readUInt32LE(at + 12);
    images.push({ size, data: buf.subarray(offset, offset + length) });
  }
  return images;
}

/** Resource tree of a PE file: Map<type, Map<id, Buffer>> (first language of each). */
function readResources(buf) {
  if (buf.toString('ascii', 0, 2) !== 'MZ') throw new Error('not a PE file (no MZ)');
  const pe = buf.readUInt32LE(0x3c);
  if (buf.toString('ascii', pe, pe + 4) !== 'PE\0\0') throw new Error('not a PE file (no PE signature)');
  const coff = pe + 4;
  const sections = buf.readUInt16LE(coff + 2);
  const optSize = buf.readUInt16LE(coff + 16);
  const opt = coff + 20;
  const magic = buf.readUInt16LE(opt);
  const dirs = opt + (magic === 0x20b ? 112 : 96);
  const resRva = buf.readUInt32LE(dirs + 2 * 8);
  if (resRva === 0) return new Map();
  const table = opt + optSize;
  const sectionList = [];
  for (let i = 0; i < sections; i++) {
    const at = table + i * 40;
    sectionList.push({
      va: buf.readUInt32LE(at + 12),
      size: Math.max(buf.readUInt32LE(at + 8), buf.readUInt32LE(at + 16)),
      raw: buf.readUInt32LE(at + 20),
    });
  }
  const fileOffset = (rva) => {
    const s = sectionList.find((x) => rva >= x.va && rva < x.va + x.size);
    if (!s) throw new Error(`rva ${rva} outside every section`);
    return rva - s.va + s.raw;
  };
  const base = fileOffset(resRva);
  const entries = (dirOffset) => {
    const at = base + dirOffset;
    const n = buf.readUInt16LE(at + 12) + buf.readUInt16LE(at + 14);
    const out = [];
    for (let i = 0; i < n; i++) {
      const e = at + 16 + i * 8;
      const name = buf.readUInt32LE(e);
      const off = buf.readUInt32LE(e + 4);
      out.push({ id: name & 0x80000000 ? null : name, dir: (off & 0x80000000) !== 0, offset: off & 0x7fffffff });
    }
    return out;
  };
  const leaf = (entry) => {
    let e = entry;
    while (e.dir) e = entries(e.offset)[0];
    const at = base + e.offset;
    const rva = buf.readUInt32LE(at);
    const size = buf.readUInt32LE(at + 4);
    const from = fileOffset(rva);
    return buf.subarray(from, from + size);
  };
  const tree = new Map();
  for (const type of entries(0)) {
    if (type.id === null || !type.dir) continue;
    const byId = new Map();
    for (const item of entries(type.offset)) byId.set(item.id ?? `name@${item.offset}`, leaf(item));
    tree.set(type.id, byId);
  }
  return tree;
}

function groupImages(group, icons) {
  const count = group.readUInt16LE(4);
  const out = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 14;
    out.push({ size: group[at] || 256, data: icons.get(group.readUInt16LE(at + 12)) });
  }
  return out;
}

function check(exePath, icoPath, sizes) {
  const want = readIco(readFileSync(icoPath)).filter((image) => !sizes || sizes.includes(image.size));
  const tree = readResources(readFileSync(exePath));
  const groups = tree.get(RT_GROUP_ICON);
  const icons = tree.get(RT_ICON) ?? new Map();
  if (!groups || groups.size === 0) return { ok: false, reason: 'the exe has no icon at all' };
  const reports = [];
  for (const [id, group] of groups) {
    const images = groupImages(group, icons);
    const missing = want.filter((w) => !images.some((img) => img.size === w.size && img.data && img.data.equals(w.data)));
    if (missing.length === 0) return { ok: true, group: id, sizes: want.map((w) => w.size) };
    reports.push(`group ${id}: ${images.map((i) => i.size).join(',')} px, not matching ${missing.map((m) => m.size).join(',')}`);
  }
  return { ok: false, reason: `no icon group matches ${icoPath}: ${reports.join('; ')}` };
}

if (require.main === module) {
  const [exe, ico, flag, list] = process.argv.slice(2);
  if (!exe || !ico) {
    process.stderr.write('usage: node check-exe-icon.cjs <exe> <icon.ico> [--sizes 16,32]\n');
    process.exit(2);
  }
  const sizes = flag === '--sizes' && list ? list.split(',').map(Number) : null;
  const result = check(exe, ico, sizes);
  if (!result.ok) {
    process.stderr.write(`${exe}: ${result.reason}\n`);
    process.exit(1);
  }
  process.stdout.write(`${exe}: icon group ${result.group} carries Majarra's icon at ${result.sizes.join(', ')} px\n`);
}

module.exports = { check, readIco, readResources };
