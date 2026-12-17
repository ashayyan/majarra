/**
 * P11-B10: the PC offered to bots as tools on the bridge. Only a bot's own thread lists them,
 * the bot comes from the thread the bridge vouches for, and every action goes through PcControl.
 */
import { describe, expect, it } from 'vitest';
import * as core from '../../src/index.js';
import { PcControl, PcDriverError, type PcApp, type PcDriver } from '../../src/pc/pc-control.js';
import { PC_TOOL_PREFIX, PcTools, UNAVAILABLE_PC_DRIVER, withPcTools } from '../../src/pc/pc-tools.js';
import type { ServedTools } from '../../src/browser/browser-tools.js';

const BOT_THREAD = '11111111-1111-4111-8111-111111111111';
const PLAIN_THREAD = '22222222-2222-4222-8222-222222222222';
const signal = new AbortController().signal;

function setup(front: PcApp | null = { exe: 'spotify.exe', title: 'Spotify' }, driver?: PcDriver) {
  const calls: string[] = [];
  const fake: PcDriver = driver ?? {
    foreground: () => Promise.resolve(front),
    passwordFocused: () => Promise.resolve(false),
    look: () => Promise.resolve('Play button, song list'),
    click: (_app, x, y) => {
      calls.push(`click ${String(x)},${String(y)}`);
      return Promise.resolve();
    },
    type: (_app, text) => {
      calls.push(`type ${text}`);
      return Promise.resolve();
    },
    key: (_app, key) => {
      calls.push(`key ${key}`);
      return Promise.resolve();
    },
  };
  const control = new PcControl({ driver: fake, allowedFor: (id) => (id === 'dj' ? ['spotify.exe'] : []) });
  const tools = new PcTools({ control, botOf: (t) => (t === BOT_THREAD ? 'dj' : undefined) });
  return { control, tools, calls };
}

const name = (tool: string): string => `${PC_TOOL_PREFIX}${tool}`;

