/**
 * P11-B7 wired into goal mode: the design tools on Majarra's bridge bring a Figma frame or a Canva
 * design into the workspace through the person's own connected app, so a job step can prove it
 * with a `file` under design/. Only the connected design apps' tools are offered; a tool call that
 * fails saves nothing and says why in plain words.
 */
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ConnectorTools,
  DesignAssets,
  DesignTools,
  classifyConnectorTool,
  isCanvaServer,
  isFigmaServer,
  planPrompt,
  readToolResult,
  withDesignTools,
  type DesignApp,
  type DesignToolCaller,
  type McpClient,
  type McpToolResult,
  type ServedTools,
} from '../../src/index.js';
import { McpError } from '../../src/mcp/client/mcp-errors.js';
import type { ConnectionInfo } from '../../src/mcp/client/connection-store.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const FRAME = 'https://www.figma.com/design/AbCdEf1234567890/Landing?node-id=12-34';
const workspace = () => mkdtempSync(path.join(tmpdir(), 'majarra-design-tools-'));
const signal = () => new AbortController().signal;

/** A Figma caller that answers get_screenshot with a PNG, as Figma's server does. */
function figma(): DesignToolCaller & { calls: { name: string; args: unknown }[] } {
  const calls: { name: string; args: unknown }[] = [];
  return {
    calls,
    callTool(name, args, options) {
      calls.push({ name, args });
      if (name === 'get_screenshot') {
        return Promise.resolve(readToolResult({ content: [{ type: 'image', mimeType: 'image/png', data: PNG.toString('base64') }] }, { keepMediaBytes: options?.keepMediaBytes ?? 0 }));
      }
      return Promise.resolve(readToolResult({ content: [{ type: 'text', text: 'no' }], isError: true }));
    },
  };
}

const make = (callers: Partial<Record<DesignApp, DesignToolCaller>>, dir = workspace()) => ({
  dir,
  tools: new DesignTools({ assets: new DesignAssets({ workspace: dir }), caller: (app) => callers[app] ?? null }),
});

describe('DesignTools (P11-B7 in goal mode)', () => {
  it('offers only the connected design apps', async () => {
    expect(await make({}).tools.list()).toEqual([]);
    expect((await make({ figma: figma() }).tools.list()).map((t) => t.name)).toEqual(['design__save_figma_frame', 'design__save_figma_variables']);
    expect((await make({ canva: figma() }).tools.list()).map((t) => t.name)).toEqual(['design__save_canva_design']);
    const all = await make({ figma: figma(), canva: figma() }).tools.list();
    expect(all.map((t) => t.name)).toHaveLength(3);
    // Each says how a job step proves it.
    for (const t of all) expect(t.description).toContain('"kind": "file"');
  });

  it('saves a Figma frame under design/ and says how a job step proves it', async () => {
    const caller = figma();
    const { dir, tools } = make({ figma: caller });
    const result = await tools.call('design__save_figma_frame', { link: FRAME, name: 'hero' }, signal());
    expect(result.isError).toBe(false);
    expect(result.text).toContain('design/hero.png');
    expect(result.text).toContain('{"kind": "file", "path": "design/hero.png"}');
    expect(readFileSync(path.join(dir, 'design', 'hero.png')).equals(PNG)).toBe(true);
    expect(caller.calls.map((c) => c.name)).toEqual(['get_screenshot']);
  });

  it('a design app that is not connected, a bad link, a bad name or bad arguments save nothing', async () => {
    const { dir, tools } = make({ figma: figma() });
    const notConnected = await tools.call('design__save_canva_design', { design: 'DAGx1234abc', type: 'png', name: 'flyer' }, signal());
    expect(notConnected).toMatchObject({ isError: true });
    expect(notConnected.text).toMatch(/Canva is not connected/);
    const badLink = await tools.call('design__save_figma_frame', { link: 'https://evil.example/design/AbCdEf1234567890/x?node-id=1-2', name: 'hero' }, signal());
    expect(badLink).toMatchObject({ isError: true });
    expect(badLink.text).toMatch(/BAD_LINK/);
    const badName = await tools.call('design__save_figma_frame', { link: FRAME, name: '../escape' }, signal());
    expect(badName.text).toMatch(/BAD_NAME/);
    const extra = await tools.call('design__save_figma_frame', { link: FRAME, name: 'hero', path: '/tmp/x' }, signal());
    expect(extra).toMatchObject({ isError: true });
    const missing = await tools.call('design__save_canva_design', { design: 'DAGx1234abc', name: 'flyer' }, signal());
    expect(missing).toMatchObject({ isError: true });
    expect(existsSync(path.join(dir, 'design', 'hero.png'))).toBe(false);
  });

  it('an app that cannot be reached is a failed call in plain words', async () => {
    const broken: DesignToolCaller = { callTool: () => Promise.reject(new McpError('AUTH_REQUIRED', 'sign in')) };
    const { tools } = make({ figma: broken });
    const result = await tools.call('design__save_figma_frame', { link: FRAME, name: 'hero' }, signal());
    expect(result).toMatchObject({ isError: true });
    expect(result.text).toMatch(/Figma could not be reached \(AUTH_REQUIRED\)/);
  });

  it('is judged as a write: the bot asks where its level asks for writes', () => {
    const { tools } = make({});
    const known = tools.hints('mcp__majarra__design__save_figma_frame');
    expect(known).toEqual({ hints: { readOnly: false, destructive: false, idempotent: true, openWorld: true }, trusted: true });
    expect(classifyConnectorTool('design__save_figma_frame', known?.hints, true)).toBe('write');
    expect(tools.hints('mcp__majarra__figma__get_screenshot')).toBeUndefined();
  });

  it('withDesignTools serves its own names and passes the rest on', async () => {
    const rest: ServedTools = {
      list: () => Promise.resolve([{ name: 'notion__search', description: 'x', inputSchema: {} }]),
      call: (name) => Promise.resolve({ text: `rest ${name}`, isError: false }),
    };
    const { tools } = make({ figma: figma() });
    const served = withDesignTools(rest, tools);
    expect((await served.list()).map((t) => t.name)).toEqual(['design__save_figma_frame', 'design__save_figma_variables', 'notion__search']);
    expect((await served.call('notion__search', {}, signal())).text).toBe('rest notion__search');
    expect((await served.call('design__save_figma_frame', { link: FRAME, name: 'a' }, signal())).isError).toBe(false);
  });

  it('knows the vetted Figma and Canva servers by their https address only', () => {
    expect(isFigmaServer('https://mcp.figma.com/mcp')).toBe(true);
    expect(isCanvaServer('https://mcp.canva.com/mcp')).toBe(true);
    for (const bad of ['http://mcp.figma.com/mcp', 'https://mcp.figma.com.evil.example/mcp', 'https://evil.example/mcp.figma.com', 'nope']) {
      expect(isFigmaServer(bad), bad).toBe(false);
    }
    expect(isCanvaServer('https://mcp.figma.com/mcp')).toBe(false);
  });
});

