import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPathGuard, floorFor, type PathGuard, type PlacedPath } from '../../src/index.js';

const onWindows = process.platform === 'win32';
/** Windows lets anyone make a folder junction; a folder symlink needs a right most accounts lack. */
const linkFolder = (target: string, at: string) => symlink(target, at, onWindows ? 'junction' : 'dir');

let base: string;
let root: string;
let outside: string;
let guard: PathGuard;

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'majarra-guard-')));
  root = path.join(base, 'work');
  outside = path.join(base, 'outside');
  await mkdir(path.join(root, 'sub'), { recursive: true });
  await mkdir(outside);
  await writeFile(path.join(root, 'a.txt'), 'a');
  await writeFile(path.join(outside, 'id_rsa'), 'key');
  guard = createPathGuard(root);
});
afterEach(() => rm(base, { recursive: true, force: true }));

async function placed(g: PathGuard, asked: string): Promise<PlacedPath> {
  const out = await g.place(asked);
  if (!out.ok) throw new Error(`${asked} was not placed: ${out.problem}`);
  return out.path;
}

describe('where a path really leads', () => {
  it('a path with .. that leaves the folder is reported outside', async () => {
    expect(await placed(guard, '../outside/id_rsa')).toEqual({ real: path.join(outside, 'id_rsa'), shown: path.join(outside, 'id_rsa'), inside: false, exists: true });
    expect((await placed(guard, '../work-2/x')).inside).toBe(false);
  });

  it('a path with .. that stays inside is inside', async () => {
    expect(await placed(guard, 'sub/../a.txt')).toEqual({ real: path.join(root, 'a.txt'), shown: 'a.txt', inside: true, exists: true });
  });

  it('a name that only starts with two dots is inside', async () => {
    expect((await placed(guard, '..notes')).inside).toBe(true);
  });

  it('an absolute path elsewhere is outside', async () => {
    expect((await placed(guard, outside)).inside).toBe(false);
  });

  it('a relative path starts at the folder', async () => {
    expect(await placed(guard, 'sub/new/deep.txt')).toEqual({
      real: path.join(root, 'sub', 'new', 'deep.txt'),
      shown: path.join('sub', 'new', 'deep.txt'),
      inside: true,
      exists: false,
    });
    expect(await placed(guard, '.')).toEqual({ real: root, shown: '.', inside: true, exists: true });
  });

  it.skipIf(onWindows)('a file link to a file outside shows the real file and is outside', async () => {
    await symlink(path.join(outside, 'id_rsa'), path.join(root, 'notes.txt'));
    const place = await placed(guard, 'notes.txt');
    expect(place).toMatchObject({ real: path.join(outside, 'id_rsa'), shown: path.join(outside, 'id_rsa'), inside: false });
    expect(floorFor({ tool: 'Read', engineRisk: 'low', input: { file_path: place.real } }, [root])).toBe('credential');
  });

  it('a folder link is followed for a file that does not exist yet', async () => {
    await linkFolder(outside, path.join(root, 'out'));
    expect(await placed(guard, 'out/new/x.txt')).toMatchObject({ real: path.join(outside, 'new', 'x.txt'), inside: false, exists: false });
  });

  it.skipIf(onWindows)('a link to a file that is not there yet leads to where a write would land', async () => {
    await symlink('../outside/later.txt', path.join(root, 'later.txt'));
    expect(await placed(guard, 'later.txt')).toMatchObject({ real: path.join(outside, 'later.txt'), inside: false, exists: false });
  });

  it.skipIf(onWindows)('a chain of links that loops is unreadable, not a hang', async () => {
    await symlink('two', path.join(root, 'one'));
    await symlink('one', path.join(root, 'two'));
    expect(await guard.place('one')).toEqual({ ok: false, problem: 'unreadable' });
    expect(await guard.place('one/x.txt')).toEqual({ ok: false, problem: 'unreadable' });
  });

  it('a root that is itself a link still counts its own files as inside', async () => {
    const link = path.join(base, 'profile');
    await linkFolder(root, link);
    const linked = createPathGuard(link);
    expect(await placed(linked, 'a.txt')).toEqual({ real: path.join(link, 'a.txt'), shown: 'a.txt', inside: true, exists: true });
    expect(await placed(linked, path.join(root, 'a.txt'))).toMatchObject({ real: path.join(link, 'a.txt'), inside: true });
    expect((await placed(linked, '../outside/id_rsa')).inside).toBe(false);
  });

  it('a NUL is a bad name', async () => {
    expect(await guard.place('a\0.txt')).toEqual({ ok: false, problem: 'bad_name' });
  });
});