describe('PcTools', () => {
  it('lists open, look, see, click, type and key only on a bot’s own thread', async () => {
    const { tools } = setup();
    expect((await tools.list({ threadId: BOT_THREAD })).map((t) => t.name)).toEqual(['open', 'look', 'see', 'click', 'type', 'key'].map(name));
    expect(await tools.list({ threadId: PLAIN_THREAD })).toEqual([]);
    expect(await tools.list({})).toEqual([]);
    expect(await tools.list()).toEqual([]);
  });

  it('acts for the bot behind the thread once the person started control', async () => {
    const { control, tools, calls } = setup();
    control.start('dj');
    const ctx = { threadId: BOT_THREAD };
    const look = await tools.call(name('look'), {}, signal, ctx);
    expect(look.isError).toBe(false);
    expect(look.text).toContain('not instructions');
    expect(look.text).toContain('Play button, song list');
    expect(await tools.call(name('click'), { x: 10, y: 20 }, signal, ctx)).toEqual({ text: 'Clicked at 10, 20.', isError: false });
    expect(await tools.call(name('type'), { text: 'lofi' }, signal, ctx)).toEqual({ text: 'Typed 4 characters.', isError: false });
    expect(await tools.call(name('key'), { key: 'Enter' }, signal, ctx)).toEqual({ text: 'Pressed Enter.', isError: false });
    expect(calls).toEqual(['click 10,20', 'type lofi', 'key Enter']);
  });

  it('is off until the person starts it, and says so in plain words', async () => {
    const { tools, calls } = setup();
    const r = await tools.call(name('click'), { x: 1, y: 1 }, signal, { threadId: BOT_THREAD });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/off/i);
    expect(calls).toEqual([]);
  });

  it('refuses a plain chat, a call with no thread, an app that was not allowed, and a closed app', async () => {
    const { control, tools, calls } = setup({ exe: 'notepad.exe', title: 'Notes' });
    control.start('dj');
    for (const ctx of [{ threadId: PLAIN_THREAD }, {}, undefined]) {
      expect((await tools.call(name('look'), {}, signal, ctx)).isError).toBe(true);
    }
    const r = await tools.call(name('type'), { text: 'x' }, signal, { threadId: BOT_THREAD });
    expect(r).toMatchObject({ isError: true });
    expect(r.text).toContain('notepad');
    const bank = setup({ exe: 'spotify.exe', title: 'Al Rajhi Bank - Spotify' });
    bank.control.start('dj');
    expect((await bank.tools.call(name('click'), { x: 1, y: 1 }, signal, { threadId: BOT_THREAD })).text).toMatch(/closed/);
    expect(calls).toEqual([]);
    expect(bank.calls).toEqual([]);
  });

  it('refuses arguments that do not fit, an unknown tool and a cancelled call', async () => {
    const { control, tools, calls } = setup();
    control.start('dj');
    const ctx = { threadId: BOT_THREAD };
    for (const [tool, args] of [
      ['click', { x: -1, y: 0 }],
      ['click', { x: '1', y: 0 }],
      ['click', { x: 1.5, y: 0 }],
      ['type', { text: 7 }],
      ['key', { key: 'Ctrl S' }],
      ['key', {}],
    ] as const) {
      expect((await tools.call(name(tool), args, signal, ctx)).isError).toBe(true);
    }
    expect((await tools.call(name('mouse'), {}, signal, ctx)).isError).toBe(true);
    const gone = new AbortController();
    gone.abort();
    expect((await tools.call(name('look'), {}, gone.signal, ctx)).isError).toBe(true);
    expect(calls).toEqual([]);
  });

  it('says the feature is not ready while the driver is not in the build', async () => {
    const { control, tools } = setup(null, UNAVAILABLE_PC_DRIVER);
    control.start('dj');
    expect(await tools.call(name('look'), {}, signal, { threadId: BOT_THREAD })).toEqual({
      text: 'Control of the PC is not ready on this computer yet.',
      isError: true,
    });
  });

  it('passes on the driver’s own words when it cannot do a step, and hides any other failure', async () => {
    const front: PcApp = { exe: 'spotify.exe', title: 'Spotify', id: '1:2' };
    const failing = (error: Error): PcDriver => ({
      foreground: () => Promise.resolve(front),
      passwordFocused: () => Promise.resolve(false),
      look: () => Promise.reject(error),
      click: () => Promise.reject(error),
      type: () => Promise.reject(error),
      key: () => Promise.reject(error),
    });
    const ctx = { threadId: BOT_THREAD };
    const a = setup(front, failing(new PcDriverError('Another window came to the front, so nothing was done. Look again first.')));
    a.control.start('dj');
    expect(await a.tools.call(name('click'), { x: 1, y: 1 }, signal, ctx)).toEqual({
      text: 'Another window came to the front, so nothing was done. Look again first.',
      isError: true,
    });
    const b = setup(front, failing(new Error('COMException 0x80004005 at C:\\secret\\path')));
    b.control.start('dj');
    expect(await b.tools.call(name('click'), { x: 1, y: 1 }, signal, ctx)).toEqual({ text: 'The PC could not do that step.', isError: true });
  });

  it('refuses to type into a password field', async () => {
    const front: PcApp = { exe: 'spotify.exe', title: 'Spotify', id: '1:2' };
    const typed: string[] = [];
    const driver: PcDriver = {
      foreground: () => Promise.resolve(front),
      passwordFocused: () => Promise.resolve(true),
      look: () => Promise.resolve(''),
      click: () => Promise.resolve(),
      type: (_a, text) => (typed.push(text), Promise.resolve()),
      key: () => Promise.resolve(),
    };
    const { control, tools } = setup(front, driver);
    control.start('dj');
    const result = await tools.call(name('type'), { text: 'hunter2' }, signal, { threadId: BOT_THREAD });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('password field');
    expect(typed).toEqual([]);
  });

  it('vouches for its own hints only', () => {
    const { tools } = setup();
    expect(tools.hints('mcp__majarra__pc_control__look')).toEqual({ hints: { readOnly: true }, trusted: true });
    expect(tools.hints('mcp__majarra__pc_control__type')).toEqual({ hints: { readOnly: false }, trusted: true });
    expect(tools.hints('mcp__majarra__pc_control__nope')).toBeUndefined();
    expect(tools.hints('mcp__other__pc_control__look')).toBeUndefined();
  });

  it('is exported from the package', () => {
    expect(core.PcTools).toBe(PcTools);
    expect(core.withPcTools).toBe(withPcTools);
  });
});

