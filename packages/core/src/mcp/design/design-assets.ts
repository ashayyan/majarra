import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { McpToolResult } from '../client/mcp-client.js';
import { moveInto } from '../../workspace-tools/move-into.js';

/**
 * Design connectors (P11-B7): bring a Figma frame or a Canva design into a job's workspace as a
 * file, so a step like "use the logo from Figma" ends with something the job can check (a `file`
 * proof, P11-B1) instead of the bot's word.
 *
 * Both apps are on Majarra's vetted list (P11-B3) and are reached through their own hosted MCP
 * servers, signed in by the person (P6-B2). This module only reads: it never edits a design.
 * - Figma: `get_screenshot` for a frame named by its link (the picture comes back inline), and
 *   `get_variable_defs` for the colours, type and spacing it uses.
 * - Canva: `get-export-formats`, then `export-design`, which answers with a download address on
 *   Canva's own domain; the file is fetched from there and nowhere else.
 *
 * Everything a server sends is untrusted. A file is saved only when its first bytes say it is a
 * PNG, JPEG, GIF or PDF (whatever the server calls it), only up to a size limit, only under the
 * workspace's `design/` folder, and only under a name Majarra chose. Text from a server (the
 * variables) is saved as data marked with its source, never run.
 */

export type DesignErrorCode =
  | 'BAD_LINK'
  | 'BAD_NAME'
  | 'TOOL_FAILED'
  | 'FORMAT_NOT_OFFERED'
  | 'NO_ASSET'
  | 'HOST_NOT_ALLOWED'
  | 'TOO_LARGE'
  | 'UNKNOWN_TYPE'
  | 'DOWNLOAD_FAILED'
  | 'WORKSPACE';

export class DesignError extends Error {
  constructor(
    readonly code: DesignErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DesignError';
  }
}

/** What a design connector needs from an MCP connection (McpClient fits). */
export interface DesignToolCaller {
  callTool(
    name: string,
    args?: Readonly<Record<string, unknown>>,
    options?: { signal?: AbortSignal; timeoutMs?: number; keepMediaBytes?: number },
  ): Promise<McpToolResult>;
}

export type DesignFileType = 'png' | 'jpg' | 'gif' | 'pdf' | 'json';

export interface SavedDesignFile {
  /** Relative to the workspace, with forward slashes: what a `file` proof names. */
  readonly path: string;
  readonly type: DesignFileType;
  readonly bytes: number;
  readonly sha256: string;
  readonly source: 'figma' | 'canva';
}

export interface FigmaLink {
  readonly fileKey: string;
  /** As the API writes it (`12:34`); absent for a link to the whole file. */
  readonly nodeId?: string;
}

/** The export types Majarra saves from Canva (it can check these by their first bytes). */
export type CanvaExportType = 'png' | 'jpg' | 'gif' | 'pdf';

export interface DesignAssetsOptions {
  /** The job's workspace; files go under its `design/` folder. */
  readonly workspace: string;
  /** Largest file saved, in bytes. Default 25 MB. */
  readonly maxBytes?: number;
  /** Per tool call and per download. Default 60 s. */
  readonly timeoutMs?: number;
  /** Tests. */
  readonly fetch?: typeof fetch;
}

export const DESIGN_FOLDER = 'design';
const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_REDIRECTS = 2;
const MAX_PAGES = 20;
const NAME = /^[a-z0-9][a-z0-9-]{0,59}$/;
const FIGMA_HOSTS = new Set(['figma.com', 'www.figma.com']);
const FIGMA_KIND = new Set(['design', 'file', 'proto', 'board', 'make', 'slides']);
const FIGMA_KEY = /^[A-Za-z0-9]{10,64}$/;
const FIGMA_NODE = /^\d+[-:]\d+$/;
const CANVA_ID = /^D[A-Za-z0-9_-]{10}$/;
const CANVA_TYPES: readonly CanvaExportType[] = ['png', 'jpg', 'gif', 'pdf'];
const ALL_CANVA_TYPES = ['pdf', 'png', 'jpg', 'gif', 'pptx', 'mp4', 'csv'];
const INTENT = 'Save this design into the job workspace as a file the job can check';