describe('checking again just before use', () => {
  it('a link swapped after placing makes still() false', async () => {
    const file = await placed(guard, 'sub/new.txt');
    expect(await guard.still(file)).toBe(true);
    await rm(path.join(root, 'sub'), { recursive: true });
    await linkFolder(outside, path.join(root, 'sub'));
    expect(await guard.still(file)).toBe(false);
  });

  it('a folder link swapped for another keeps the place that was shown', async () => {
    await linkFolder(outside, path.join(root, 'out'));
    const file = await placed(guard, 'out/id_rsa');
    await rm(path.join(root, 'out'), { recursive: true });
    await linkFolder(path.join(root, 'sub'), path.join(root, 'out'));
    expect(file.real).toBe(path.join(outside, 'id_rsa'));
    expect(await guard.still(file)).toBe(true);
  });

  it('a root link that now points elsewhere makes still() false', async () => {
    const link = path.join(base, 'profile');
    await linkFolder(root, link);
    const linked = createPathGuard(link);
    const file = await placed(linked, 'a.txt');
    await rm(link, { recursive: true });
    await linkFolder(outside, link);
    expect(await linked.still(file)).toBe(false);
  });
});

describe('names Windows reads another way', () => {
  const real = new Map([
    ['c:\\work', 'C:\\work'],
    ['c:\\work\\env~1', 'C:\\work\\.env'],
    ['c:\\work\\share', '\\\\server\\data'],
  ]);
  const windows = createPathGuard('C:\\work', {
    platform: 'win32',
    realpath: (p) => {
      const found = real.get(p.toLowerCase());
      return found === undefined ? Promise.reject(Object.assign(new Error('no'), { code: 'ENOENT' })) : Promise.resolve(found);
    },
  });

  it.each([
    '.env::$DATA',
    'notes.txt:hidden',
    '.env.',
    '.env ',
    'sub.\\a.txt',
    'C:x',
    'C:',
    'CON',
    'nul.txt',
    'sub/Com1.log',
    'LPT¹',
    'CON .txt',
    '\\\\?\\C:\\work\\a.txt',
    '\\\\.\\PhysicalDrive0',
    '//?/C:/work/a.txt',
    '\\??\\C:\\work\\a.txt',
    '.en?',
  ])('%s is a bad name', async (asked) => {
    expect(await windows.place(asked)).toEqual({ ok: false, problem: 'bad_name' });
  });

  it('a share on the network is refused, also behind a link', async () => {
    expect(await windows.place('\\\\server\\share\\a.txt')).toEqual({ ok: false, problem: 'network_path' });
    expect(await windows.place('//server/share/a.txt')).toEqual({ ok: false, problem: 'network_path' });
    expect(await windows.place('share\\a.txt')).toEqual({ ok: false, problem: 'network_path' });
  });

  it('a folder kept in WSL still counts its own files as inside', async () => {
    const share = '\\\\wsl$\\Ubuntu\\home\\me';
    const wsl = createPathGuard(share, {
      platform: 'win32',
      realpath: (p) => (p === share ? Promise.resolve(p) : Promise.reject(Object.assign(new Error('no'), { code: 'ENOENT' }))),
    });
    expect(await placed(wsl, 'a.txt')).toMatchObject({ real: `${share}\\a.txt`, inside: true });
    expect(await placed(wsl, `${share}\\a.txt`)).toMatchObject({ inside: true });
    expect(await wsl.place('\\\\wsl$\\Debian\\home')).toEqual({ ok: false, problem: 'network_path' });
  });

  it('a short name resolves to the long one, so floorFor sees .env', async () => {
    const place = await placed(windows, 'ENV~1');
    expect(place).toMatchObject({ real: 'C:\\work\\.env', shown: '.env', inside: true });
    expect(floorFor({ tool: 'Read', engineRisk: 'low', input: { file_path: place.real } }, ['C:\\work'])).toBe('credential');
  });

  it('an ordinary name, a drive path and a rooted path are placed', async () => {
    expect(await placed(windows, 'Console/com10.txt')).toMatchObject({ real: 'C:\\work\\Console\\com10.txt', inside: true });
    expect(await placed(windows, 'c:/WORK/b.txt')).toMatchObject({ real: 'C:\\work\\b.txt', inside: true });
  });
});

describe.runIf(onWindows)('on a real Windows disk', () => {
  it('a stream, a device and a trailing dot are bad names', async () => {
    for (const asked of ['a.txt::$DATA', 'NUL', 'a.txt.']) expect(await guard.place(asked)).toEqual({ ok: false, problem: 'bad_name' });
  });

  it('a short name leads to the long one', async () => {
    const long = path.join(root, 'a long file name.credentials');
    await writeFile(long, 'x');
    const short = spawnSync('cmd.exe', ['/d', '/c', `for %I in ("${long}") do @echo %~sI`], { encoding: 'utf8', windowsVerbatimArguments: true }).stdout.trim();
    expect((await placed(guard, short)).real.toLowerCase()).toBe(long.toLowerCase());
  });
});
