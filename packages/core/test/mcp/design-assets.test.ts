import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DesignAssets,
  DesignError,
  McpClient,
  readCanvaDesignId,
  readFigmaLink,
  readToolResult,
  sniffDesignType,
  type McpChannel,
} from '../../src/index.js';

interface Recording {
  readonly initialize: unknown;
  readonly tools: unknown[];
  readonly calls: { name: string; arguments: Record<string, unknown>; result: unknown }[];
}

const recording = (name: string): Recording =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/mcp/design/${name}.json`, import.meta.url)), 'utf8')) as Recording;

const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : typeof v === 'object' && v !== null
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)]))
      : v;

/**
 * Plays a recorded session back through the real McpClient: answers initialize and tools/list
 * from the recording and each tools/call only when its name and arguments match one recorded
 * call (the free-text user_intent aside), so a changed argument fails the test.
 */
function replay(rec: Recording): { channel: McpChannel; calls: { name: string; arguments: Record<string, unknown> }[] } {
  const calls: { name: string; arguments: Record<string, unknown> }[] = [];
  let closed = false;
  const answer = (method: string, params: unknown): { result: unknown } | { error: { code: number; message: string } } => {
    if (method === 'initialize') return { result: rec.initialize };
    if (method === 'tools/list') return { result: { tools: rec.tools } };
    if (method === 'tools/call') {
      const { name, arguments: args } = params as { name: string; arguments: Record<string, unknown> };
      const { user_intent: intent, ...rest } = args;
      if (intent !== undefined && typeof intent !== 'string') return { error: { code: -32602, message: 'bad intent' } };
      calls.push({ name, arguments: rest });
      const hit = rec.calls.find((c) => c.name === name && JSON.stringify(sorted(c.arguments)) === JSON.stringify(sorted(rest)));
      return hit ? { result: hit.result } : { error: { code: -32602, message: `No recorded call ${name} ${JSON.stringify(rest)}` } };
    }
    return { error: { code: -32601, message: `Unexpected ${method}` } };
  };
  const channel: McpChannel = {
    start: () => Promise.resolve(),
    send(message) {
      if ('method' in message && 'id' in message) {
        const reply = { jsonrpc: '2.0' as const, id: message.id, ...answer(message.method, message.params) };
        queueMicrotask(() => channel.onmessage?.(reply as Parameters<NonNullable<McpChannel['onmessage']>>[0]));
      }
      return Promise.resolve();
    },
    onNotification: () => () => undefined,
    close: () => {
      closed = true;
      channel.onclose?.();
      return Promise.resolve();
    },
    get closed() {
      return closed;
    },
  };
  return { channel, calls };
}

async function connect(name: 'figma' | 'canva') {
  const { channel, calls } = replay(recording(name));
  const client = await McpClient.connect(channel);
  return { client, calls };
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.7\n%âãÏÓ\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'latin1');
const workspace = () => mkdtempSync(path.join(tmpdir(), 'majarra-design-'));
const codeOf = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'resolved';
  } catch (error) {
    return error instanceof DesignError ? error.code : `other: ${String(error)}`;
  }
};

type Served = Record<string, { status?: number; body?: Uint8Array; location?: string }>;
function fakeFetch(served: Served) {
  const asked: string[] = [];
  const impl = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    asked.push(url);
    expect(init?.redirect).toBe('manual');
    const s = served[url];
    if (!s) return Promise.resolve(new Response('missing', { status: 404 }));
    const headers = new Headers(s.location ? { location: s.location } : {});
    return Promise.resolve(new Response(s.body ?? null, { status: s.status ?? 200, headers }));
  }) as typeof fetch;
  return { impl, asked };
}

describe('design links (P11-B7)', () => {
  it('reads a Figma link into a file key and node, and nothing else', () => {
    expect(readFigmaLink('https://www.figma.com/design/AbCdEf1234567890/Landing?node-id=12-34&t=x')).toEqual({ fileKey: 'AbCdEf1234567890', nodeId: '12:34' });
    expect(readFigmaLink('https://figma.com/file/AbCdEf1234567890/Old')).toEqual({ fileKey: 'AbCdEf1234567890' });
    expect(readFigmaLink('https://www.figma.com/design/AbCdEf1234567890/branch/BrAnCh123456/Name?node-id=1-2')).toEqual({ fileKey: 'BrAnCh123456', nodeId: '1:2' });
    for (const bad of [
      'http://www.figma.com/design/AbCdEf1234567890/x?node-id=1-2',
      'https://evil.com/design/AbCdEf1234567890/x?node-id=1-2',
      'https://figma.com.evil.com/design/AbCdEf1234567890/x',
      'https://user@www.figma.com/design/AbCdEf1234567890/x',
      'https://www.figma.com/community/file/123',
      'https://www.figma.com/design/short/x',
      'https://www.figma.com/design/AbCdEf1234567890/x?node-id=1-2;drop',
      'not a link',
    ]) {
      expect(readFigmaLink(bad), bad).toBeNull();
    }
  });

  it('reads a Canva design id from the id or a canva.com link', () => {
    expect(readCanvaDesignId('DAGx1234abc')).toBe('DAGx1234abc');
    expect(readCanvaDesignId('https://www.canva.com/design/DAGx1234abc/edit')).toBe('DAGx1234abc');
    for (const bad of ['DAG', 'XAGx1234abc', 'https://canva.com.evil.com/design/DAGx1234abc/edit', 'http://www.canva.com/design/DAGx1234abc/edit']) {
      expect(readCanvaDesignId(bad), bad).toBeNull();
    }
  });

  it('knows a file by its first bytes, not by what the server calls it', () => {
    expect(sniffDesignType(PNG)).toBe('png');
    expect(sniffDesignType(PDF)).toBe('pdf');
    expect(sniffDesignType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpg');
    expect(sniffDesignType(Buffer.from('GIF89a'))).toBe('gif');
    expect(sniffDesignType(Buffer.from('<svg/>'))).toBeNull();
  });
});

describe('MCP client keeps picture bytes only when asked (P11-B7)', () => {
  const raw = { content: [{ type: 'image', mimeType: 'image/png', data: PNG.toString('base64') }] };
  it('keeps none by default, all within the limit, and marks a part left out', () => {
    expect(readToolResult(raw).media).toBeUndefined();
    const kept = readToolResult(raw, { keepMediaBytes: 1000 });
    expect(kept.media?.[0]?.data.equals(PNG)).toBe(true);
    expect(kept.mediaCut).toBe(false);
    const cut = readToolResult(raw, { keepMediaBytes: 10 });
    expect(cut.media).toEqual([]);
    expect(cut.mediaCut).toBe(true);
    const junk = readToolResult({ content: [{ type: 'image', mimeType: 'image/png', data: 'not base64!' }] }, { keepMediaBytes: 1000 });
    expect(junk.mediaCut).toBe(true);
  });
});

describe('Figma through its MCP server, recorded session (P11-B7)', () => {
  const link = (node: string) => `https://www.figma.com/design/AbCdEf1234567890/Landing?node-id=${node}`;

  it('saves a frame as design/<name>.png with its hash', async () => {
    const dir = workspace();
    const { client, calls } = await connect('figma');
    const saved = await new DesignAssets({ workspace: dir }).figmaFrame(client, link('12-34'), 'hero');
    expect(saved).toEqual({
      path: 'design/hero.png',
      type: 'png',
      bytes: PNG.length,
      sha256: createHash('sha256').update(PNG).digest('hex'),
      source: 'figma',
    });
    expect(readFileSync(path.join(dir, 'design', 'hero.png')).equals(PNG)).toBe(true);
    expect(calls).toEqual([{ name: 'get_screenshot', arguments: { fileKey: 'AbCdEf1234567890', nodeId: '12:34', enableBase64Response: true } }]);
  });

  it('refuses a "PNG" that is not one, one over the limit, and a failed tool, writing nothing', async () => {
    const dir = workspace();
    const { client } = await connect('figma');
    expect(await codeOf(new DesignAssets({ workspace: dir }).figmaFrame(client, link('5-6'), 'fake'))).toBe('UNKNOWN_TYPE');
    expect(await codeOf(new DesignAssets({ workspace: dir, maxBytes: 20 }).figmaFrame(client, link('12-34'), 'big'))).toBe('TOO_LARGE');
    expect(await codeOf(new DesignAssets({ workspace: dir }).figmaFrame(client, link('9-9'), 'gone'))).toBe('TOOL_FAILED');
    expect(await codeOf(new DesignAssets({ workspace: dir }).figmaFrame(client, 'https://www.figma.com/design/AbCdEf1234567890/x', 'whole'))).toBe('BAD_LINK');
    expect(existsSync(path.join(dir, 'design')) ? readdirSync(path.join(dir, 'design')) : []).toEqual([]);
  });

  it('downloads a picture Figma sends by address only from figma.com', async () => {
    const dir = workspace();
    const { client } = await connect('figma');
    const net = fakeFetch({ 'https://images.figma.com/render/abc.png': { body: PNG } });
    const saved = await new DesignAssets({ workspace: dir, fetch: net.impl }).figmaFrame(client, link('7-8'), 'card');
    expect(saved.path).toBe('design/card.png');
    expect(net.asked).toEqual(['https://images.figma.com/render/abc.png']);
  });

  it('saves the frame’s variables as data marked untrusted', async () => {
    const dir = workspace();
    const { client } = await connect('figma');
    const saved = await new DesignAssets({ workspace: dir }).figmaVariables(client, link('12-34'), 'tokens');
    expect(saved.path).toBe('design/tokens.json');
    const body = JSON.parse(readFileSync(path.join(dir, 'design', 'tokens.json'), 'utf8')) as Record<string, unknown>;
    expect(body).toMatchObject({ source: 'figma', untrusted: true, nodeId: '12:34', variables: { 'color/brand': '#0F766E' } });
  });
});

