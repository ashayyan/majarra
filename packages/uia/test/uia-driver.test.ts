/**
 * P4-B1: the Windows driver's Node side, with a stand-in for the PowerShell helper. The helper
 * itself runs against real windows in live.test.ts, on Windows only.
 */
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { PcDriverError, type PcApp } from '@majarra/core';
import { describe, expect, it, vi } from 'vitest';
import { CSHARP_SOURCE, helperScript } from '../src/driver-source.js';
import { decodeResponse, encodeRequest, parseForeground, parsePoint, parseShot, UiaDriver, type HelperProcess } from '../src/uia-driver.js';
import * as uia from '../src/index.js';

const b64 = (t: string): string => Buffer.from(t, 'utf8').toString('base64');
const unb64 = (t: string): string => Buffer.from(t, 'base64').toString('utf8');

type Answer = { ok: boolean; text: string } | 'hang';

/** A pretend helper: answers each request with `answer(op, args)`, after saying ready. */
class FakeHelper extends EventEmitter implements HelperProcess {
  readonly stdout = new PassThrough();
  readonly stdin: Writable;
  readonly requests: { op: string; args: string[] }[] = [];
  killed = false;

  constructor(answer: (op: string, args: string[]) => Answer, ready = true) {
    super();
    this.stdin = new Writable({
      write: (chunk: Buffer, _enc, done) => {
        for (const line of chunk.toString('utf8').split('\n').filter(Boolean)) {
          const [id, op, ...args] = line.split(' ');
          const request = { op: unb64(op ?? ''), args: args.map(unb64) };
          this.requests.push(request);
          const a = answer(request.op, request.args);
          if (a !== 'hang') this.stdout.write(`${String(id)} ${a.ok ? 'ok' : 'err'} ${b64(a.text)}\n`);
        }
        done();
      },
    });
    if (ready) setImmediate(() => this.stdout.write('ready\r\n'));
  }

  kill(): boolean {
    this.killed = true;
    setImmediate(() => this.emit('exit'));
    return true;
  }
}

const NOTEPAD: PcApp = { id: '123:45', exe: 'notepad.exe', title: 'Untitled - Notepad' };

async function setup(answer: (op: string, args: string[]) => Answer = () => ({ ok: true, text: '' }), opts: { ready?: boolean; requestMs?: number; startMs?: number } = {}) {
  const scriptDir = await mkdtemp(join(tmpdir(), 'majarra-uia-'));
  const spawned: { file: string; args: readonly string[]; helper: FakeHelper }[] = [];
  const driver = new UiaDriver({
    scriptDir,
    systemRoot: 'C:\\Windows',
    ...(opts.requestMs !== undefined && { requestMs: opts.requestMs }),
    ...(opts.startMs !== undefined && { startMs: opts.startMs }),
    spawn: (file, args) => {
      const helper = new FakeHelper(answer, opts.ready ?? true);
      spawned.push({ file, args, helper });
      return helper;
    },
  });
  return { driver, spawned, scriptDir };
}

const signal = (): AbortSignal => new AbortController().signal;

describe('protocol', () => {
  it('sends every field as base64, so the pipes carry only ASCII', () => {
    const line = encodeRequest(7, 'type', ['1:2', 'مرحبا من مجرة']);
    expect(line).toMatch(/^[\x20-\x7e]+$/);
    const [id, op, target, text] = line.split(' ');
    expect([id, unb64(op ?? ''), unb64(target ?? ''), unb64(text ?? '')]).toEqual(['7', 'type', '1:2', 'مرحبا من مجرة']);
  });

  it('reads answers and ignores anything else', () => {
    expect(decodeResponse(`3 ok ${b64('مرحبا')}\r`)).toEqual({ id: 3, ok: true, text: 'مرحبا' });
    expect(decodeResponse(`4 err ${b64('No.')}`)).toEqual({ id: 4, ok: false, text: 'No.' });
    expect(decodeResponse('4 ok ')).toEqual({ id: 4, ok: true, text: '' });
    expect(decodeResponse('WARNING: something')).toBeNull();
    expect(decodeResponse('x ok aGk=')).toBeNull();
  });

  it('reads the app in front, with the window it vouches for', () => {
    expect(parseForeground('132842:9876\tnotepad.exe\tUntitled - Notepad')).toEqual({ id: '132842:9876', exe: 'notepad.exe', title: 'Untitled - Notepad' });
    expect(parseForeground('')).toBeNull();
    expect(parseForeground('nope\tnotepad.exe\tx')).toBeNull();
    expect(parseForeground('1:2\t\tx')).toBeNull();
  });
});

