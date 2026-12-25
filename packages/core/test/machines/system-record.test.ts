import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Machine } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MachineExec } from '../../src/machines/machine-exec.js';
import { MachineCopies, exportRegistryKeys, pruneRegistryKeys, type MachineCopy } from '../../src/machines/system-record.js';
import { onThisComputer } from './on-this-computer.js';

const SESSION = '11111111-2222-4333-8444-555555555555';

describe.skipIf(process.platform === 'win32')('copies kept on a machine', () => {
  let base: string;
  let home: string;
  let job: string;
  let etc: string;
  let copies: MachineCopies;
  beforeEach(() => {
    base = realpathSync(mkdtempSync(path.join(tmpdir(), 'majarra-record-')));
    home = path.join(base, 'home');
    job = path.join(base, "job's $x");
    etc = path.join(base, 'etc');
    for (const dir of [home, job, etc]) mkdirSync(dir);
    const machine: Machine = { id: 'server', name: 'x', createdAt: '2026-12-24T00:00:00.000Z', kind: 'ssh', host: 'example.com', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: '/' };
    copies = new MachineCopies({ exec: new MachineExec({ machine: () => machine, spawn: onThisComputer({ ...process.env, HOME: home }) }), etc });
  });
  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
  });
  const put = (name: string, text: string): void => {
    mkdirSync(path.dirname(path.join(job, name)), { recursive: true });
    writeFileSync(path.join(job, name), text);
  };
  const read = (name: string): string => readFileSync(path.join(job, name), 'utf8');
  const kept = async (copy: Promise<MachineCopy | { problem: string } | null>): Promise<MachineCopy> => {
    const got = await copy;
    if (got === null || 'problem' in got) throw new Error(got?.problem ?? 'nothing');
    return got;
  };
  const inside = (file: string): string[] => execFileSync('tar', ['--quoting-style=literal', '-tzf', file], { encoding: 'utf8' }).split('\n').filter((l) => l !== '');
  const dir = (): string => path.join(home, '.majarra', 'god', SESSION);

  it('packs the folder there, for that person only, and puts it back', async () => {
    put('a [1].txt', 'one');
    put("b/it's $HOME.txt", 'one');
    put('b/é.txt', 'one');
    put('b/dev\\x2d1.txt', 'one');
    put('.git/HEAD', 'ref: refs/heads/main');
    symlinkSync('/etc', path.join(job, 'link'));
    const copy = await kept(copies.folder('server', SESSION, job));
    expect(copy).toMatchObject({ of: 'folder', path: job, kept: path.join(dir(), '1.tgz'), files: 6, skipped: [] });
    expect([statSync(copy.kept).mode & 0o777, statSync(dir()).mode & 0o777]).toEqual([0o600, 0o700]);

    rmSync(path.join(job, 'b'), { recursive: true });
    put('a [1].txt', 'two');
    put('later.txt', 'new');
    const back = await copies.restore('server', SESSION, copy);
    expect(back).toMatchObject({ putBack: 4, keptNewer: ['later.txt'], undo: { of: 'folder', kept: path.join(dir(), '2.tgz') } });
    expect([read('a [1].txt'), read("b/it's $HOME.txt"), read('b/é.txt'), read('b/dev\\x2d1.txt'), read('later.txt')]).toEqual(['one', 'one', 'one', 'one', 'new']);
    if ('problem' in back || back.undo === null) throw new Error('no undo');

    await copies.restore('server', SESSION, back.undo);
    expect([read('a [1].txt'), existsSync(path.join(job, 'b', 'é.txt'))]).toEqual(['two', true]);
  });

  it('puts back a file whose time was set back', async () => {
    put('a.txt', 'one');
    const copy = await kept(copies.folder('server', SESSION, job));
    put('a.txt', 'two');
    utimesSync(path.join(job, 'a.txt'), new Date(0), new Date(0));
    await copies.restore('server', SESSION, copy);
    expect(read('a.txt')).toBe('one');
  });

  it('puts back a folder that is gone, and never writes through a link made later', async () => {
    put('src/a.txt', 'one');
    const copy = await kept(copies.folder('server', SESSION, job));
    rmSync(job, { recursive: true });
    expect(await copies.restore('server', SESSION, copy)).toMatchObject({ putBack: 1, keptNewer: [] });
    expect(read('src/a.txt')).toBe('one');

    const outside = path.join(base, 'outside');
    mkdirSync(outside);
    rmSync(path.join(job, 'src'), { recursive: true });
    symlinkSync(outside, path.join(job, 'src'));
    expect(await copies.restore('server', SESSION, copy)).toMatchObject({ keptNewer: ['src.newer'] });
    expect([readdirSync(outside), read('src/a.txt')]).toEqual([[], 'one']);

    renameSync(job, path.join(base, 'moved'));
    symlinkSync(outside, job);
    expect(await copies.restore('server', SESSION, copy)).toEqual({ problem: 'moved' });
    expect(readdirSync(outside)).toEqual([]);
  });

  it('leaves out what a command builds again, and names it', async () => {
    put('app/package.json', '{}');
    put('app/node_modules/x/a.js', 'x');
    put('rust/Cargo.toml', 'x');
    put('rust/target/x', 'x');
    put('sales/target/x', 'x');
    put('.git/refs/heads/node_modules/x', 'x');
    const copy = await kept(copies.folder('server', SESSION, job));
    expect([...copy.skipped].sort()).toEqual(['app/node_modules', 'rust/target']);
    expect(inside(copy.kept).filter((l) => l.endsWith('/x')).sort()).toEqual(['./.git/refs/heads/node_modules/x', './sales/target/x']);
    expect(await copies.restore('server', SESSION, copy)).toMatchObject({ keptNewer: [] });
  });

  it('a folder that is too big, or a full disk, gives a problem and leaves nothing half done', async () => {
    put('a.bin', 'x'.repeat(300_000));
    const small = (limits: object) => new MachineCopies({ exec: new MachineExec({ machine: () => ({ id: 's', name: 'x', createdAt: '', kind: 'docker', container: 'c', context: null, workdir: '/' }), spawn: onThisComputer({ ...process.env, HOME: home }) }), etc, ...limits });
    expect(await small({ maxBytes: 100_000 }).folder('server', SESSION, job)).toEqual({ problem: 'too_big' });
    expect(await small({ maxFiles: 0 }).folder('server', SESSION, job)).toEqual({ problem: 'too_big' });
    expect(await small({ spareBytes: 1e15 }).folder('server', SESSION, job)).toEqual({ problem: 'disk_full' });
    expect(await small({ maxMs: 1 }).folder('server', SESSION, job)).toEqual({ problem: 'timeout' });
    await kept(copies.folder('server', SESSION, job));
    expect(readdirSync(dir())).toEqual(['1.tgz']);
  });

  it('keeps the file behind a link too, and puts it back', async () => {
    const doc = path.join(base, 'my doc');
    writeFileSync(doc, 'PRECIOUS');
    symlinkSync('../my doc', path.join(job, 'between'));
    symlinkSync('between', path.join(job, 'l'));
    const copy = await kept(copies.file('server', SESSION, path.join(job, 'l')));
    expect(copy).toMatchObject({ path: path.join(job, 'l'), files: 2 });

    writeFileSync(path.join(job, 'l'), 'overwritten');
    const back = await copies.restore('server', SESSION, copy);
    expect(back).toMatchObject({ putBack: 1, notPutBack: [] });
    expect([readFileSync(doc, 'utf8'), readlinkSync(path.join(job, 'l'))]).toEqual(['PRECIOUS', 'between']);

    rmSync(path.join(job, 'l'));
    put('l', 'a file now');
    writeFileSync(doc, 'changed as well');
    const again = await copies.restore('server', SESSION, copy);
    expect(again).toMatchObject({ putBack: 2, notPutBack: [] });
    expect([readFileSync(doc, 'utf8'), readlinkSync(path.join(job, 'l'))]).toEqual(['PRECIOUS', 'between']);
    if ('problem' in again || again.undo === null) throw new Error('no undo');
    await copies.restore('server', SESSION, again.undo);
    expect([readFileSync(doc, 'utf8'), read('l')]).toEqual(['changed as well', 'a file now']);
  });

  it('keeps a folder outside the job folder in one piece', async () => {
    mkdirSync(path.join(etc, 'app'));
    writeFileSync(path.join(etc, 'app', 'a.conf'), 'one');
    writeFileSync(path.join(etc, 'app', 'b.conf'), 'one');
    const copy = await kept(copies.file('server', SESSION, path.join(etc, 'app')));
    rmSync(path.join(etc, 'app'), { recursive: true });
    expect(await copies.restore('server', SESSION, copy)).toMatchObject({ putBack: 2 });
    expect(readFileSync(path.join(etc, 'app', 'b.conf'), 'utf8')).toBe('one');
  });

  it('names the file when a folder has its place', async () => {
    const file = path.join(etc, 'app.conf');
    writeFileSync(file, 'one');
    const copy = await kept(copies.file('server', SESSION, file));
    rmSync(file);
    mkdirSync(file);
    expect(await copies.restore('server', SESSION, copy)).toMatchObject({ putBack: 0, notPutBack: [file] });
  });

  it('counts what it put back, and names what it could not', async () => {
    const file = path.join(etc, 'app.conf');
    writeFileSync(file, 'one');
    const copy = await kept(copies.file('server', SESSION, file));
    expect(await copies.restore('server', SESSION, copy)).toMatchObject({ putBack: 0, notPutBack: [] });
    writeFileSync(copy.kept, 'damaged');
    writeFileSync(file, 'two');
    expect(await copies.restore('server', SESSION, copy)).toHaveProperty('problem');
    expect(readFileSync(file, 'utf8')).toBe('two');
  });

  it('keeps one file outside the folder, and nothing for one that is not there', async () => {
    const file = path.join(etc, 'my app.conf');
    expect(await copies.file('server', SESSION, file)).toBeNull();
    writeFileSync(file, 'one');
    chmodSync(file, 0o640);
    const copy = await kept(copies.file('server', SESSION, file));
    writeFileSync(file, 'two');
    chmodSync(file, 0o666);
    expect(await copies.restore('server', SESSION, copy)).toMatchObject({ putBack: 1, keptNewer: [], undo: { of: 'file' } });
    expect([readFileSync(file, 'utf8'), statSync(file).mode & 0o777]).toEqual(['one', 0o640]);
    rmSync(file);
    expect(await copies.restore('server', SESSION, copy)).toMatchObject({ putBack: 1, undo: null });
    expect(readFileSync(file, 'utf8')).toBe('one');
  });

  it('the server record leaves out shadow and keys', async () => {
    const files: Record<string, string> = {
      'nginx/nginx.conf': 'keep',
      'systemd/dev\\x2d1.device': 'keep',
      passwd: 'keep',
      'ssl/certs/site.pem': '-----BEGIN CERTIFICATE-----',
      shadow: 'no',
      'shadow-': 'no',
      gshadow: 'no',
      sudoers: 'no',
      'sudoers.d/me': 'no',
      'ssh/sshd_config': 'keep',
      'ssh/ssh_host_ed25519_key': '-----BEGIN OPENSSH PRIVATE KEY-----',
      'ssl/private/site.pem': 'no',
      'app/site.key': 'no',
      'app/plain name.txt': 'a\n-----BEGIN RSA PRIVATE KEY-----',
      'letsencrypt/live/x/fullchain.pem': 'no',
      'wireguard/wg0.conf': 'no',
      'krb5.keytab': 'no',
      'security/opasswd': 'no',
      'NetworkManager/system-connections/home': 'no',
      'mysql/debian.cnf': 'no',
      'app/.env': 'no',
    };
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(etc, name)), { recursive: true });
      writeFileSync(path.join(etc, name), text);
    }
    const record = await kept(copies.system('server', SESSION));
    expect(record).toMatchObject({ of: 'system', path: etc, kept: path.join(dir(), 'system.tgz') });
    const names = inside(record.kept);
    const packed = names.filter((l) => l.startsWith('etc/') && !l.endsWith('/')).map((l) => l.slice(4));
    expect(packed.sort()).toEqual(Object.keys(files).filter((f) => files[f] === 'keep' || f === 'ssl/certs/site.pem').sort());
    expect(names).toEqual(expect.arrayContaining(['record/packages', 'record/units', 'record/crontab', 'record/users', 'record/firewall']));
    expect(statSync(record.kept).mode & 0o777).toBe(0o600);

    // Once for a session.
    writeFileSync(path.join(etc, 'nginx/nginx.conf'), 'changed');
    const before = readFileSync(record.kept);
    expect(await copies.system('server', SESSION)).toEqual(record);
    expect(readFileSync(record.kept).equals(before)).toBe(true);
    expect(readdirSync(dir())).toEqual(['system.tgz']);
    // A record is to read, not to put back in one go.
    expect(await copies.restore('server', SESSION, record)).toEqual({ problem: 'gone' });
  });

  it('forgets the copies of old sessions, and only those', async () => {
    put('a.txt', 'one');
    const copy = await kept(copies.folder('server', SESSION, job));
    const other = '99999999-2222-4333-8444-555555555555';
    const fresh = await kept(copies.folder('server', other, job));
    const old = new Date(Date.now() - 8 * 24 * 60 * 60_000);
    utimesSync(copy.kept, old, old);
    await copies.prune('server', 7 * 24 * 60 * 60_000);
    expect([existsSync(dir()), existsSync(fresh.kept)]).toEqual([false, true]);
    expect(await copies.restore('server', SESSION, copy)).toEqual({ problem: 'gone' });
  });

  it('takes no path or session that could mean something else', async () => {
    await expect(copies.folder('server', '../x', job)).rejects.toThrow();
    await expect(copies.folder('server', SESSION, 'relative')).rejects.toThrow();
    const copy = { of: 'folder', path: job, kept: '/etc/passwd', files: 1, bytes: 1, skipped: [] } as const;
    expect(await copies.restore('server', SESSION, copy)).toEqual({ problem: 'gone' });
  });
});