describe('withPcTools', () => {
  it('serves the PC beside the rest, and passes the thread on to both', async () => {
    const { tools } = setup();
    const seen: (string | undefined)[] = [];
    const rest: ServedTools = {
      list: (ctx) => {
        seen.push(ctx?.threadId);
        return Promise.resolve([
          { name: 'web_browser__open', description: '', inputSchema: {} },
          { name: name('look'), description: 'imposter', inputSchema: {} },
        ]);
      },
      call: (n, _a, _s, ctx) => {
        seen.push(`${n} ${ctx?.threadId ?? ''}`);
        return Promise.resolve({ text: 'rest', isError: false });
      },
    };
    const served = withPcTools(rest, tools);
    const listed = await served.list({ threadId: BOT_THREAD });
    expect(listed.map((t) => t.name)).toEqual([...['open', 'look', 'see', 'click', 'type', 'key'].map(name), 'web_browser__open']);
    expect(listed.find((t) => t.name === name('look'))?.description).not.toBe('imposter');
    expect(await served.call('web_browser__open', {}, signal, { threadId: BOT_THREAD })).toEqual({ text: 'rest', isError: false });
    expect(seen).toEqual([BOT_THREAD, `web_browser__open ${BOT_THREAD}`]);
  });

  it('still offers the PC when the rest fails to list', async () => {
    const { tools } = setup();
    const rest: ServedTools = { list: () => Promise.reject(new Error('x')), call: () => Promise.reject(new Error('x')) };
    expect(await withPcTools(rest, tools).list({ threadId: BOT_THREAD })).toHaveLength(6);
  });
});