describe('the helper script', () => {
  it('compiles the C# helper and answers one line at a time', () => {
    const script = helperScript();
    expect(script).toContain("$source = @'");
    expect(script).toContain('Add-Type -TypeDefinition $source');
    expect(script).toContain('[Majarra.Pc.Driver]::Handle($line)');
    // A line starting with '@ would end the here-string early.
    expect(CSHARP_SOURCE.split('\n').some((l) => l.startsWith("'@"))).toBe(false);
  });

  it('uses native COM UI Automation, not the managed client T2 ruled out', () => {
    expect(CSHARP_SOURCE).toContain('ff48dba4-60ef-4201-aa87-54103eef594e');
    expect(CSHARP_SOURCE).not.toContain('System.Windows.Automation');
  });

  it('never reads a password field’s value, and never presses the Windows key', () => {
    expect(CSHARP_SOURCE).toContain('its value is not read');
    expect(CSHARP_SOURCE).toMatch(/v == 0x5B \|\| v == 0x5C/);
  });
});

describe('UiaDriver', () => {
  it('starts Windows PowerShell by its full path on a script in Majarra’s own folder', async () => {
    const { driver, spawned, scriptDir } = await setup(() => ({ ok: true, text: '1:2\tnotepad.exe\tNotes' }));
    expect(await driver.foreground()).toEqual({ id: '1:2', exe: 'notepad.exe', title: 'Notes' });
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.file).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    expect(spawned[0]?.args).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(scriptDir, 'majarra-pc.ps1')]);
    expect(await readFile(join(scriptDir, 'majarra-pc.ps1'), 'utf8')).toBe(helperScript());
  });

  it('keeps one helper for many actions, and names the checked window in each', async () => {
    const { driver, spawned } = await setup((op) => ({ ok: true, text: op === 'pw' ? '0' : op === 'look' ? 'Window "Notes"' : '' }));
    expect(await driver.passwordFocused(NOTEPAD, signal())).toBe(false);
    expect(await driver.look(NOTEPAD, signal())).toBe('Window "Notes"');
    await driver.click(NOTEPAD, 10, 20, signal());
    await driver.type(NOTEPAD, 'مرحبا', signal());
    await driver.key(NOTEPAD, 'Ctrl+S', signal());
    expect(spawned).toHaveLength(1);
    expect(spawned[0]?.helper.requests).toEqual([
      { op: 'pw', args: ['123:45'] },
      { op: 'look', args: ['123:45'] },
      { op: 'click', args: ['123:45', '10', '20'] },
      { op: 'type', args: ['123:45', 'مرحبا'] },
      { op: 'key', args: ['123:45', '17,83'] },
    ]);
  });

  it('opens an app by its bare program file and answers the app then in front (P4-Q1)', async () => {
    const { driver, spawned } = await setup((op) => ({ ok: true, text: op === 'open' ? '9:8\tnotepad.exe\tUntitled - Notepad' : '' }));
    expect(await driver.open('notepad.exe', signal())).toEqual({ id: '9:8', exe: 'notepad.exe', title: 'Untitled - Notepad' });
    await expect(driver.open('C:\\Windows\\notepad.exe', signal())).rejects.toThrow('program file name');
    await expect(driver.open('notepad', signal())).rejects.toThrow('program file name');
    expect(spawned[0]?.helper.requests).toEqual([{ op: 'open', args: ['notepad.exe'] }]);
    expect(CSHARP_SOURCE).toContain('case "open"');
    expect(CSHARP_SOURCE).toContain('UseShellExecute = true');
  });

  it('turns the helper’s refusal into a driver error with its words', async () => {
    const { driver } = await setup(() => ({ ok: false, text: 'Another window came to the front, so nothing was done. Look again first.' }));
    await expect(driver.click(NOTEPAD, 1, 1, signal())).rejects.toThrow(new PcDriverError('Another window came to the front, so nothing was done. Look again first.'));
  });

  it('says it cannot tell when the password answer is not a yes or a no', async () => {
    const { driver } = await setup(() => ({ ok: true, text: 'maybe' }));
    await expect(driver.passwordFocused(NOTEPAD, signal())).rejects.toBeInstanceOf(PcDriverError);
  });

  it('refuses an app it did not read, and a key it does not press, without asking the helper', async () => {
    const { driver, spawned } = await setup();
    await expect(driver.click({ exe: 'notepad.exe', title: 'x' }, 1, 1, signal())).rejects.toBeInstanceOf(PcDriverError);
    await expect(driver.key(NOTEPAD, 'Win+R', signal())).rejects.toThrow(/not a key Majarra presses/);
    expect(spawned.flatMap((s) => s.helper.requests)).toEqual([]);
  });

  it('kills the helper at once when the action is stopped, and starts a fresh one next time', async () => {
    const { driver, spawned } = await setup((op) => (op === 'type' ? 'hang' : { ok: true, text: '' }));
    const stop = new AbortController();
    const typing = driver.type(NOTEPAD, 'a long text', stop.signal);
    await new Promise((r) => setTimeout(r, 20));
    stop.abort();
    await expect(typing).rejects.toThrow(/stopped/);
    expect(spawned[0]?.helper.killed).toBe(true);
    await driver.click(NOTEPAD, 1, 1, signal());
    expect(spawned).toHaveLength(2);
  });

  it('kills a helper that is still starting when the action is stopped, and starts a fresh one next time', async () => {
    const { driver, spawned } = await setup(undefined, { ready: false });
    const stop = new AbortController();
    const typing = driver.type(NOTEPAD, 'text', stop.signal);
    await vi.waitFor(() => expect(spawned).toHaveLength(1));
    stop.abort();
    await expect(typing).rejects.toThrow(/stopped/);
    expect(spawned[0]?.helper.killed).toBe(true);
    // The next action does not wait on the dead one.
    const next = driver.click(NOTEPAD, 1, 1, signal());
    await vi.waitFor(() => expect(spawned).toHaveLength(2));
    spawned[1]?.helper.stdout.write('ready\r\n');
    await next;
  });

  it('does nothing for an action already stopped', async () => {
    const { driver, spawned } = await setup();
    const stop = new AbortController();
    stop.abort();
    await expect(driver.click(NOTEPAD, 1, 1, stop.signal)).rejects.toBeInstanceOf(PcDriverError);
    expect(spawned).toHaveLength(0);
  });

  it('kills a helper that hangs past its time limit', async () => {
    const { driver, spawned } = await setup(() => 'hang', { requestMs: 30 });
    await expect(driver.click(NOTEPAD, 1, 1, signal())).rejects.toThrow(/too long/);
    expect(spawned[0]?.helper.killed).toBe(true);
  });

  it('gives up on a helper that never says ready', async () => {
    const { driver, spawned } = await setup(() => ({ ok: true, text: '' }), { ready: false, startMs: 30 });
    await expect(driver.foreground()).rejects.toThrow(/did not start/);
    expect(spawned[0]?.helper.killed).toBe(true);
  });

  it('answers requests in order, one at a time', async () => {
    const { driver, spawned } = await setup((op, args) => ({ ok: true, text: op === 'look' ? `look ${args[0] ?? ''}` : '' }));
    const a = { ...NOTEPAD, id: '1:1' };
    const b = { ...NOTEPAD, id: '2:2' };
    const results = await Promise.all([driver.look(a, signal()), driver.look(b, signal())]);
    expect(results).toEqual(['look 1:1', 'look 2:2']);
    expect(spawned).toHaveLength(1);
  });

  it('close ends the helper', async () => {
    const { driver, spawned } = await setup();
    await driver.foreground();
    driver.close();
    expect(spawned[0]?.helper.killed).toBe(true);
  });

  it('is exported from the package', () => {
    expect(uia.UiaDriver).toBe(UiaDriver);
    expect(uia.PACKAGE_NAME).toBe('@majarra/uia');
  });
});