it("copies the person's registry keys on this PC to files", async () => {
  const calls: string[][] = [];
  const run = (program: string, args: readonly string[]): Promise<number | null> => {
    calls.push([program, ...args]);
    return Promise.resolve(args[1] === 'hkcu\\software\\none' ? 1 : 0);
  };
  const root = mkdtempSync(path.join(tmpdir(), 'majarra-reg-'));
  try {
    const got = await exportRegistryKeys(['hkcu\\environment', 'hkcu\\software\\none', 'hklm\\sam', 'hkcu\\a" & del x'], path.join(root, 'keys'), run);
    expect(calls).toEqual([
      ['reg.exe', 'export', 'hkcu\\environment', path.join(root, 'keys', '1.reg'), '/y'],
      ['reg.exe', 'export', 'hkcu\\software\\none', path.join(root, 'keys', '2.reg'), '/y'],
      ['reg.exe', 'export', 'hkcu\\a" & del x', path.join(root, 'keys', '4.reg'), '/y'],
    ]);
    expect(got).toEqual([
      { key: 'hkcu\\environment', kept: path.join(root, 'keys', '1.reg') },
      { key: 'hkcu\\a" & del x', kept: path.join(root, 'keys', '4.reg') },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it('deletes kept settings after their time, and the folder of a session with none left', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'majarra-reg-'));
  try {
    const DAY = 86_400_000;
    const now = Date.now();
    const keep = (session: string, step: string, days: number): void => {
      const dir = path.join(root, session, step);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, '1.reg'), 'x');
      utimesSync(dir, new Date(now - days * DAY), new Date(now - days * DAY));
    };
    keep('old', 'a', 8);
    keep('old', 'b', 9);
    keep('mixed', 'a', 8);
    keep('mixed', 'b', 6);
    writeFileSync(path.join(root, 'note.txt'), 'not ours');
    await pruneRegistryKeys(root, 7 * DAY, now);
    expect(readdirSync(root).toSorted()).toEqual(['mixed', 'note.txt']);
    expect(readdirSync(path.join(root, 'mixed'))).toEqual(['b']);
    await expect(pruneRegistryKeys(path.join(root, 'none'), 7 * DAY, now)).resolves.toBeUndefined();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
