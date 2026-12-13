/**
 * P4-B1 on a real Windows desktop (the windows-latest CI runner): the helper compiles, reads the
 * app in front, types Arabic into Notepad and reads it back, sees a password box as one, and
 * refuses a window that is no longer in front; P4-B4: takes a picture in memory and finds a
 * password box anywhere in a window. Skipped on other systems.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PcApp } from '@majarra/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { helperScript } from '../src/driver-source.js';
import { UiaDriver } from '../src/uia-driver.js';

const WINDOWS = process.platform === 'win32';
const ROOT = process.env['SystemRoot'] ?? 'C:\\Windows';
const POWERSHELL = `${ROOT}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
const ARABIC = 'مرحبا من مجرة ١٢٣ - Majarra 123';

const ACTIVATE_PS1 = [
  'param([int]$ProcessId, [string]$Title)',
  "Add-Type -Name W -Namespace T -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport(\"user32.dll\")] public static extern bool ShowWindow(System.IntPtr h, int c); [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern System.IntPtr FindWindow(string c, string t);'",
  'if ($Title) { $h = [T.W]::FindWindow([NullString]::Value, $Title) } else { $h = (Get-Process -Id $ProcessId).MainWindowHandle }',
  'if ($h -ne 0) { [T.W]::ShowWindow($h, 9) | Out-Null; [T.W]::SetForegroundWindow($h) | Out-Null }',
  '',
].join('\r\n');

const FORM_PS1 = [
  'Add-Type -AssemblyName System.Windows.Forms',
  '$f = New-Object System.Windows.Forms.Form',
  "$f.Text = 'Majarra password check'",
  '$t = New-Object System.Windows.Forms.TextBox',
  '$t.UseSystemPasswordChar = $true',
  "$t.Text = 'hunter2'",
  '$f.Controls.Add($t)',
  '$f.Add_Shown({ $f.Activate(); $t.Focus() })',
  '[System.Windows.Forms.Application]::Run($f)',
  '',
].join('\r\n');

const ps1 = (path: string, ...args: string[]): string[] => ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path, ...args];

/** Brings a process's main window to the front, as a person clicking on it would. */
function activate(dir: string, pid: number, title: string): void {
  const args = title ? ['-Title', title] : ['-ProcessId', String(pid)];
  spawnSync(POWERSHELL, ps1(join(dir, 'activate.ps1'), ...args), { windowsHide: true, timeout: 20_000 });
}

async function inFront(driver: UiaDriver, dir: string, pid: number, exe: string, title = ''): Promise<PcApp> {
  const until = Date.now() + 30_000;
  let last: PcApp | null = null;
  while (Date.now() < until) {
    activate(dir, pid, title);
    last = await driver.foreground();
    if (last?.exe.toLowerCase() === exe && (!title || last.title === title)) return last;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${exe} did not come to the front; in front: ${JSON.stringify(last)}`);
}

describe.runIf(WINDOWS)('the Windows helper, live', () => {
  let dir = '';
  let driver: UiaDriver;
  const children: ChildProcess[] = [];
  const signal = new AbortController().signal;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'majarra-uia-live-'));
    driver = new UiaDriver({ scriptDir: dir, systemRoot: ROOT });
    await writeFile(join(dir, 'activate.ps1'), ACTIVATE_PS1, 'utf8');
    await writeFile(join(dir, 'form.ps1'), FORM_PS1, 'utf8');
  });

  afterAll(() => {
    driver.close();
    for (const c of children) c.kill();
    spawnSync('taskkill', ['/IM', 'notepad.exe', '/F'], { windowsHide: true });
  });

  it('compiles and says it is ready', async () => {
    const path = join(dir, 'check.ps1');
    await writeFile(path, helperScript(), 'utf8');
    const run = spawnSync(POWERSHELL, ps1(path), {
      input: '',
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true,
    });
    expect(run.stdout.trim(), `stderr:\n${run.stderr}`).toBe('ready');
  }, 70_000);

  it('types Arabic into Notepad and reads it back, outside a password field', async () => {
    const notepad = spawn('notepad.exe', [], { stdio: 'ignore' });
    children.push(notepad);
    const app = await inFront(driver, dir, notepad.pid ?? 0, 'notepad.exe');
    expect(app.id).toMatch(/^\d+:\d+$/);
    expect(await driver.passwordFocused(app, signal)).toBe(false);
    await driver.type(app, ARABIC, signal);
    // Typed keys reach the app through its input queue, so the text can land a moment later.
    let look = '';
    for (let tries = 0; tries < 20 && !look.includes(ARABIC); tries++) {
      look = await driver.look(app, signal);
      if (!look.includes(ARABIC)) await new Promise((r) => setTimeout(r, 250));
    }
    expect(look).toContain('Notepad');
    expect(look).toContain(ARABIC);
    await driver.key(app, 'End', signal);
    await driver.click(app, 120, 160, signal);
  }, 120_000);

  it('reads what has focus in Notepad, with its selection, and nothing in a password box (P12-B2)', async () => {
    const app = await driver.foreground();
    expect(app?.exe.toLowerCase()).toBe('notepad.exe');
    if (!app) return;
    await driver.key(app, 'Ctrl+A', signal);
    let read = await driver.point('focus', signal);
    for (let tries = 0; tries < 20 && !read?.selection.includes(ARABIC); tries++) {
      await new Promise((r) => setTimeout(r, 250));
      read = await driver.point('focus', signal);
    }
    expect(read?.app.exe.toLowerCase()).toBe('notepad.exe');
    expect(read?.password).toBe(false);
    expect(read?.selection).toContain(ARABIC);
  }, 120_000);

  it('takes a picture of Notepad in memory and sees no password field in it (P4-B4)', async () => {
    const app = await driver.foreground();
    expect(app?.exe.toLowerCase()).toBe('notepad.exe');
    if (!app) return;
    expect(await driver.passwordShown(app, signal)).toBe(false);
    const shot = await driver.capture(app, signal);
    expect([...shot.png.slice(0, 4)]).toEqual([137, 80, 78, 71]);
    expect(shot.width).toBeGreaterThan(0);
    expect(Math.max(shot.width, shot.height)).toBeLessThanOrEqual(1280);
    expect(shot.windowWidth).toBeGreaterThanOrEqual(shot.width);
    // Text recognition may be missing on a server image; when it is there, it reads something.
    if (shot.words !== null) expect(typeof shot.words).toBe('string');
  }, 120_000);

  it('sees a password box as one, never reads its value, and refuses a window no longer in front', async () => {
    const notepad = await driver.foreground();
    const form = spawn(POWERSHELL, ps1(join(dir, 'form.ps1')), { stdio: 'ignore' });
    children.push(form);
    const app = await inFront(driver, dir, form.pid ?? 0, 'powershell.exe', 'Majarra password check');
    expect(await driver.passwordFocused(app, signal)).toBe(true);
    expect(await driver.passwordShown(app, signal)).toBe(true);
    const look = await driver.look(app, signal);
    expect(look).toContain('password field');
    expect(look).not.toContain('hunter2');
    const pointed = await driver.point('focus', signal);
    expect(pointed?.password).toBe(true);
    expect(JSON.stringify(pointed)).not.toContain('hunter2');
    if (notepad) await expect(driver.click(notepad, 10, 10, signal)).rejects.toThrow(/Another window came to the front/);
  }, 120_000);
});