describe('pointing (P12-B2)', () => {
  const line = (...fields: string[]) => fields.map(b64).join(' ');

  it('reads what is pointed at, field by field', () => {
    expect(parsePoint(line('132842:9876', 'notepad.exe', 'notes - Notepad', 'document', 'Text editor', 'all of it', 'just this', '0'))).toEqual({
      app: { id: '132842:9876', exe: 'notepad.exe', title: 'notes - Notepad' },
      kind: 'document',
      name: 'Text editor',
      value: 'all of it',
      selection: 'just this',
      password: false,
    });
  });

  it('never carries a password field’s name, value or selection, whatever the line says', () => {
    expect(parsePoint(line('1:2', 'app.exe', 'Sign in', 'edit', 'Password', 'hunter2', 'hunter2', '1'))).toEqual({
      app: { id: '1:2', exe: 'app.exe', title: 'Sign in' },
      kind: 'edit',
      name: '',
      value: '',
      selection: '',
      password: true,
    });
  });

  it('reads nothing from an empty or malformed answer', () => {
    expect(parsePoint('')).toBeNull();
    expect(parsePoint(line('1:2', 'app.exe', 't', 'k', 'n', 'v', 's'))).toBeNull();
    expect(parsePoint(line('x', 'app.exe', 't', 'k', 'n', 'v', 's', '0'))).toBeNull();
    expect(parsePoint(line('1:2', '', 't', 'k', 'n', 'v', 's', '0'))).toBeNull();
    expect(parsePoint(line('1:2', 'app.exe', 't', 'k', 'n', 'v', 's', 'yes'))).toBeNull();
    expect(parsePoint('not base64! at all here ok ok ok')).toBeNull();
  });

  it('asks the helper to point and only reads; the C# never reads a password field’s text', async () => {
    const { driver, spawned } = await setup((op) =>
      op === 'point' ? { ok: true, text: line('9:8', 'notepad.exe', 'n', 'edit', 'Body', 'hello', '', '0') } : { ok: true, text: '' },
    );
    expect(await driver.point('focus', signal())).toMatchObject({ app: { exe: 'notepad.exe' }, value: 'hello' });
    expect(spawned[0]?.helper.requests).toEqual([{ op: 'point', args: ['focus'] }]);
    const point = CSHARP_SOURCE.slice(CSHARP_SOURCE.indexOf('static string Point('), CSHARP_SOURCE.indexOf('static void Send('));
    expect(point).toMatch(/if \(password\) \{\s*return string\.Join\(" ", new string\[\] \{ E\(target\), E\(exe\), E\(title\.ToString\(\)\), E\(kind\), E\(""\), E\(""\), E\(""\), E\("1"\) \}\);/);
    expect(point.indexOf('if (password)')).toBeLessThan(point.indexOf('Str(el, ValueValue)'));
    expect(point).not.toMatch(/SendInput|SetCursorPos|Click\(/);
    driver.close();
  });
});

describe('pictures (P4-B4)', () => {
  const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
  const shotLine = (words: string | null, png: Buffer = PNG): string =>
    ['640', '480', '800', '600', png.toString('base64'), words === null ? '-' : b64(words)].join(' ');

  it('reads a picture, its sizes and the words read from it', () => {
    expect(parseShot(shotLine('Score 1200'))).toEqual({ png: new Uint8Array(PNG), width: 640, height: 480, windowWidth: 800, windowHeight: 600, words: 'Score 1200' });
    expect(parseShot(shotLine(null))?.words).toBeNull();
  });

  it('reads nothing from a malformed answer, or one that is not a PNG', () => {
    for (const bad of [
      '',
      '640 480 800 600',
      `0 480 800 600 ${PNG.toString('base64')} -`,
      `2000 480 800 600 ${PNG.toString('base64')} -`,
      `640 480 800 600 not*base64 -`,
      shotLine(null, Buffer.from('GIF89a')),
    ]) {
      expect(parseShot(bad), bad).toBeNull();
    }
  });

  it('asks the helper for a picture of the checked window, at most 1280 pixels a side', async () => {
    const { driver, spawned } = await setup((op) => ({ ok: true, text: op === 'shot' ? shotLine('Play') : op === 'pwshown' ? '1' : '' }));
    const shot = await driver.capture(NOTEPAD, signal());
    expect(shot.width).toBe(640);
    expect(shot.words).toBe('Play');
    expect(await driver.passwordShown(NOTEPAD, signal())).toBe(true);
    expect(spawned[0]?.helper.requests).toEqual([
      { op: 'shot', args: ['123:45', '1280'] },
      { op: 'pwshown', args: ['123:45'] },
    ]);
  });

  it('fails rather than guess: a bad picture or a password answer that is not a yes or a no', async () => {
    const { driver } = await setup((op) => ({ ok: true, text: op === 'shot' ? 'nonsense' : 'maybe' }));
    await expect(driver.capture(NOTEPAD, signal())).rejects.toBeInstanceOf(PcDriverError);
    await expect(driver.passwordShown(NOTEPAD, signal())).rejects.toBeInstanceOf(PcDriverError);
  });

  it('takes the picture in memory: the helper never writes it to disk', () => {
    expect(CSHARP_SOURCE).toContain('PrintWindow');
    expect(CSHARP_SOURCE).toContain('MemoryStream');
    expect(CSHARP_SOURCE).not.toMatch(/\bFile\.|FileStream|\.Save\("|\.Save\(path/);
    expect(helperScript()).not.toMatch(/Out-File|Set-Content|WriteAllBytes|Export-|\.SaveAs/);
    expect(helperScript()).toContain('System.Drawing');
    expect(helperScript()).toContain('Windows.Media.Ocr');
  });

  it('checks the window still in front after the picture, and looks for any password field, not only the focused one', () => {
    expect(CSHARP_SOURCE).toMatch(/case "shot"/);
    expect(CSHARP_SOURCE).toMatch(/case "pwshown"/);
    expect(CSHARP_SOURCE).toMatch(/EnumChildWindows/);
  });
});
