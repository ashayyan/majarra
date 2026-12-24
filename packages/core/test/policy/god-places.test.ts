/** Where a God mode session works: the folder, the files a command names, and the copies kept first. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Machine } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FolderSnapshots } from '../../src/coding/folder-snapshots.js';
import { MachineExec } from '../../src/machines/machine-exec.js';
import { MachineCopies } from '../../src/machines/system-record.js';
import type { ScriptReader } from '../../src/policy/command-paths.js';
import { createGodPlaces, type GodPlaces, type GodPlacesDeps } from '../../src/policy/god-places.js';
import { onThisComputer } from '../machines/on-this-computer.js';

const SESSION = '11111111-2222-4333-8444-555555555555';
const signal = new AbortController().signal;

describe.skipIf(process.platform === 'win32')('God mode’s places', () => {
  let base: string;
  let job: string;
  let server: Machine;
  let deps: GodPlacesDeps;
  let places: GodPlaces;
  const THERE = { kind: 'machine', machineId: 'server' } as const;

  beforeEach(() => {
    base = realpathSync(mkdtempSync(path.join(tmpdir(), 'majarra-places-')));
    const home = path.join(base, 'home');
    job = path.join(base, "job's $x");
    for (const dir of [home, job, path.join(base, 'out', 'deep'), path.join(base, 'etc')]) mkdirSync(dir, { recursive: true });
    server = { id: 'server', name: 'x', createdAt: '2026-12-24T00:00:00.000Z', kind: 'ssh', host: 'example.com', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: job };
    const exec = new MachineExec({ machine: () => server, spawn: onThisComputer({ ...process.env, HOME: home }) });
    deps = {
      folderOf: () => job,
      home,
      temp: ['/tmp'],
      ownFolders: ['/opt/majarra'],
      snapshots: new FolderSnapshots({ root: path.join(base, 'store') }),
      settingsFolder: path.join(base, 'settings'),
      machines: { get: (id) => (id === 'server' ? server : undefined) },
      exec,
      machineCopies: new MachineCopies({ exec, etc: path.join(base, 'etc') }),
    };
    places = createGodPlaces(deps);
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  const readers = async (): Promise<[string, ScriptReader][]> => {
    const [here, there] = [await places.of('t', { kind: 'pc' }), await places.of('t', THERE)];
    if (here === null || there === null) throw new Error('no place');
    return [['this PC', here.reader], ['a server', there.reader]];
  };

  it('says where the chat works', async () => {
    expect((await places.of('t', { kind: 'pc' }))?.place).toEqual({ kind: 'pc', shell: 'posix', home: deps.home, folder: job, temp: ['/tmp'], ownApp: ['/opt/majarra', 'majarra', String(process.pid)] });
    expect((await places.of('t', THERE))?.place).toEqual({ kind: 'server', shell: 'posix', home: deps.home, folder: job, temp: ['/tmp', '/var/tmp'], ownApp: [] });
  });

  it('knows no place without a folder, for a computer that is gone, or that runs no programs', async () => {
    expect(await createGodPlaces({ ...deps, folderOf: () => undefined }).of('t', { kind: 'pc' })).toBeNull();
    expect(await places.of('t', { kind: 'machine', machineId: 'gone' })).toBeNull();
    server = { ...server, os: 'windows' } as Machine;
    expect(await places.of('t', THERE)).toBeNull();
  });

  it('reads a script, and says why it does not read another', async () => {
    writeFileSync(path.join(job, 'a.sh'), 'echo "héllo"\n\n');
    writeFileSync(path.join(job, 'b.bin'), Buffer.from([1, 0, 2]));
    writeFileSync(path.join(job, 'big.sh'), '');
    truncateSync(path.join(job, 'big.sh'), 256 * 1024 + 1);
    const hashes = new Set<string>();
    for (const [name, reader] of await readers()) {
      const text = await reader.read(path.join(job, 'a.sh'));
      expect(text, name).toMatchObject({ text: 'echo "héllo"\n\n' });
      if ('hash' in text) hashes.add(text.hash);
      expect(await reader.read(path.join(job, 'b.bin')), name).toEqual({ problem: 'binary' });
      expect(await reader.read(path.join(job, 'big.sh')), name).toEqual({ problem: 'too_big' });
      expect(await reader.read(path.join(job, 'none.sh')), name).toEqual({ problem: 'missing' });
      expect(await reader.read(job), name).toEqual({ problem: 'missing' });
    }
    expect(hashes.size).toBe(1);
  });

  it('follows a link before the .. after it, and a link to what is not there yet', async () => {
    symlinkSync(path.join(base, 'out', 'deep'), path.join(job, 'link'));
    symlinkSync(path.join(base, 'out', 'new.txt'), path.join(job, 'dangling'));
    symlinkSync(path.join(job, 'loop'), path.join(job, 'loop'));
    for (const [name, reader] of await readers()) {
      expect(await reader.real(path.join(job, 'link')), name).toBe(path.join(base, 'out', 'deep'));
      expect(await reader.real(`${job}/link/../x`), name).toBe(path.join(base, 'out', 'x'));
      expect(await reader.real(path.join(job, 'dangling')), name).toBe(path.join(base, 'out', 'new.txt'));
      expect(await reader.real(`${job}/not/there/../a`), name).toBe(path.join(job, 'not', 'a'));
      expect(await reader.real('/../..'), name).toBe('/');
      expect(await reader.real(path.join(job, 'loop')), name).toBeNull();
      expect(await reader.real('a/b'), name).toBeNull();
    }
  });

  it('keeps the folder and a file outside it, on both, and says where', async () => {
    const outside = path.join(base, 'out', 'a.txt');
    writeFileSync(path.join(job, 'a'), '1');
    writeFileSync(outside, '2');
    for (const target of [{ kind: 'pc' } as const, THERE]) {
      const at = await places.of('t', target);
      if (at === null) throw new Error('no place');
      const refs = await places.copy(SESSION, target, at.place, [{ of: 'folder', paths: [job] }, { of: 'file', paths: [outside, path.join(base, 'not-there')] }], signal);
      expect(refs?.map((r) => [r.of, r.path]), target.kind).toEqual([['folder', job], ['file', outside]]);
      expect(refs?.every((r) => r.kept !== ''), target.kind).toBe(true);
    }
    expect(existsSync(path.join(base, 'store'))).toBe(true);
    expect(readFileSync(outside, 'utf8')).toBe('2');
  });

  it('gives nothing when a copy cannot be made or the session ended', async () => {
    const at = await places.of('t', { kind: 'pc' });
    if (at === null) throw new Error('no place');
    const failing = createGodPlaces({ ...deps, snapshots: { take: () => Promise.resolve({ problem: 'disk_full' as const }), takeFile: () => Promise.reject(new Error('x')) } });
    expect(await failing.copy(SESSION, { kind: 'pc' }, at.place, [{ of: 'folder', paths: [job] }], signal)).toBeNull();
    expect(await failing.copy(SESSION, { kind: 'pc' }, at.place, [{ of: 'file', paths: [job] }], signal)).toBeNull();
    expect(await places.copy(SESSION, { kind: 'pc' }, at.place, [{ of: 'folder', paths: [job] }], AbortSignal.abort())).toBeNull();
  });
});