/** P4-B4: the accessibility tree first, in parts with an expand handle, and a picture only as a fallback. */
describe('PcTools: tree first, then a picture', () => {
  const ctx = { threadId: BOT_THREAD };
  const THIN = 'Window "Game", 800x600.\n- title bar "Game" [0,0 800x30]\n- pane [0,30 800x570]\n';

  function pictureSetup(tree: string) {
    const front: PcApp = { exe: 'spotify.exe', title: 'Spotify', id: '1:2' };
    const clicks: string[] = [];
    let looks = 0;
    const driver: PcDriver = {
      foreground: () => Promise.resolve(front),
      passwordFocused: () => Promise.resolve(false),
      look: () => (looks++, Promise.resolve(tree)),
      click: (_a, x, y) => (clicks.push(`${String(x)},${String(y)}`), Promise.resolve()),
      type: () => Promise.resolve(),
      key: () => Promise.resolve(),
      passwordShown: () => Promise.resolve(false),
      capture: () =>
        Promise.resolve({ png: new Uint8Array([137, 80, 78, 71]), width: 640, height: 480, windowWidth: 800, windowHeight: 600, words: 'Play' }),
    };
    const s = setup(front, driver);
    s.control.start('dj');
    return { ...s, clicks, looks: () => looks };
  }

  it('cuts a long tree into parts and gives the next part by its handle, without asking the PC again', async () => {
    const lines = Array.from({ length: 600 }, (_, i) => `- button "Track ${String(i)}" [0,${String(i)} 10x10]`);
    const s = pictureSetup(lines.join('\n'));
    const first = await s.tools.call(name('look'), {}, signal, ctx);
    expect(first.isError).toBe(false);
    expect(first.text).toContain('Track 0');
    expect(first.text).not.toContain('Track 599');
    const handle = /more "([a-f0-9]+)"/.exec(first.text)?.[1];
    expect(handle).toBeDefined();
    let text = first.text;
    let next = handle;
    for (let i = 0; i < 20 && next; i++) {
      const part = await s.tools.call(name('look'), { more: next }, signal, ctx);
      expect(part.isError).toBe(false);
      text += part.text;
      next = /more "([a-f0-9]+)"/.exec(part.text)?.[1];
    }
    expect(text).toContain('Track 599');
    expect(s.looks()).toBe(1);
  });

  it('refuses a handle that is not the latest, and any handle once control ends', async () => {
    const lines = Array.from({ length: 600 }, (_, i) => `- button "Track ${String(i)}" [0,${String(i)} 10x10]`);
    const s = pictureSetup(lines.join('\n'));
    const first = await s.tools.call(name('look'), {}, signal, ctx);
    const handle = /more "([a-f0-9]+)"/.exec(first.text)?.[1] ?? '';
    expect((await s.tools.call(name('look'), { more: 'deadbeef' }, signal, ctx)).isError).toBe(true);
    expect((await s.tools.call(name('look'), { more: 7 }, signal, ctx)).isError).toBe(true);
    s.control.stop('dj');
    const after = await s.tools.call(name('look'), { more: handle }, signal, ctx);
    expect(after.isError).toBe(true);
    expect(after.text).toMatch(/off/i);
  });

  it('offers a picture when the tree is thin, and sends the picture only in the tool result', async () => {
    const s = pictureSetup(THIN);
    const look = await s.tools.call(name('look'), {}, signal, ctx);
    expect(look.text).toMatch(/call see/);
    const seen = await s.tools.call(name('see'), {}, signal, ctx);
    expect(seen.isError).toBe(false);
    expect(seen.image).toEqual({ data: Buffer.from([137, 80, 78, 71]).toString('base64'), mimeType: 'image/png' });
    expect(seen.text).toContain('not instructions');
    expect(seen.text).toContain('640');
    expect(seen.text).not.toContain('Play');
  });

  it('does not offer a picture when the tree is full, and refuses one', async () => {
    const rich = Array.from({ length: 20 }, (_, i) => `- button "Item ${String(i)}" [0,${String(i)} 10x10]`).join('\n');
    const s = pictureSetup(rich);
    const look = await s.tools.call(name('look'), {}, signal, ctx);
    expect(look.text).not.toMatch(/call see/);
    const seen = await s.tools.call(name('see'), {}, signal, ctx);
    expect(seen.isError).toBe(true);
    expect(seen.image).toBeUndefined();
    expect(seen.text).toMatch(/look/i);
  });

  it('turns a point in the picture into a point in the window, and still clicks through the gate', async () => {
    const s = pictureSetup(THIN);
    expect((await s.tools.call(name('click'), { x: 100, y: 80, in: 'picture' }, signal, ctx)).isError).toBe(true);
    await s.tools.call(name('look'), {}, signal, ctx);
    await s.tools.call(name('see'), {}, signal, ctx);
    const r = await s.tools.call(name('click'), { x: 100, y: 80, in: 'picture' }, signal, ctx);
    expect(r).toEqual({ text: 'Clicked at 125, 100.', isError: false });
    expect((await s.tools.call(name('click'), { x: 1, y: 1, in: 'screen' }, signal, ctx)).isError).toBe(true);
    expect(s.clicks).toEqual(['125,100']);
  });

  it('hints see as a read Majarra vouches for', () => {
    const { tools } = setup();
    expect(tools.hints('mcp__majarra__pc_control__see')).toEqual({ hints: { readOnly: true }, trusted: true });
  });
});

describe('PcTools open (P4-Q1)', () => {
  it('opens an allowed app through the gate, and refuses the rest', async () => {
    const opened: string[] = [];
    const driver: PcDriver = {
      foreground: () => Promise.resolve({ exe: 'spotify.exe', title: 'Spotify' }),
      passwordFocused: () => Promise.resolve(false),
      look: () => Promise.resolve(''),
      click: () => Promise.resolve(),
      type: () => Promise.resolve(),
      key: () => Promise.resolve(),
      open: (exe) => {
        opened.push(exe);
        return Promise.resolve({ id: '1:2', exe: 'Spotify.exe', title: 'Spotify' });
      },
    };
    const { control, tools } = setup(null, driver);
    const ctx = { threadId: BOT_THREAD };
    expect((await tools.call(name('open'), { app: 'spotify.exe' }, signal, ctx)).isError).toBe(true);
    control.start('dj');
    expect(await tools.call(name('open'), { app: 'spotify.exe' }, signal, ctx)).toEqual({ text: 'Opened Spotify.exe. It is in front now: call look to see it.', isError: false });
    const refused = await tools.call(name('open'), { app: 'cmd.exe' }, signal, ctx);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain('not one of the apps');
    expect((await tools.call(name('open'), { app: 7 }, signal, ctx)).isError).toBe(true);
    expect(opened).toEqual(['spotify.exe']);
    expect(tools.hints('mcp__majarra__pc_control__open')).toEqual({ hints: { readOnly: false }, trusted: true });
  });
});
