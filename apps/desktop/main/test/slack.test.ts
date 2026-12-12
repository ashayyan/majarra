import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SlackBridge } from '@majarra/core';
import { SlackRuleError } from '../src/ipc-router.js';
import { SLACK_APP_TOKEN_LABEL, SLACK_BOT_TOKEN_LABEL, createSlack, readSlackSaved, type SlackVault } from '../src/slack.js';

// Built at run time so no token-shaped text sits in the source (secret scanners).
const APP = ['xapp', 'TEST', 'NOTAREALTOKEN00'].join('-');
const BOT = ['xoxb', 'TEST', 'NOTAREALTOKEN00'].join('-');
const OWNER = 'U012ABCDEF';
const BOT_ID = '00000000-0000-4000-8000-000000000001';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function setup(clip = '') {
  const dir = mkdtempSync(path.join(tmpdir(), 'majarra-slack-'));
  dirs.push(dir);
  const store = new Map<string, string>();
  const vault: SlackVault = {
    get: (l) => store.get(l) ?? null,
    put: async (l, v) => void store.set(l, v),
    has: (l) => store.has(l),
    delete: (l) => store.delete(l),
  };
  const clipboard = { text: clip };
  const bridges: { ownerId: string; botId: string | null; bridge: SlackBridge }[] = [];
  const log = vi.fn();
  const audit = vi.fn();
  const make = () =>
    createSlack({
      dataDir: dir,
      vault: () => vault,
      readClipboard: async () => clipboard.text,
      clearClipboard: () => {
        clipboard.text = '';
      },
      makeBridge: (ownerId, botId) => {
        const bridge = {
          start: vi.fn(),
          stop: vi.fn(),
          runEnded: vi.fn(),
          state: () => 'connecting' as const,
          failure: () => null,
        } as unknown as SlackBridge;
        bridges.push({ ownerId, botId, bridge });
        return bridge;
      },
      botExists: (id) => id === BOT_ID,
      log,
      audit,
    });
  return { dir, store, clipboard, bridges, log, audit, make };
}

describe('readSlackSaved', () => {
  it('reads only a well-formed choice', () => {
    expect(readSlackSaved({ enabled: true, ownerId: OWNER, botId: null })).toEqual({ enabled: true, ownerId: OWNER, botId: null });
    expect(readSlackSaved({ enabled: true, ownerId: 'nope', botId: null })).toBeNull();
    expect(readSlackSaved({ enabled: true, ownerId: OWNER, botId: '../x' })).toBeNull();
    expect(readSlackSaved(null)).toBeNull();
  });
});

describe('createSlack (P12-I1)', () => {
  it('starts off, with no tokens and nothing saved', () => {
    const t = setup();
    expect(t.make().get()).toEqual({
      enabled: false,
      ownerId: '',
      botId: null,
      appToken: false,
      botToken: false,
      state: 'off',
      failure: null,
    });
  });

  it('takes a token from the clipboard only when it has the right shape, then clears the clipboard', async () => {
    const t = setup('not a token');
    const slack = t.make();
    await expect(slack.pasteToken('bot')).rejects.toThrow(SlackRuleError);
    expect(t.store.size).toBe(0);
    expect(t.clipboard.text).toBe('not a token');
    t.clipboard.text = APP;
    await expect(slack.pasteToken('bot')).rejects.toMatchObject({ code: 'SLACK_TOKEN_SHAPE' });
    expect((await slack.pasteToken('app')).appToken).toBe(true);
    expect(t.store.get(SLACK_APP_TOKEN_LABEL)).toBe(APP);
    expect(t.clipboard.text).toBe('');
    await expect(slack.pasteToken('bot')).rejects.toMatchObject({ code: 'SLACK_CLIPBOARD_EMPTY' });
    t.clipboard.text = `  ${BOT}\n`;
    expect((await slack.pasteToken('bot')).botToken).toBe(true);
    expect(t.audit).toHaveBeenCalledWith('secret_put', 'Slack bot token');
    expect(JSON.stringify(t.log.mock.calls)).not.toContain('xoxb');
  });

  it('turns on only with an owner and both tokens, and remembers the choice', () => {
    const t = setup();
    const slack = t.make();
    expect(() => slack.set({ enabled: true, ownerId: '', botId: null })).toThrow(expect.objectContaining({ code: 'SLACK_NEEDS_OWNER' }));
    expect(() => slack.set({ enabled: true, ownerId: OWNER, botId: null })).toThrow(expect.objectContaining({ code: 'SLACK_NEEDS_TOKENS' }));
    t.store.set(SLACK_APP_TOKEN_LABEL, APP);
    t.store.set(SLACK_BOT_TOKEN_LABEL, BOT);
    const view = slack.set({ enabled: true, ownerId: OWNER, botId: BOT_ID });
    expect(view).toMatchObject({ enabled: true, ownerId: OWNER, botId: BOT_ID, state: 'connecting' });
    expect(t.bridges).toHaveLength(1);
    expect(t.bridges[0]).toMatchObject({ ownerId: OWNER, botId: BOT_ID });
    const saved = JSON.parse(readFileSync(path.join(t.dir, 'settings.json'), 'utf8')) as Record<string, unknown>;
    expect(saved.slack).toEqual({ enabled: true, ownerId: OWNER, botId: BOT_ID });
    expect(JSON.stringify(saved)).not.toContain('xoxb');

    // A new Majarra reads the choice and starts listening again.
    const again = t.make();
    again.start();
    expect(t.bridges).toHaveLength(2);
  });

  it('passes the end of a run to the bridge, and forget deletes both tokens', () => {
    const t = setup();
    t.store.set(SLACK_APP_TOKEN_LABEL, APP);
    t.store.set(SLACK_BOT_TOKEN_LABEL, BOT);
    const slack = t.make();
    slack.set({ enabled: true, ownerId: OWNER, botId: '00000000-0000-4000-8000-000000000009' });
    // A bot that is gone answers as a plain chat.
    expect(t.bridges[0]?.botId).toBeNull();
    slack.runEnded('r1');
    const bridge = t.bridges[0]?.bridge;
    expect(bridge?.runEnded).toHaveBeenCalledWith('r1');
    const view = slack.forget();
    expect(bridge?.stop).toHaveBeenCalled();
    expect(view).toMatchObject({ enabled: false, appToken: false, botToken: false, state: 'off' });
    expect(t.audit).toHaveBeenCalledWith('secret_delete', 'Slack tokens');
  });
});