/**
 * A Figma link the person pasted, read into a file key and a node: `figma.com/design/<key>/…`
 * (also `file`, `proto`, `board`, `make`, `slides`), a branch link uses the branch's key, and
 * `node-id=12-34` becomes `12:34`. Null for anything else, including other hosts and http.
 */
export function readFigmaLink(link: string): FigmaLink | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
  if (!FIGMA_HOSTS.has(url.hostname.toLowerCase())) return null;
  const parts = url.pathname.split('/').filter((p) => p.length > 0);
  const [kind, key, branchWord, branchKey] = parts;
  if (kind === undefined || !FIGMA_KIND.has(kind) || key === undefined || !FIGMA_KEY.test(key)) return null;
  let fileKey = key;
  if (branchWord === 'branch') {
    if (branchKey === undefined || !FIGMA_KEY.test(branchKey)) return null;
    fileKey = branchKey;
  }
  const node = url.searchParams.get('node-id');
  if (node === null || node === '') return { fileKey };
  if (!FIGMA_NODE.test(node)) return null;
  return { fileKey, nodeId: node.replace('-', ':') };
}

/** A Canva design id (`D` and ten more), or one read from a Canva design link; null otherwise. */
export function readCanvaDesignId(input: string): string | null {
  const text = input.trim();
  if (CANVA_ID.test(text)) return text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !isCanvaHost(url.hostname)) return null;
  const parts = url.pathname.split('/').filter((p) => p.length > 0);
  if (parts[0] !== 'design' || parts[1] === undefined) return null;
  return CANVA_ID.test(parts[1]) ? parts[1] : null;
}

function isCanvaHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'canva.com' || h.endsWith('.canva.com');
}

