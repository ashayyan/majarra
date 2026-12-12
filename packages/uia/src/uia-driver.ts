import { spawn as nodeSpawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { PcDriverError, type PcApp, type PcDriver, type PcPointer, type PointMode, type PointRead } from '@majarra/core';
import { helperScript } from './driver-source.js';
import { parseKey } from './keys.js';

/**
 * The Windows driver behind PcControl (P4-B1). It keeps one helper process (Windows PowerShell
 * running the C# in driver-source.ts) and sends it one request at a time.
 *
 * A stop aborts the action's signal: the helper is killed at once, so typing stops mid-word, and
 * the next action starts a fresh helper. A helper that hangs is killed at its time limit.
 */

/** The child process as the driver uses it, so tests can stand in for PowerShell. */
export interface HelperProcess {
  readonly stdin: Writable;
  readonly stdout: Readable;
  kill(): boolean;
  once(event: 'exit', listener: () => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
}

export interface UiaDriverOptions {
  /** A folder of Majarra's own where the helper script is written. */
  readonly scriptDir: string;
  /** Windows' folder, for the full path to Windows PowerShell. */
  readonly systemRoot?: string;
  readonly spawn?: (file: string, args: readonly string[]) => HelperProcess;
  /** Time for the helper to compile and say it is ready. */
  readonly startMs?: number;
  /** Time for one request, before the time typing takes. */
  readonly requestMs?: number;
}

const SCRIPT_NAME = 'majarra-pc.ps1';
const PER_CHAR_MS = 25;

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');
const unb64 = (text: string): string => Buffer.from(text, 'base64').toString('utf8');

/** One request line: the id, then each field as base64. */
export function encodeRequest(id: number, op: string, args: readonly string[]): string {
  return [String(id), ...[op, ...args].map(b64)].join(' ');
}

/** A response line, or null when it is not one. */
export function decodeResponse(line: string): { id: number; ok: boolean; text: string } | null {
  const m = /^(\d+) (ok|err)(?: ([A-Za-z0-9+/=]*))?$/.exec(line.trim());
  if (!m?.[1] || !m[2]) return null;
  return { id: Number(m[1]), ok: m[2] === 'ok', text: unb64(m[3] ?? '') };
}

/** The app in front from the helper's answer: `hwnd:pid`, program, title, tab separated. */
export function parseForeground(text: string): PcApp | null {
  if (text === '') return null;
  const [id, exe, ...title] = text.split('\t');
  if (!id || !/^-?\d+:\d+$/.test(id) || !exe) return null;
  return { id, exe, title: title.join(' ') };
}

/**
 * What the helper read at the pointer or focus (P12-B2), or null when it read nothing there. Eight
 * base64 fields: window, program, title, kind, name, value, selection, password flag. A password
 * field never carries a name, value or selection, whatever the line says.
 */
export function parsePoint(text: string): PointRead | null {
  if (text === '') return null;
  const parts = text.split(' ');
  if (parts.length !== 8 || parts.some((p) => !/^[A-Za-z0-9+/=]*$/.test(p))) return null;
  const [id, exe, title, kind, name, value, selection, flag] = parts.map(unb64) as [string, string, string, string, string, string, string, string];
  if (!/^-?\d+:\d+$/.test(id) || exe === '' || (flag !== '0' && flag !== '1')) return null;
  const password = flag === '1';
  return {
    app: { id, exe, title },
    kind,
    name: password ? '' : name,
    value: password ? '' : value,
    selection: password ? '' : selection,
    password,
  };
}

function defaultSpawn(file: string, args: readonly string[]): HelperProcess {
  return nodeSpawn(file, [...args], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
}

interface Pending {
  readonly id: number;
  readonly resolve: (text: string) => void;
  readonly reject: (error: Error) => void;
}

class Helper {
  readonly #child: HelperProcess;
  readonly ready: Promise<void>;
  #buffer = '';
  #pending: Pending | null = null;
  #dead = false;
  #onReady: (() => void) | null = null;
  #onDead: ((error: Error) => void) | null = null;

  constructor(child: HelperProcess, startMs: number) {
    this.#child = child;
    this.ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.kill(new PcDriverError('Control of the PC did not start in time.')), startMs);
      this.#onReady = () => {
        clearTimeout(timer);
        resolve();
      };
      this.#onDead = (error) => {
        clearTimeout(timer);
        reject(error);
      };
    });
    this.ready.catch(() => undefined);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.#data(chunk));
    child.once('exit', () => this.#die(new PcDriverError('Control of the PC stopped.')));
    child.once('error', () => this.#die(new PcDriverError('Control of the PC could not start on this computer.')));
  }

  get dead(): boolean {
    return this.#dead;
  }

  #data(chunk: string): void {
    this.#buffer += chunk;
    let nl: number;
    while ((nl = this.#buffer.indexOf('\n')) >= 0) {
      const line = this.#buffer.slice(0, nl).trim();
      this.#buffer = this.#buffer.slice(nl + 1);
      if (line === 'ready') {
        this.#onReady?.();
        this.#onReady = null;
        continue;
      }
      const response = decodeResponse(line);
      const pending = this.#pending;
      if (!response || !pending || response.id !== pending.id) continue;
      this.#pending = null;
      if (response.ok) pending.resolve(response.text);
      else pending.reject(new PcDriverError(response.text || 'The PC could not do that step.'));
    }
  }

  #die(error: Error): void {
    if (this.#dead) return;
    this.#dead = true;
    this.#onDead?.(error);
    this.#onDead = null;
    this.#onReady = null;
    const pending = this.#pending;
    this.#pending = null;
    pending?.reject(error);
  }

  kill(error: Error): void {
    this.#die(error);
    try {
      this.#child.kill();
    } catch {
      // Already gone.
    }
  }

  send(id: number, line: string): Promise<string> {
    if (this.#dead) return Promise.reject(new PcDriverError('Control of the PC stopped.'));
    return new Promise<string>((resolve, reject) => {
      this.#pending = { id, resolve, reject };
      this.#child.stdin.write(`${line}\n`);
    });
  }
}

export class UiaDriver implements PcDriver, PcPointer {
  readonly #options: UiaDriverOptions;
  readonly #spawn: (file: string, args: readonly string[]) => HelperProcess;
  #helper: Helper | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #nextId = 1;

  constructor(options: UiaDriverOptions) {
    this.#options = options;
    this.#spawn = options.spawn ?? defaultSpawn;
  }

  async #script(): Promise<string> {
    const path = join(this.#options.scriptDir, SCRIPT_NAME);
    const want = helperScript();
    const have = await readFile(path, 'utf8').catch(() => null);
    if (have !== want) {
      await mkdir(this.#options.scriptDir, { recursive: true });
      await writeFile(path, want, 'utf8');
    }
    return path;
  }

  async #start(): Promise<Helper> {
    if (this.#helper && !this.#helper.dead) return this.#helper;
    const script = await this.#script();
    const root = this.#options.systemRoot ?? 'C:\\Windows';
    const powershell = `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
    const child = this.#spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script]);
    const helper = new Helper(child, this.#options.startMs ?? 30_000);
    this.#helper = helper;
    await helper.ready;
    return helper;
  }

  /** One request, after the one before it, killed on abort or at its time limit. */
  #request(op: string, args: readonly string[], signal: AbortSignal | undefined, extraMs = 0): Promise<string> {
    const run = async (): Promise<string> => {
      if (signal?.aborted) throw new PcDriverError('Control of the PC was stopped.');
      const stopped = (): PcDriverError => new PcDriverError('Control of the PC was stopped.');
      // A stop while the helper is still starting kills it too, so it is never left running.
      const onAbort = (): void => this.#helper?.kill(stopped());
      signal?.addEventListener('abort', onAbort, { once: true });
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const helper = await this.#start();
        if (signal?.aborted) {
          helper.kill(stopped());
          throw stopped();
        }
        const id = this.#nextId++;
        const limit = (this.#options.requestMs ?? 20_000) + extraMs;
        timer = setTimeout(() => helper.kill(new PcDriverError('The PC took too long, so that step was stopped.')), limit);
        return await helper.send(id, encodeRequest(id, op, args));
      } catch (error) {
        throw signal?.aborted ? stopped() : error;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    };
    const result = this.#queue.then(run, run);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  static #target(app: PcApp): string {
    if (!app.id) throw new PcDriverError('The app in front could not be read.');
    return app.id;
  }

  async foreground(): Promise<PcApp | null> {
    return parseForeground(await this.#request('fg', [], undefined));
  }

  async passwordFocused(app: PcApp, signal: AbortSignal): Promise<boolean> {
    const answer = await this.#request('pw', [UiaDriver.#target(app)], signal);
    if (answer !== '0' && answer !== '1') throw new PcDriverError('The field could not be checked.');
    return answer === '1';
  }

  look(app: PcApp, signal: AbortSignal): Promise<string> {
    return this.#request('look', [UiaDriver.#target(app)], signal, 10_000);
  }

  /** P12-B2: a read of what the person points at; never a click. */
  async point(mode: PointMode, signal?: AbortSignal): Promise<PointRead | null> {
    return parsePoint(await this.#request('point', [mode], signal));
  }

  async click(app: PcApp, x: number, y: number, signal: AbortSignal): Promise<void> {
    await this.#request('click', [UiaDriver.#target(app), String(x), String(y)], signal);
  }

  async type(app: PcApp, text: string, signal: AbortSignal): Promise<void> {
    await this.#request('type', [UiaDriver.#target(app), text], signal, text.length * PER_CHAR_MS);
  }

  async key(app: PcApp, key: string, signal: AbortSignal): Promise<void> {
    const codes = parseKey(key);
    if (codes === null) throw new PcDriverError(`${key} is not a key Majarra presses. Use names like Enter, Tab, Ctrl+S or F5.`);
    await this.#request('key', [UiaDriver.#target(app), codes.join(',')], signal);
  }

  /** Ends the helper, as when Majarra quits. */
  close(): void {
    this.#helper?.kill(new PcDriverError('Control of the PC stopped.'));
    this.#helper = null;
  }
}