describe('ConnectorTools.callerFor (P11-B7)', () => {
  const conn = (id: string, serverUrl: string, status: ConnectionInfo['status'] = 'connected'): ConnectionInfo => ({
    id,
    name: id,
    serverUrl,
    status,
    scope: null,
    expiresAt: null,
    connectedAt: '2026-12-11T00:00:00Z',
  });

  function setup(connections: ConnectionInfo[], answer: () => Promise<McpToolResult>) {
    const needsSignIn: string[] = [];
    const opened: string[] = [];
    const tools = new ConnectorTools({
      connections: () => connections,
      authorization: () => Promise.resolve('Bearer t'),
      markNeedsSignIn: (id) => void needsSignIn.push(id),
      open: (c) => {
        opened.push(c.id);
        return Promise.resolve({ closed: false, listTools: () => Promise.resolve([]), callTool: answer, close: () => Promise.resolve() } as unknown as McpClient);
      },
    });
    return { tools, needsSignIn, opened };
  }

  it('gives the raw result of the connected app the address matches, pictures included', async () => {
    const raw = readToolResult({ content: [{ type: 'image', mimeType: 'image/png', data: PNG.toString('base64') }] }, { keepMediaBytes: 1000 });
    const { tools, opened } = setup([conn('n', 'https://mcp.notion.com/mcp'), conn('f', 'https://mcp.figma.com/mcp')], () => Promise.resolve(raw));
    const caller = tools.callerFor(isFigmaServer);
    expect(caller).not.toBeNull();
    const result = await caller?.callTool('get_screenshot', {}, { keepMediaBytes: 1000 });
    expect(result?.media?.[0]?.data.equals(PNG)).toBe(true);
    expect(opened).toEqual(['f']);
    expect(tools.callerFor(isCanvaServer)).toBeNull();
  });

  it('a connection that needs a new sign-in is not offered, and a refused token marks it', async () => {
    expect(setup([conn('f', 'https://mcp.figma.com/mcp', 'needs_sign_in')], () => Promise.reject(new Error('x'))).tools.callerFor(isFigmaServer)).toBeNull();
    const { tools, needsSignIn } = setup([conn('f', 'https://mcp.figma.com/mcp')], () => Promise.reject(new McpError('AUTH_REQUIRED', 'no')));
    await expect(tools.callerFor(isFigmaServer)?.callTool('get_screenshot', {})).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
    expect(needsSignIn).toEqual(['f']);
  });
});

describe('the plan prompt points design steps at the design tools', () => {
  it('only when Figma or Canva is connected', () => {
    const withFigma = planPrompt('Build a landing page from my Figma', [], { apps: ['Figma'] });
    expect(withFigma).toContain('design__save_figma_frame');
    expect(withFigma).toContain('{"kind": "file", "path": "design/<name>.<type>"}');
    expect(planPrompt('x', [], { apps: ['Canva'] })).toContain('design__save_canva_design');
    expect(planPrompt('x', [], { apps: ['Notion'] })).not.toContain('design__');
    expect(planPrompt('x', [], {})).not.toContain('design__');
  });
});
