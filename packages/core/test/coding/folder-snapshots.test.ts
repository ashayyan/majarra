import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FolderSnapshots, type SnapshotTaken } from '../../src/coding/folder-snapshots.js';

let base: string;
let job: string;
let store: string;
let snapshots: FolderSnapshots;
beforeEach(() => {
  base = realpathSync(mkdtempSync(path.join(tmpdir(), 'majarra-snap-')));
  job = path.join(base, 'job');
  store = path.join(base, 'store');
  mkdirSync(job);
  snapshots = new FolderSnapshots({ root: store });
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

const put = (name: string, text: string): void => {
  mkdirSync(path.dirname(path.join(job, name)), { recursive: true });
  writeFileSync(path.join(job, name), text);
};
const read = (name: string): string => readFileSync(path.join(job, name), 'utf8');
const there = (name: string): boolean => existsSync(path.join(job, name));
const git = (cwd: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@example.com', ...args], { cwd, encoding: 'utf8' });
async function take(folder = job, from = snapshots): Promise<SnapshotTaken> {
  const taken = await from.take(folder);
  if ('problem' in taken) throw new Error(taken.problem);
  return taken;
}
async function restore(id: string) {
  const back = await snapshots.restore(id);
  if ('problem' in back) throw new Error(back.problem);
  return back;
}
const objects = (): string[] => (existsSync(path.join(store, 'objects')) ? readdirSync(path.join(store, 'objects'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name) : []);

it('puts back a deleted folder with a nested git repo and its uncommitted work', async () => {
  put('notes.md', 'mine');
  mkdirSync(path.join(job, 'empty'));
  const repo = path.join(job, 'site');
  mkdirSync(repo);
  git(repo, 'init', '-q');
  writeFileSync(path.join(repo, 'a.txt'), 'one');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'first');
  writeFileSync(path.join(repo, 'a.txt'), 'two');
  writeFileSync(path.join(repo, 'new.txt'), 'not added');
  const before = git(repo, 'status', '--porcelain');
  const taken = await take();
  const { id } = taken;
  expect(Object.keys(taken).sort()).toEqual(['bytes', 'files', 'id', 'missed', 'skipped']);

  rmSync(job, { recursive: true });
  const { putBack, keptNewer } = await restore(id);
  expect(putBack).toBeGreaterThan(5);
  expect(keptNewer).toEqual([]);
  expect([read('notes.md'), read('site/a.txt'), read('site/new.txt')]).toEqual(['mine', 'two', 'not added']);
  expect(statSync(path.join(job, 'empty')).isDirectory()).toBe(true);
  expect(git(repo, 'status', '--porcelain')).toBe(before);
  expect(git(repo, 'log', '--oneline')).toContain('first');
  git(repo, 'fsck', '--strict');
});

it('restore can be undone', async () => {
  put('a.txt', 'one');
  put('b.txt', 'one');
  const first = await take();
  put('a.txt', 'two');
  rmSync(path.join(job, 'b.txt'));
  const back = await restore(first.id);
  expect(back.putBack).toBe(2);
  expect([read('a.txt'), read('b.txt')]).toEqual(['one', 'one']);

  const undone = await restore(back.undo);
  expect(read('a.txt')).toBe('two');
  // The undo deletes nothing either: a file that was not there is listed.
  expect(undone).toMatchObject({ putBack: 1, keptNewer: ['b.txt'] });
});

it('keeps and lists what came after, and puts nothing back that did not change', async () => {
  put('a.txt', 'one');
  const { id } = await take();
  put('later/new.txt', 'new');
  expect(await restore(id)).toMatchObject({ putBack: 0, keptNewer: ['later/new.txt'], notPutBack: [] });
  expect(read('later/new.txt')).toBe('new');
});

it('a newer folder or file that stands in the way is moved aside, not deleted', async () => {
  put('a', 'file');
  put('b/c.txt', 'one');
  const { id } = await take();
  rmSync(path.join(job, 'a'));
  put('a/in.txt', 'newer');
  rmSync(path.join(job, 'b'), { recursive: true });
  put('b', 'newer');
  const back = await restore(id);
  expect([read('a'), read('b/c.txt'), read('a.newer/in.txt'), read('b.newer')]).toEqual(['file', 'one', 'newer', 'newer']);
  expect([...back.keptNewer].sort()).toEqual(['a.newer/in.txt', 'b.newer']);
});

it('a full disk gives a problem and leaves no half snapshot', async () => {
  for (let i = 0; i < 20; i++) put(`f${String(i)}.txt`, `text ${String(i)}`);
  const small = new FolderSnapshots({ root: store, free: () => Promise.resolve(10) });
  expect(await small.take(job)).toEqual({ problem: 'disk_full' });
  expect([snapshots.list(job), objects()]).toEqual([[], []]);

  // The room runs out while it copies.
  const kept = await take();
  const before = objects().sort();
  for (let i = 0; i < 20; i++) put(`f${String(i)}.txt`, `changed ${String(i)}`);
  let left = 8;
  const filling = new FolderSnapshots({
    root: store,
    onWrite: () => {
      if (--left < 0) throw Object.assign(new Error('no space'), { code: 'ENOSPC' });
    },
  });
  expect(await filling.take(job)).toEqual({ problem: 'disk_full' });
  expect(snapshots.list(job).map((s) => s.id)).toEqual([kept.id]);
  expect(objects().sort()).toEqual(before);
});

it.skipIf(process.platform === 'win32')('a link is stored as a link and not followed', async () => {
  const outside = path.join(base, 'outside');
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'private.txt'), 'not mine to copy');
  symlinkSync(outside, path.join(job, 'out'));
  symlinkSync('missing', path.join(job, 'broken'));
  put('a.txt', 'one');
  const { id, files, bytes } = await take();
  expect([files, bytes, objects().length]).toEqual([3, 3, 1]);

  rmSync(path.join(job, 'out'));
  rmSync(path.join(job, 'broken'));
  await restore(id);
  expect([readlinkSync(path.join(job, 'out')), readlinkSync(path.join(job, 'broken'))]).toEqual([outside, 'missing']);
  expect(readdirSync(outside)).toEqual(['private.txt']);
});

it.skipIf(process.platform === 'win32')('never writes through a link that was made after the snapshot', async () => {
  const outside = path.join(base, 'outside');
  mkdirSync(outside);
  put('src/a.txt', 'one');
  const { id } = await take();
  rmSync(path.join(job, 'src'), { recursive: true });
  symlinkSync(outside, path.join(job, 'src'));
  expect((await restore(id)).keptNewer).toEqual(['src.newer']);
  expect(readdirSync(outside)).toEqual([]);
  expect([read('src/a.txt'), lstatSync(path.join(job, 'src')).isDirectory()]).toEqual(['one', true]);

  // The job folder itself was replaced by a link.
  renameSync(job, path.join(base, 'moved'));
  symlinkSync(outside, job);
  expect(await snapshots.restore(id)).toEqual({ problem: 'moved' });
  expect(readdirSync(outside)).toEqual([]);

  // So was the folder above it, while the job folder is gone.
  rmSync(job);
  renameSync(base, `${base}-real`);
  symlinkSync(`${base}-real/outside`, base);
  const elsewhere = new FolderSnapshots({ root: path.join(`${base}-real`, 'store') });
  expect(await elsewhere.restore(id)).toEqual({ problem: 'moved' });
  rmSync(base);
  renameSync(`${base}-real`, base);
  expect(readdirSync(outside)).toEqual([]);
});

it('leaves out what a command builds again, and names it', async () => {
  put('package.json', '{}');
  put('node_modules/a/index.js', 'x');
  put('app/.venv/pyvenv.cfg', 'x');
  put('rust/Cargo.toml', 'x');
  put('rust/target/debug/x', 'x');
  // A folder of the person's own that only has the name, and git's own files.
  put('sales/target/2026.txt', 'x');
  put('site/.git/refs/heads/node_modules/x', 'x');
  const { id, files, skipped } = await take();
  expect([...skipped].sort()).toEqual(['app/.venv', 'node_modules', 'rust/target']);
  expect(files).toBe(4);
  rmSync(path.join(job, 'sales'), { recursive: true });
  expect(await restore(id)).toMatchObject({ putBack: 1, keptNewer: [] });
  expect(there('sales/target/2026.txt')).toBe(true);
});

it('copies a file once, and reads only what changed', async () => {
  put('a.txt', 'same');
  put('b.txt', 'same');
  put('c.txt', 'other');
  const written: string[] = [];
  const counting = new FolderSnapshots({ root: store, onWrite: (file) => written.push(path.basename(file)) });
  await take(job, counting);
  expect(objects()).toHaveLength(2);
  written.length = 0;
  put('c.txt', 'OTHER');
  // The same size and the time set back: seen all the same.
  const old = new Date(0);
  utimesSync(path.join(job, 'c.txt'), old, old);
  await take(job, counting);
  expect(written).toEqual(['c.txt']);
  expect(objects()).toHaveLength(3);
});

it('stops at the limits', async () => {
  put('a.txt', 'one');
  put('b.txt', 'two');
  expect(await new FolderSnapshots({ root: store, maxFiles: 1 }).take(job)).toEqual({ problem: 'too_big' });
  expect(await new FolderSnapshots({ root: store, maxBytes: 5 }).take(job)).toEqual({ problem: 'too_big' });
  writeFileSync(path.join(job, 'huge.bin'), '');
  truncateSync(path.join(job, 'huge.bin'), 3 * 1024 ** 3);
  expect(await snapshots.take(job)).toEqual({ problem: 'too_big' });
  rmSync(path.join(job, 'huge.bin'));
  expect(await new FolderSnapshots({ root: store, maxMs: -1 }).take(job)).toEqual({ problem: 'timeout' });
  expect([snapshots.list(job), objects()]).toEqual([[], []]);
});

it('copies one file outside the job folder, and puts it back', async () => {
  const file = path.join(base, 'settings.ini');
  expect(await snapshots.takeFile(file)).toBeNull();
  writeFileSync(file, 'one');
  const taken = await snapshots.takeFile(file);
  if (taken === null || 'problem' in taken) throw new Error('no copy');
  writeFileSync(file, 'two');
  expect(snapshots.list(file)).toMatchObject([{ id: taken.id, of: 'file', path: file }]);
  expect(snapshots.list(job)).toEqual([]);
  expect(await restore(taken.id)).toMatchObject({ putBack: 1, keptNewer: [] });
  expect(readFileSync(file, 'utf8')).toBe('one');
  await expect(snapshots.takeFile(job)).rejects.toThrow();
  expect(await new FolderSnapshots({ root: store, maxBytes: 2 }).takeFile(file)).toEqual({ problem: 'too_big' });
});

describe.skipIf(process.platform === 'win32')('one file that is a link', () => {
  let doc: string;
  let link: string;
  const keep = async (file: string): Promise<SnapshotTaken> => {
    const taken = await snapshots.takeFile(file);
    if (taken === null || 'problem' in taken) throw new Error('no copy');
    return taken;
  };
  beforeEach(() => {
    doc = path.join(base, 'doc');
    link = path.join(job, 'l');
    writeFileSync(doc, 'PRECIOUS');
    symlinkSync('../doc', path.join(job, 'between'));
    symlinkSync('between', link);
  });

  it('keeps the file behind the link too, and puts it back', async () => {
    const { id } = await keep(link);
    writeFileSync(link, 'overwritten');
    const back = await restore(id);
    expect(back).toMatchObject({ putBack: 1, keptNewer: [], notPutBack: [] });
    expect([readFileSync(doc, 'utf8'), readlinkSync(link)]).toEqual(['PRECIOUS', 'between']);
    await restore(back.undo);
    expect(readFileSync(doc, 'utf8')).toBe('overwritten');
  });

  it('puts both back when a file took the place of the link', async () => {
    const { id } = await keep(link);
    rmSync(link);
    writeFileSync(link, 'a file now');
    writeFileSync(doc, 'changed as well');
    const back = await restore(id);
    expect(back).toMatchObject({ putBack: 2, notPutBack: [] });
    expect([readFileSync(doc, 'utf8'), readlinkSync(link)]).toEqual(['PRECIOUS', 'between']);
    await restore(back.undo);
    expect([readFileSync(doc, 'utf8'), readFileSync(link, 'utf8'), lstatSync(link).isSymbolicLink()]).toEqual(['changed as well', 'a file now', false]);
  });

  it('says so when the folder of the file behind it leads somewhere else now', async () => {
    const { id } = await keep(link);
    mkdirSync(path.join(base, 'elsewhere'));
    rmSync(path.join(job, 'between'));
    const inner = path.join(base, 'inner');
    mkdirSync(inner);
    renameSync(doc, path.join(inner, 'doc'));
    symlinkSync('../inner/doc', path.join(job, 'between'));
    const second = await keep(link);
    renameSync(inner, path.join(base, 'away'));
    symlinkSync('elsewhere', inner);
    const back = await restore(second.id);
    expect(back.notPutBack).toEqual([path.join(inner, 'doc')]);
    expect(readdirSync(path.join(base, 'elsewhere'))).toEqual([]);
    expect(id).not.toBe(second.id);
  });

  it('keeps a link to nothing, or to a folder, as the link it is', async () => {
    rmSync(doc);
    const { files, missed } = await keep(link);
    expect([files, missed]).toEqual([1, []]);
    mkdirSync(doc);
    expect((await keep(link)).files).toBe(1);
  });
});

describe.skipIf(process.platform === 'win32')('a file that is no longer what it was when it was looked at', () => {
  /** Puts something in the place of `z.txt` once the first copy is being written. */
  const swapped = (swap: (at: string) => void, maxMs = 5_000): FolderSnapshots => {
    let done = false;
    return new FolderSnapshots({
      root: store,
      maxMs,
      onWrite: () => {
        if (done) return;
        done = true;
        rmSync(path.join(job, 'z.txt'));
        swap(path.join(job, 'z.txt'));
      },
    });
  };
  beforeEach(() => {
    for (let i = 0; i < 40; i++) put(`a${String(i).padStart(2, '0')}.txt`, `one ${String(i)}`);
    put('z.txt', 'one');
  });

  it('does not wait for a pipe that took its place, and says later that it has no copy', async () => {
    const taken = await take(job, swapped((at) => execFileSync('mkfifo', [at])));
    expect(taken.missed).toEqual(['z.txt']);
    rmSync(path.join(job, 'z.txt'));
    put('z.txt', 'two');
    expect(await restore(taken.id)).toMatchObject({ putBack: 0, notPutBack: ['z.txt'] });
    expect(read('z.txt')).toBe('two');
  });

  it('does not copy what a link in its place leads to', async () => {
    writeFileSync(path.join(base, 'outside'), 'not of this folder');
    const taken = await take(job, swapped((at) => symlinkSync('../outside', at)));
    expect(taken.missed).toEqual(['z.txt']);
  });

  it('copies the new file when an editor put one in its place', async () => {
    const taken = await take(job, swapped((at) => writeFileSync(at, 'two')));
    expect(taken.missed).toEqual([]);
    put('z.txt', 'three');
    await restore(taken.id);
    expect(read('z.txt')).toBe('two');
  });
});

it('forgets old snapshots and what only they held', async () => {
  let now = new Date('2026-12-01T00:00:00Z');
  const dated = new FolderSnapshots({ root: store, now: () => now });
  put('a.txt', 'one');
  put('b.txt', 'stays');
  const first = await take(job, dated);
  now = new Date('2026-12-20T00:00:00Z');
  put('a.txt', 'two');
  const second = await take(job, dated);
  writeFileSync(path.join(store, 'objects', 'left.part'), 'x');
  expect(dated.list(job).map((s) => s.id)).toEqual([second.id, first.id]);
  now = new Date('2026-12-21T00:00:00Z');
  await dated.prune(7 * 24 * 60 * 60_000);
  expect(dated.list(job).map((s) => s.id)).toEqual([second.id]);
  expect(objects()).toHaveLength(2);
  expect(await dated.restore(first.id)).toEqual({ problem: 'gone' });
  put('b.txt', 'changed');
  await restore(second.id);
  expect(read('b.txt')).toBe('stays');
});

it('a snapshot that waits for another does not lose its files when that one fails', async () => {
  put('a.txt', 'one');
  const failing = new FolderSnapshots({
    root: store,
    onWrite: () => {
      throw Object.assign(new Error('no space'), { code: 'EDQUOT' });
    },
  });
  expect(await failing.take(job)).toEqual({ problem: 'disk_full' });
  const [one, two] = await Promise.all([snapshots.take(job), snapshots.take(job)]);
  expect([one, two]).toMatchObject([{ files: 1 }, { files: 1 }]);
  expect(snapshots.list(job)).toHaveLength(2);
});

describe.skipIf(process.platform === 'win32')('on Linux and macOS', () => {
  it('only the person can read the store, and rights come back', async () => {
    put('run.sh', 'x');
    chmodSync(path.join(job, 'run.sh'), 0o755);
    const { id } = await take();
    expect(statSync(store).mode & 0o777).toBe(0o700);
    for (const e of readdirSync(store, { recursive: true, withFileTypes: true })) if (e.isFile()) expect(statSync(path.join(e.parentPath, e.name)).mode & 0o077).toBe(0);
    rmSync(path.join(job, 'run.sh'));
    await restore(id);
    expect(statSync(path.join(job, 'run.sh')).mode & 0o777).toBe(0o755);
  });
});

it('leaves its own store out when the job folder holds it', async () => {
  put('a.txt', 'one');
  const inside = new FolderSnapshots({ root: path.join(job, '.store') });
  await take(job, inside);
  expect(await take(job, inside)).toMatchObject({ files: 1, skipped: ['.store'] });
});

it('knows its own store when the job folder is written another way', async () => {
  put('a.txt', 'one');
  const other = path.join(base, 'other');
  symlinkSync(job, other, 'junction');
  const inside = new FolderSnapshots({ root: path.join(job, '.store') });
  await take(other, inside);
  expect(await take(other, inside)).toMatchObject({ files: 1, skipped: ['.store'] });
});
