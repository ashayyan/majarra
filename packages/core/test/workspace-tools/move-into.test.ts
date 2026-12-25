import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveInto, moveIntoNow } from '../../src/workspace-tools/move-into.js';

const refused = (code: string) => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(path.join(tmpdir(), 'majarra-move-'))));
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }));

describe('moveInto', () => {
  it('moves a file over the one that is there', async () => {
    const [from, to] = [path.join(dir, 'new'), path.join(dir, 'old')];
    await writeFile(from, 'new');
    await writeFile(to, 'old');
    expect(await moveInto(from, to)).toBe(true);
    expect(await readFile(to, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['old']);
  });

  it.each(['EPERM', 'EACCES', 'EBUSY'])('on Windows waits and tries again while another program holds the file (%s)', async (code) => {
    const move = vi.fn().mockRejectedValueOnce(refused(code)).mockRejectedValueOnce(refused(code)).mockResolvedValue(undefined);
    const wait = vi.fn(() => Promise.resolve());
    expect(await moveInto('a', 'b', { platform: 'win32', move, wait })).toBe(true);
    expect(move).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
  });

  it('gives up after about a second with the error itself', async () => {
    const move = vi.fn().mockRejectedValue(refused('EPERM'));
    let waited = 0;
    await expect(moveInto('a', 'b', { platform: 'win32', move, wait: (ms) => Promise.resolve(void (waited += ms)) })).rejects.toMatchObject({ code: 'EPERM' });
    expect(waited).toBe(1000);
  });

  it('does not wait for what waiting cannot help: another error, or another system', async () => {
    const wait = vi.fn(() => Promise.resolve());
    await expect(moveInto('a', 'b', { platform: 'win32', move: vi.fn().mockRejectedValue(refused('ENOENT')), wait })).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(moveInto('a', 'b', { platform: 'linux', move: vi.fn().mockRejectedValue(refused('EPERM')), wait })).rejects.toMatchObject({ code: 'EPERM' });
    expect(wait).not.toHaveBeenCalled();
  });

  it('asks before each new try whether the place is still the one that was allowed', async () => {
    const move = vi.fn().mockRejectedValue(refused('EPERM'));
    const still = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    expect(await moveInto('a', 'b', { platform: 'win32', move, wait: () => Promise.resolve(), still })).toBe(false);
    expect(move).toHaveBeenCalledTimes(2);
  });

  it.skipIf(process.platform !== 'win32')(
    'gets past a real lock on Windows once it is let go',
    async () => {
      const [from, to] = [path.join(dir, 'new'), path.join(dir, 'old')];
      await writeFile(from, 'new');
      await writeFile(to, 'old');
      const holder = spawn(
        'powershell.exe',
        ['-NoProfile', '-Command', "$f=[IO.File]::Open($env:HOLD,'Open','Read','None'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Close()"],
        { env: { ...process.env, HOLD: to }, stdio: ['pipe', 'pipe', 'inherit'] },
      );
      const ended = new Promise((done) => holder.once('close', done));
      await new Promise((held) => holder.stdout.once('data', held));
      // It lets go once the first try was refused, however slow this machine is.
      const wait = vi.fn(async () => {
        holder.stdin.end('\n');
        await ended;
      });
      expect(await moveInto(from, to, { wait })).toBe(true);
      expect(wait).toHaveBeenCalled();
      expect(await readFile(to, 'utf8')).toBe('new');
    },
    30_000,
  );
});

describe('moveIntoNow', () => {
  const held = (times: number, code = 'EPERM') => {
    const move = vi.fn();
    for (let i = 0; i < times; i++) move.mockImplementationOnce(() => { throw refused(code); });
    return move;
  };

  it('moves a file over the one that is there', async () => {
    const [from, to] = [path.join(dir, 'new'), path.join(dir, 'old')];
    await writeFile(from, 'new');
    await writeFile(to, 'old');
    moveIntoNow(from, to);
    expect(await readFile(to, 'utf8')).toBe('new');
    expect(await readdir(dir)).toEqual(['old']);
  });

  it('on Windows tries again, really waiting, while another program holds the file', () => {
    const move = held(2);
    const start = performance.now();
    moveIntoNow('a', 'b', { platform: 'win32', move });
    expect(move).toHaveBeenCalledTimes(3);
    expect(performance.now() - start).toBeGreaterThanOrEqual(35);
  });

  it('gives up after a fifth of a second, and at once for anything waiting cannot help', () => {
    let waited = 0;
    const wait = (ms: number) => void (waited += ms);
    expect(() => moveIntoNow('a', 'b', { platform: 'win32', move: held(9), wait })).toThrow('EPERM');
    expect(waited).toBe(200);
    expect(() => moveIntoNow('a', 'b', { platform: 'win32', move: held(9, 'ENOENT'), wait })).toThrow('ENOENT');
    expect(() => moveIntoNow('a', 'b', { platform: 'linux', move: held(9), wait })).toThrow('EPERM');
    expect(waited).toBe(200);
  });
});
