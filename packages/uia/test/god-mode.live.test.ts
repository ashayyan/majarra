/**
 * God mode (2026-12-17) on a real Windows desktop (the windows-latest CI runner), below the window:
 * a bot with no app on its allow list opens Notepad with no yes while God mode covers its chat
 * (the policy lets the step run, PcControl lets every app), a password manager stays closed, and
 * the kill switch ends both God mode and control: Notepad cannot be reached again. Skipped on
 * other systems.
 */
import { spawnSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GodMode, PcControl, PcTools } from '@majarra/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UiaDriver } from '../src/uia-driver.js';

const WINDOWS = process.platform === 'win32';
const ROOT = process.env['SystemRoot'] ?? 'C:\\Windows';
const BOT = 'helper';
const THREAD = '22222222-2222-4222-8222-222222222222';
const signal = new AbortController().signal;
const ctx = { threadId: THREAD, botId: BOT, runId: 'run', toolCallId: 'call', engine: 'claude', unattended: false, startedAt: 0, signal };

function closeNotepad(): void {
  spawnSync('taskkill', ['/IM', 'notepad.exe', '/F'], { windowsHide: true });
}

describe.runIf(WINDOWS)('God mode: a bot opens an app that is not on its list, with no yes; the kill switch ends it', () => {
  let driver: UiaDriver;
  let god: GodMode;
  let control: PcControl;
  let tools: PcTools;

  beforeAll(async () => {
    closeNotepad();
    const dir = await mkdtemp(join(tmpdir(), 'majarra-god-'));
    driver = new UiaDriver({ scriptDir: join(dir, 'pc'), systemRoot: ROOT });
    god = new GodMode({ botOf: (t) => (t === THREAD ? BOT : undefined) });
    // The allow list is empty: only God mode can let the bot use an app.
    control = new PcControl({ driver, allowedFor: () => [], everyApp: (id) => god.coversBot(id) });
    tools = new PcTools({ control, botOf: (t) => (t === THREAD ? BOT : undefined) });
  });

  afterAll(() => {
    control.stop();
    driver.close();
    closeNotepad();
  });

  it('off: control cannot even start for a bot with no app', () => {
    expect(() => control.start(BOT)).toThrow();
  });

  it('on: the step needs no yes, and Notepad opens though it is not on the list', async () => {
    god.enable({ scope: { kind: 'chat', threadId: THREAD }, minutes: 15, untilJobEnd: true, cap: 0, currency: 'SAR', phrase: 'I take the risk' });
    const step = { tool: 'mcp__majarra__pc_control__open', engineRisk: 'high' as const, input: { app: 'notepad.exe' } };
    expect(await god.judge(ctx, step)).toEqual({ action: 'allow' });
    control.start(BOT);
    const opened = await tools.call('pc_control__open', { app: 'notepad.exe' }, signal, { threadId: THREAD });
    expect(opened.isError, opened.text).toBe(false);
    // A password manager stays closed, and the policy refuses it first.
    expect(await god.judge(ctx, { ...step, input: { app: 'keepass.exe' } })).toMatchObject({ action: 'refuse', floor: 'locked_app' });
  }, 120_000);

  it('the kill switch ends God mode and control: Notepad cannot be reached again', async () => {
    god.stop(undefined, 'kill_switch');
    control.killSwitch();
    expect(god.state().sessions).toEqual([]);
    const after = await tools.call('pc_control__look', {}, signal, { threadId: THREAD });
    expect(after.isError).toBe(true);
    expect(() => control.start(BOT)).toThrow();
  }, 60_000);
});
