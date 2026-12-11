import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { collect } from '../contract/engine-contract.js';
import { createCodexBotEngine } from '../../src/engines/codex/bot-engine.js';
import { SqliteCodexState } from '../../src/engines/codex/sqlite-codex-state.js';
import { resolveCliCommand, systemResolveDeps } from '../../src/engines/claude/resolve-claude.js';
import { MIGRATIONS, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { ThreadStore } from '../../src/store/threads.js';
import { closeFakeCodex, FAKE_APP_SERVER, fakeCodex } from './harness.js';

afterEach(closeFakeCodex);

const freshDb = () => {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return db;
};

describe('migration 15: Codex state', () => {
  it('is registered as version 15 and rolls back cleanly', () => {
    expect(MIGRATIONS[14]).toMatchObject({ version: 15, name: 'codex-state' });
    const db = freshDb();
    migrateDown(db, 14);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'codex%'").all();
    expect(tables).toEqual([]);
  });
});

describe('SqliteCodexState', () => {
  it('keeps the Codex thread id and fingerprint per thread, and drops them with the thread', () => {
    const db = freshDb();
    const threads = new ThreadStore(db);
    const t = threads.create({ title: 'x' });
    const state = new SqliteCodexState(db);
    state.setThread(t.id, 'thr_1', 'fp1');
    expect(state.getStoredThread(t.id)).toEqual({ codexThreadId: 'thr_1', fingerprint: 'fp1' });
    state.setThread(t.id, 'thr_2');
    expect(state.getStoredThread(t.id)).toEqual({ codexThreadId: 'thr_2' });
    expect(state.getThread(t.id)).toBe('thr_2');
    db.prepare('DELETE FROM thread WHERE id = ?').run(t.id);
    expect(state.getThread(t.id)).toBeUndefined();
  });

  it('ignores a write for a thread that no longer exists, and deletes on request', () => {
    const db = freshDb();
    const state = new SqliteCodexState(db);
    state.setThread('gone', 'thr_x');
    expect(state.getThread('gone')).toBeUndefined();
    const t = new ThreadStore(db).create({ title: 'x' });
    state.setThread(t.id, 'thr_y');
    state.deleteThread(t.id);
    expect(state.getThread(t.id)).toBeUndefined();
  });

  it('stores only the plan snapshot fields, and reads a damaged row as no plan', () => {
    const db = freshDb();
    const state = new SqliteCodexState(db);
    expect(state.plan()).toBeNull();
    const plan = {
      accountType: 'chatgpt',
      planType: 'plus',
      primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1_800_000_000 },
      secondary: null,
      limitReached: null,
      updatedAt: 1_700_000_000_000,
    };
    state.setPlan({ ...plan, email: 'a@b.c' } as typeof plan);
    expect(state.plan()).toEqual(plan);
    expect(JSON.stringify(db.prepare('SELECT plan_json FROM codex_plan').get())).not.toContain('a@b.c');
    db.prepare("UPDATE codex_plan SET plan_json = 'not json'").run();
    expect(state.plan()).toBeNull();
  });

  it('lets the next app start resume the Codex thread instead of starting a new one', async () => {
    const db = freshDb();
    const t = new ThreadStore(db).create({ title: 'x' });
    const first = fakeCodex({ state: new SqliteCodexState(db) });
    await collect(first.engine, 'plain', { threadId: t.id });
    await first.engine.closeAll();
    const codexId = new SqliteCodexState(db).getThread(t.id);
    expect(codexId).toMatch(/^thr_/);

    const second = fakeCodex({ state: new SqliteCodexState(db) });
    await collect(second.engine, 'plain', { threadId: t.id });
    const sent = second.received().filter((r) => r.msg.method === 'thread/resume');
    expect(sent[0]?.msg.params).toMatchObject({ threadId: codexId });
  });
});

describe('finding the Codex CLI', () => {
  const win = (files: string[], shim?: string) => ({
    platform: 'win32' as const,
    env: { Path: 'C:\\Windows;C:\\Users\\a\\AppData\\Roaming\\npm;C:\\Program Files\\nodejs', USERPROFILE: 'C:\\Users\\a' },
    homedir: 'C:\\Users\\a',
    isFile: (f: string) => files.includes(f),
    readText: (f: string) => (f.endsWith('codex.cmd') ? (shim ?? null) : null),
  });

  it('follows npm\'s codex.cmd to node and its codex.js, so no shell is needed', () => {
    const npm = 'C:\\Users\\a\\AppData\\Roaming\\npm';
    const js = `${npm}\\node_modules\\@openai\\codex\\bin\\codex.js`;
    const shim = `@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n)`;
    expect(resolveCliCommand('codex', win([`${npm}\\codex.cmd`, js, 'C:\\Program Files\\nodejs\\node.exe'], shim))).toEqual({
      command: 'C:\\Program Files\\nodejs\\node.exe',
      prefixArgs: [js],
    });
  });

  it('prefers codex.exe when it is on PATH', () => {
    expect(resolveCliCommand('codex', win(['C:\\Windows\\codex.exe']))).toEqual({ command: 'C:\\Windows\\codex.exe', prefixArgs: [] });
  });

  it('starts the installed CLI as the codex engine and reports it ready', async () => {
    if (process.platform === 'win32') return;
    const dir = mkdtempSync(path.join(tmpdir(), 'majarra-codex-bin-'));
    const bin = path.join(dir, 'codex');
    writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_APP_SERVER}" "$@"\n`);
    chmodSync(bin, 0o755);
    const engine = createCodexBotEngine({ resolveDeps: systemResolveDeps({ PATH: dir }, '/nonexistent'), cwd: dir });
    try {
      expect(engine.id).toBe('codex');
      expect((await engine.detect()).state).toBe('ready');
    } finally {
      await engine.closeAll();
    }
  });

  it('still builds when the CLI is not installed; the first turn then says it is missing', async () => {
    const engine = createCodexBotEngine({ resolveDeps: systemResolveDeps({ PATH: '/nonexistent' }, '/nonexistent') });
    try {
      expect((await engine.detect()).state).toBe('not_installed');
    } finally {
      await engine.closeAll();
    }
  });
});
