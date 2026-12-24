import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { VoiceDownload } from '@majarra/shared';
import { isPinned, isVoiceDownloadHost, type VoiceModel } from './models.js';
import { moveInto } from '../workspace-tools/move-into.js';

/**
 * P12-B3: downloaded speech models under `<root>/<model id>/`. A model is written to a hidden
 * folder first; each file is hashed as it streams in and must match its pinned size and SHA-256.
 * Only when every file matches does the folder take the model's name, with a note of the pins it
 * was checked against. A model whose pins change in a later release counts as not installed.
 */

const MARKER = 'verified.json';
const MAX_REDIRECTS = 3;
/** A download with no new bytes for this long has stalled. */
const STALL_MS = 60_000;

export type VoiceDownloadError = NonNullable<VoiceDownload['error']>;

export class VoiceDownloadFailed extends Error {
  constructor(readonly reason: VoiceDownloadError) {
    super(reason);
    this.name = 'VoiceDownloadFailed';
  }
}

export interface VoiceModelStoreOptions {
  root: string;
  fetch: typeof fetch;
  /** Milliseconds without progress before a download counts as stalled. */
  stallMs?: number;
}

export interface DownloadProgress {
  receivedBytes: number;
  totalBytes: number;
}

interface Marker {
  model: string;
  files: { name: string; bytes: number; sha256: string }[];
}

function markerFor(model: VoiceModel): Marker {
  return {
    model: model.id,
    files: model.files.map((f) => ({ name: f.name, bytes: f.bytes ?? 0, sha256: f.sha256 ?? '' })),
  };
}

function hostOf(address: string): string | null {
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
    return url.hostname;
  } catch {
    return null;
  }
}

export class VoiceModelStore {
  readonly #root: string;
  readonly #fetch: typeof fetch;
  readonly #stallMs: number;

  constructor(options: VoiceModelStoreOptions) {
    this.#root = options.root;
    this.#fetch = options.fetch;
    this.#stallMs = options.stallMs ?? STALL_MS;
  }

  /** The folder a model's files are in once installed. */
  dir(model: VoiceModel): string {
    return path.join(this.#root, model.id);
  }

  /**
   * Installed: the note matches the model's current pins and every file is a plain file of the
   * pinned size. Files are not hashed again here (that took seconds for 2.7 GB); they were hashed
   * as they were written.
   */
  async installed(model: VoiceModel): Promise<boolean> {
    if (!isPinned(model)) return false;
    const dir = this.dir(model);
    try {
      const info = await lstat(dir);
      if (!info.isDirectory() || info.isSymbolicLink()) return false;
      const note = JSON.parse(await readFile(path.join(dir, MARKER), 'utf8')) as unknown;
      if (JSON.stringify(note) !== JSON.stringify(markerFor(model))) return false;
      for (const f of model.files) {
        const stat = await lstat(path.join(dir, f.name));
        if (!stat.isFile() || stat.size !== f.bytes) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  async remove(model: VoiceModel): Promise<void> {
    await rm(this.dir(model), { recursive: true, force: true });
  }

  /** Download every file of a pinned model, checking each against its pins. */
  async download(model: VoiceModel, signal: AbortSignal, onProgress: (p: DownloadProgress) => void): Promise<void> {
    if (!isPinned(model)) throw new VoiceDownloadFailed('unavailable');
    const totalBytes = model.files.reduce((sum, f) => sum + (f.bytes ?? 0), 0);
    let received = 0;
    try {
      await mkdir(this.#root, { recursive: true });
    } catch {
      throw new VoiceDownloadFailed('disk');
    }
    const temp = path.join(this.#root, `.${model.id}.${randomBytes(6).toString('hex')}.tmp`);
    try {
      try {
        await mkdir(temp);
      } catch {
        throw new VoiceDownloadFailed('disk');
      }
      for (const f of model.files) {
        await this.#fetchFile(f.url, path.join(temp, f.name), f.bytes ?? 0, f.sha256 ?? '', signal, (n) => {
          received += n;
          onProgress({ receivedBytes: received, totalBytes });
        });
      }
      try {
        await writeFile(path.join(temp, MARKER), JSON.stringify(markerFor(model)), { flag: 'wx' });
        await rm(this.dir(model), { recursive: true, force: true });
        await moveInto(temp, this.dir(model));
      } catch {
        throw new VoiceDownloadFailed('disk');
      }
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async #fetchFile(
    address: string,
    target: string,
    bytes: number,
    sha256: string,
    signal: AbortSignal,
    onBytes: (n: number) => void,
  ): Promise<void> {
    const stall = new AbortController();
    const stop = AbortSignal.any([signal, stall.signal]);
    let timer = setTimeout(() => stall.abort(), this.#stallMs);
    const progress = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stall.abort(), this.#stallMs);
    };
    try {
      let url = address;
      for (let hop = 0; ; hop++) {
        if (hop > MAX_REDIRECTS) throw new VoiceDownloadFailed('network');
        const host = hostOf(url);
        if (host === null || !isVoiceDownloadHost(host)) throw new VoiceDownloadFailed('network');
        let response: Response;
        try {
          response = await this.#fetch(url, { redirect: 'manual', signal: stop, headers: { accept: '*/*' } });
        } catch {
          throw new VoiceDownloadFailed('network');
        }
        if (response.status >= 300 && response.status < 400) {
          const next = response.headers.get('location');
          await response.body?.cancel().catch(() => undefined);
          if (next === null) throw new VoiceDownloadFailed('network');
          url = new URL(next, url).toString();
          progress();
          continue;
        }
        if (!response.ok || response.body === null) {
          await response.body?.cancel().catch(() => undefined);
          throw new VoiceDownloadFailed('network');
        }
        const declared = response.headers.get('content-length');
        if (declared !== null && Number(declared) !== bytes) {
          await response.body.cancel().catch(() => undefined);
          throw new VoiceDownloadFailed('checksum');
        }
        await this.#write(response.body, target, bytes, sha256, onBytes, progress);
        return;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  async #write(
    body: ReadableStream<Uint8Array>,
    target: string,
    bytes: number,
    sha256: string,
    onBytes: (n: number) => void,
    progress: () => void,
  ): Promise<void> {
    const hash = createHash('sha256');
    let total = 0;
    let handle;
    try {
      handle = await open(target, 'wx');
    } catch {
      await body.cancel().catch(() => undefined);
      throw new VoiceDownloadFailed('disk');
    }
    const reader = body.getReader();
    try {
      for (;;) {
        let chunk: Awaited<ReturnType<typeof reader.read>>;
        try {
          chunk = await reader.read();
        } catch {
          throw new VoiceDownloadFailed('network');
        }
        if (chunk.done) break;
        total += chunk.value.byteLength;
        if (total > bytes) throw new VoiceDownloadFailed('checksum');
        hash.update(chunk.value);
        try {
          await handle.write(chunk.value);
        } catch {
          throw new VoiceDownloadFailed('disk');
        }
        progress();
        onBytes(chunk.value.byteLength);
      }
      if (total !== bytes || hash.digest('hex') !== sha256) throw new VoiceDownloadFailed('checksum');
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    } finally {
      await handle.close().catch(() => undefined);
    }
  }
}