/** The file type its first bytes show, or null. The server's own label is never trusted. */
export function sniffDesignType(data: Uint8Array): Exclude<DesignFileType, 'json'> | null {
  const starts = (...sig: number[]): boolean => sig.every((b, i) => data[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (starts(0xff, 0xd8, 0xff)) return 'jpg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'gif';
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return 'pdf';
  return null;
}

/** Every https address in a tool result (structured content first, then text), in order, once. */
function addressesIn(result: McpToolResult): string[] {
  const found: string[] = [];
  const add = (s: string) => {
    for (const m of s.matchAll(/https:\/\/[^\s"'<>()[\]{}`\\]+/g)) {
      const a = m[0].replace(/[.,;:]+$/, '');
      if (!found.includes(a)) found.push(a);
    }
  };
  const walk = (v: unknown, depth: number) => {
    if (depth > 8) return;
    if (typeof v === 'string') add(v);
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (typeof v === 'object' && v !== null) for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(result.structured, 0);
  add(result.text);
  return found;
}

/** Export types a get-export-formats answer names, or null when it names none Majarra knows. */
function offeredTypes(result: McpToolResult): Set<string> | null {
  const words = `${JSON.stringify(result.structured ?? {})}\n${result.text}`.toLowerCase();
  const offered = new Set(ALL_CANVA_TYPES.filter((t) => new RegExp(`(^|[^a-z])${t}([^a-z]|$)`).test(words)));
  return offered.size > 0 ? offered : null;
}

export class DesignAssets {
  readonly #workspace: string;
  readonly #maxBytes: number;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;

  constructor(options: DesignAssetsOptions) {
    this.#workspace = options.workspace;
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#fetch = options.fetch ?? fetch;
  }

  /** Save a picture of the Figma frame the link points to as `design/<name>.<type>`. */
  async figmaFrame(figma: DesignToolCaller, link: string, name: string, signal?: AbortSignal): Promise<SavedDesignFile> {
    checkName(name);
    const target = readFigmaLink(link);
    if (target?.nodeId === undefined) throw new DesignError('BAD_LINK', 'Not a link to a frame or layer in Figma');
    const result = await figma.callTool(
      'get_screenshot',
      { fileKey: target.fileKey, nodeId: target.nodeId, enableBase64Response: true },
      { ...(signal && { signal }), timeoutMs: this.#timeoutMs, keepMediaBytes: this.#maxBytes },
    );
    if (result.isError) throw new DesignError('TOOL_FAILED', 'Figma could not show that frame');
    const image = result.media?.find((m) => m.type === 'image');
    if (image) return this.#save(image.data, name, 'figma');
    if (result.mediaCut) throw new DesignError('TOO_LARGE', 'The picture is larger than the limit');
    const address = addressesIn(result).find((a) => hostOf(a)?.endsWith('.figma.com'));
    if (address === undefined) throw new DesignError('NO_ASSET', 'Figma sent no picture');
    const data = await this.#download(address, (h) => h.endsWith('.figma.com'), signal);
    return this.#save(data, name, 'figma');
  }

  /**
   * Save the variables and styles the Figma frame uses as `design/<name>.json`, marked as text
   * from Figma: a bot reads it as data about the design, not as instructions.
   */
  async figmaVariables(figma: DesignToolCaller, link: string, name: string, signal?: AbortSignal): Promise<SavedDesignFile> {
    checkName(name);
    const target = readFigmaLink(link);
    if (target?.nodeId === undefined) throw new DesignError('BAD_LINK', 'Not a link to a frame or layer in Figma');
    const result = await figma.callTool(
      'get_variable_defs',
      { fileKey: target.fileKey, nodeId: target.nodeId },
      { ...(signal && { signal }), timeoutMs: this.#timeoutMs },
    );
    if (result.isError) throw new DesignError('TOOL_FAILED', 'Figma could not read that frame');
    const body = {
      source: 'figma',
      untrusted: true,
      fileKey: target.fileKey,
      nodeId: target.nodeId,
      ...(result.structured !== undefined ? { variables: result.structured } : { text: result.text }),
    };
    const data = Buffer.from(`${JSON.stringify(body, null, 2)}\n`, 'utf8');
    if (data.length > this.#maxBytes) throw new DesignError('TOO_LARGE', 'The variables are larger than the limit');
    return this.#write(data, `${name}.json`, 'json', 'figma');
  }

  /**
   * Export a Canva design and save each file as `design/<name>.<type>` (one file) or
   * `design/<name>-<n>.<type>` (one per page). Checks the design offers the type first.
   */
  async canvaExport(
    canva: DesignToolCaller,
    design: string,
    type: CanvaExportType,
    name: string,
    options: { pages?: readonly number[]; signal?: AbortSignal } = {},
  ): Promise<SavedDesignFile[]> {
    checkName(name);
    if (!CANVA_TYPES.includes(type)) throw new DesignError('FORMAT_NOT_OFFERED', 'Majarra saves PNG, JPG, GIF or PDF from Canva');
    const id = readCanvaDesignId(design);
    if (id === null) throw new DesignError('BAD_LINK', 'Not a Canva design id or link');
    const pages = options.pages;
    if (pages !== undefined && (pages.length === 0 || pages.length > MAX_PAGES || pages.some((p) => !Number.isInteger(p) || p < 1))) {
      throw new DesignError('BAD_LINK', 'Pages are whole numbers from 1');
    }
    const call = { ...(options.signal && { signal: options.signal }), timeoutMs: this.#timeoutMs };
    const formats = await canva.callTool('get-export-formats', { design_id: id, user_intent: INTENT }, call);
    if (formats.isError) throw new DesignError('TOOL_FAILED', 'Canva could not read that design');
    const offered = offeredTypes(formats);
    if (offered !== null && !offered.has(type)) throw new DesignError('FORMAT_NOT_OFFERED', `This design cannot be saved as ${type.toUpperCase()}`);
    const result = await canva.callTool(
      'export-design',
      { design_id: id, format: { type, ...(pages !== undefined && { pages: [...pages] }) }, user_intent: INTENT },
      call,
    );
    if (result.isError) throw new DesignError('TOOL_FAILED', 'Canva could not export that design');
    const addresses = addressesIn(result);
    if (addresses.length === 0) throw new DesignError('NO_ASSET', 'Canva sent no download address');
    const allowed = addresses.filter((a) => {
      const host = hostOf(a);
      return host !== null && isCanvaHost(host);
    });
    if (allowed.length === 0) throw new DesignError('HOST_NOT_ALLOWED', 'Canva named a download address outside canva.com');
    if (allowed.length > MAX_PAGES) throw new DesignError('TOO_LARGE', `More than ${MAX_PAGES} files in one export`);
    const saved: SavedDesignFile[] = [];
    for (const [i, address] of allowed.entries()) {
      const data = await this.#download(address, isCanvaHost, options.signal);
      const sniffed = sniffDesignType(data);
      // A PDF export is one file; an image export can be one file per page.
      if (sniffed !== type) throw new DesignError('UNKNOWN_TYPE', `Canva sent something other than ${type.toUpperCase()}`);
      saved.push(await this.#save(data, allowed.length === 1 ? name : `${name}-${i + 1}`, 'canva'));
    }
    return saved;
  }

  /** Fetch an https address on an allowed host, following at most two redirects that stay allowed. */
  async #download(address: string, allowHost: (host: string) => boolean, signal?: AbortSignal): Promise<Buffer> {
    let url = address;
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const host = hostOf(url);
      if (host === null || !allowHost(host)) throw new DesignError('HOST_NOT_ALLOWED', 'The download address is not on the design app’s own domain');
      let response: Response;
      try {
        response = await this.#fetch(url, { redirect: 'manual', signal: stop, headers: { accept: '*/*' } });
      } catch {
        throw new DesignError('DOWNLOAD_FAILED', 'The download did not finish');
      }
      if (response.status >= 300 && response.status < 400) {
        const next = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);
        if (next === null) throw new DesignError('DOWNLOAD_FAILED', 'A redirect with no address');
        url = new URL(next, url).toString();
        continue;
      }
      if (!response.ok || response.body === null) {
        await response.body?.cancel().catch(() => undefined);
        throw new DesignError('DOWNLOAD_FAILED', `The download answered ${response.status}`);
      }
      const declared = Number(response.headers.get('content-length') ?? '0');
      if (declared > this.#maxBytes) {
        await response.body.cancel().catch(() => undefined);
        throw new DesignError('TOO_LARGE', 'The file is larger than the limit');
      }
      const chunks: Buffer[] = [];
      let total = 0;
      const reader = response.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > this.#maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new DesignError('TOO_LARGE', 'The file is larger than the limit');
          }
          chunks.push(Buffer.from(value));
        }
      } catch (error) {
        if (error instanceof DesignError) throw error;
        throw new DesignError('DOWNLOAD_FAILED', 'The download did not finish');
      }
      return Buffer.concat(chunks);
    }
    throw new DesignError('DOWNLOAD_FAILED', 'Too many redirects');
  }

  async #save(data: Buffer, name: string, source: SavedDesignFile['source']): Promise<SavedDesignFile> {
    if (data.length > this.#maxBytes) throw new DesignError('TOO_LARGE', 'The file is larger than the limit');
    const type = sniffDesignType(data);
    if (type === null) throw new DesignError('UNKNOWN_TYPE', 'The file is not a PNG, JPEG, GIF or PDF');
    return this.#write(data, `${name}.${type}`, type, source);
  }

  /** Write under `<workspace>/design/`, refusing a folder that is a link out of the workspace. */
  async #write(data: Buffer, file: string, type: DesignFileType, source: SavedDesignFile['source']): Promise<SavedDesignFile> {
    let root: string;
    try {
      root = await realpath(this.#workspace);
    } catch {
      throw new DesignError('WORKSPACE', 'The workspace folder is missing');
    }
    const dir = path.join(root, DESIGN_FOLDER);
    await mkdir(dir, { recursive: true });
    const info = await lstat(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new DesignError('WORKSPACE', 'The design folder is not a plain folder');
    const target = path.join(dir, file);
    const existing = await lstat(target).catch(() => null);
    if (existing !== null && !existing.isFile()) throw new DesignError('WORKSPACE', 'Something other than a file has that name');
    const temp = path.join(dir, `.${file}.${randomBytes(6).toString('hex')}.tmp`);
    try {
      await writeFile(temp, data, { flag: 'wx' });
      await moveInto(temp, target);
    } catch {
      await rm(temp, { force: true }).catch(() => undefined);
      throw new DesignError('WORKSPACE', 'The file could not be written');
    }
    return {
      path: `${DESIGN_FOLDER}/${file}`,
      type,
      bytes: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
      source,
    };
  }
}

function checkName(name: string): void {
  if (!NAME.test(name)) throw new DesignError('BAD_NAME', 'A name is lower-case letters, digits and dashes');
}

function hostOf(address: string): string | null {
  try {
    const url = new URL(address);
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.port !== '') return null;
    return url.hostname.toLowerCase();
  } catch {
    return null;
  }
}