describe('Canva through its MCP server, recorded session (P11-B7)', () => {
  it('checks the format, exports, and saves one file per page from canva.com', async () => {
    const dir = workspace();
    const { client, calls } = await connect('canva');
    const net = fakeFetch({
      'https://export-download.canva.com/a/page-1.png': { body: PNG },
      'https://export-download.canva.com/a/page-2.png': { body: PNG },
    });
    const saved = await new DesignAssets({ workspace: dir, fetch: net.impl }).canvaExport(client, 'https://www.canva.com/design/DAGx1234abc/edit', 'png', 'flyer');
    expect(saved.map((s) => s.path)).toEqual(['design/flyer-1.png', 'design/flyer-2.png']);
    expect(calls.map((c) => c.name)).toEqual(['get-export-formats', 'export-design']);
    expect(net.asked).toHaveLength(2);
  });

  it('saves a single PDF under the plain name', async () => {
    const dir = workspace();
    const { client } = await connect('canva');
    const net = fakeFetch({ 'https://export-download.canva.com/a/design.pdf': { body: PDF } });
    const [saved] = await new DesignAssets({ workspace: dir, fetch: net.impl }).canvaExport(client, 'DAGx1234abc', 'pdf', 'brochure');
    expect(saved?.path).toBe('design/brochure.pdf');
  });

  it('never downloads from outside canva.com, even through a redirect', async () => {
    const dir = workspace();
    const { client } = await connect('canva');
    const offHost = fakeFetch({});
    expect(await codeOf(new DesignAssets({ workspace: dir, fetch: offHost.impl }).canvaExport(client, 'DAGx1234abc', 'jpg', 'photo'))).toBe('HOST_NOT_ALLOWED');
    expect(offHost.asked).toEqual([]);
    const redirect = fakeFetch({ 'https://export-download.canva.com/a/moved.png': { status: 302, location: 'https://bucket.s3.amazonaws.com/x.png' } });
    expect(await codeOf(new DesignAssets({ workspace: dir, fetch: redirect.impl }).canvaExport(client, 'DAGx1234abc', 'png', 'p2', { pages: [2] }))).toBe('HOST_NOT_ALLOWED');
    expect(redirect.asked).toEqual(['https://export-download.canva.com/a/moved.png']);
  });

  it('does not export a format the design does not offer, and stops a download past the limit', async () => {
    const dir = workspace();
    const { client, calls } = await connect('canva');
    expect(await codeOf(new DesignAssets({ workspace: dir }).canvaExport(client, 'DAGx1234abc', 'gif', 'anim'))).toBe('FORMAT_NOT_OFFERED');
    expect(calls.map((c) => c.name)).toEqual(['get-export-formats']);
    const net = fakeFetch({ 'https://export-download.canva.com/a/design.pdf': { body: new Uint8Array(4096).fill(0x25) } });
    expect(await codeOf(new DesignAssets({ workspace: dir, fetch: net.impl, maxBytes: 1024 }).canvaExport(client, 'DAGx1234abc', 'pdf', 'big'))).toBe('TOO_LARGE');
    const wrong = fakeFetch({ 'https://export-download.canva.com/a/design.pdf': { body: PNG } });
    expect(await codeOf(new DesignAssets({ workspace: dir, fetch: wrong.impl }).canvaExport(client, 'DAGx1234abc', 'pdf', 'wrong'))).toBe('UNKNOWN_TYPE');
  });
});

describe('where design files go (P11-B7)', () => {
  it('takes only plain names and writes only into a real design folder', async () => {
    const { client } = await connect('figma');
    const link = 'https://www.figma.com/design/AbCdEf1234567890/x?node-id=12-34';
    for (const bad of ['../escape', 'Hero', 'a/b', '', '-x']) {
      expect(await codeOf(new DesignAssets({ workspace: workspace() }).figmaFrame(client, link, bad)), bad).toBe('BAD_NAME');
    }
    const dir = workspace();
    const outside = workspace();
    symlinkSync(outside, path.join(dir, 'design'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(await codeOf(new DesignAssets({ workspace: dir }).figmaFrame(client, link, 'hero'))).toBe('WORKSPACE');
    expect(readdirSync(outside)).toEqual([]);
  });
});
