import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MemoryStore, openDatabase, readClaudeCodeFolder, runMigrations, SkillStore, type MemoryFact } from '@majarra/core';
import { createDefaultHandlers, NotFoundError, NotImplementedError } from '../src/handlers.js';
import { createIpcDispatcher } from '../src/ipc-router.js';

/** P2-B3: memory.* over IPC, backed by the core MemoryStore. */
const at = '2026-12-11T09:00:00.000Z';

let db: DatabaseSync;
let memory: MemoryStore;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  db.prepare("INSERT INTO bot (id, name, avatar, engine, created_at, updated_at) VALUES ('bot-a', 'A', 'a', 'claude', ?, ?)").run(
    at,
    at,
  );
  memory = new MemoryStore(db);
});
afterEach(() => db.close());

describe('memory.* handlers (P2-B3)', () => {
  it('are not implemented without a memory store', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['memory.list']({ scope: 'user' })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['memory.add']({ scope: 'user', text: 'x' })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('add, list, update (supersede) and forget', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory });
    const { fact } = await handlers['memory.add']({ scope: 'user', text: 'Lives in Riyadh' });
    expect(fact).toMatchObject({ scope: 'user', botId: null, text: 'Lives in Riyadh', source: 'user', supersededBy: null });
    await handlers['memory.add']({ scope: 'bot', botId: 'bot-a', text: 'Uses pnpm' });

    const { fact: edited } = await handlers['memory.update']({ id: fact.id, text: 'Lives in Jeddah' });
    expect((await handlers['memory.list']({ scope: 'user' })).facts.map((f) => f.text)).toEqual(['Lives in Jeddah']);
    const audit = await handlers['memory.list']({ scope: 'user', includeSuperseded: true });
    expect(audit.facts.map((f) => [f.text, f.supersededBy])).toEqual([
      ['Lives in Jeddah', null],
      ['Lives in Riyadh', edited.id],
    ]);
    expect((await handlers['memory.list']({ scope: 'bot', botId: 'bot-a' })).facts.map((f) => f.text)).toEqual([
      'Uses pnpm',
    ]);

    await expect(handlers['memory.forget']({ id: edited.id })).resolves.toEqual({ forgotten: true });
    await expect(handlers['memory.forget']({ id: edited.id })).resolves.toEqual({ forgotten: false });
    expect((await handlers['memory.list']({ scope: 'user', includeSuperseded: true })).facts).toEqual([]);
  });

  it('answers NOT_FOUND for an unknown fact or bot', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory });
    await expect(
      handlers['memory.update']({ id: '00000000-0000-4000-8000-000000000000', text: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlers['memory.add']({ scope: 'bot', botId: 'nope', text: 'x' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('memory.add', { scope: 'bot', botId: 'nope', text: 'x' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
  });

  it('sends only schema fields and drops a malformed fact', async () => {
    const good: MemoryFact = {
      id: '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60',
      scope: 'user',
      botId: null,
      text: 'ok',
      source: 'user',
      runId: null,
      createdAt: at,
      supersededBy: null,
    };
    const fake = {
      list: vi.fn(() => [{ ...good, searchText: 'leak' } as MemoryFact, { ...good, id: 'not-a-uuid' }]),
      add: vi.fn(),
      supersede: vi.fn(),
      forget: vi.fn(),
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory: fake });
    await expect(handlers['memory.list']({ scope: 'user' })).resolves.toEqual({ facts: [good] });
  });

  it('the dispatcher rejects bad payloads before the store sees them', async () => {
    const fake = { list: vi.fn(() => []), add: vi.fn(), supersede: vi.fn(), forget: vi.fn(() => false) };
    const dispatch = createIpcDispatcher(createDefaultHandlers({ appVersion: '0.0.0', memory: fake }));
    for (const [channel, payload] of [
      ['memory.list', { scope: 'bot' }],
      ['memory.list', { scope: 'user', botId: 'bot-a' }],
      ['memory.add', { scope: 'user', text: 'x'.repeat(501) }],
      ['memory.add', { scope: 'user', text: 'x', source: 'extracted', runId: 'r1' }],
      ['memory.update', { id: 'x', text: 'y' }],
      ['memory.forget', { id: '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60', cascade: true }],
    ] as const) {
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(fake.list).not.toHaveBeenCalled();
    expect(fake.add).not.toHaveBeenCalled();
    expect(fake.supersede).not.toHaveBeenCalled();
    expect(fake.forget).not.toHaveBeenCalled();
  });
});

describe('memory.importPick / importApply (P12-M2)', () => {
  const recorded: { kind: string; summary?: string; botId?: string }[] = [];
  const auditSink = {
    record: (e: { kind: string; summary?: string; botId?: string }) => {
      recorded.push({ ...e });
      return true;
    },
    list: () => ({ entries: [], nextBefore: null }) as never,
    range: () => [] as never,
  };
  const exportText = ['Lives in Riyadh', 'Always answer in English', 'Plays oud', 'Has two cats'].join('\n');
  const withPicker = (file: { name: string; text: string; tooLarge?: true } | null) =>
    createDefaultHandlers({ appVersion: '0.0.0', memory, audit: auditSink as never, pickMemoryExport: async () => file });

  beforeEach(() => {
    recorded.length = 0;
  });

  it('are not implemented without a picker, and apply needs a preview', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory });
    await expect(handlers['memory.importPick']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(
      handlers['memory.importApply']({ scope: 'user', previewId: '00000000-0000-4000-8000-000000000000', picks: [0] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('a closed dialog gives no preview', async () => {
    await expect(withPicker(null)['memory.importPick']({})).resolves.toEqual({ preview: null });
  });

  it('shows what was found, keeps only the picked facts, and logs only the count', async () => {
    const handlers = withPicker({ name: 'chatgpt-memories.txt', text: exportText });
    const { preview } = await handlers['memory.importPick']({});
    expect(preview).toMatchObject({ origin: 'chatgpt', items: ['Lives in Riyadh', 'Plays oud', 'Has two cats'], instructions: 1 });
    if (!preview) throw new Error('no preview');
    await expect(handlers['memory.importApply']({ scope: 'user', previewId: preview.id, picks: [0, 2, 2, 9] })).resolves.toEqual({
      added: 2,
    });
    const facts = (await handlers['memory.list']({ scope: 'user' })).facts;
    expect(facts.map((f) => f.text).sort()).toEqual(['Has two cats', 'Lives in Riyadh']);
    expect(facts.every((f) => f.source === 'user')).toBe(true);
    expect(recorded).toEqual([{ kind: 'bot_change', summary: 'memory: imported 2 facts' }]);
    expect(JSON.stringify(recorded)).not.toContain('Riyadh');
    // A preview is used once.
    await expect(handlers['memory.importApply']({ scope: 'user', previewId: preview.id, picks: [1] })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('keeps facts for one bot, and an unknown bot is NOT_FOUND', async () => {
    const handlers = withPicker({ name: 'facts.txt', text: exportText });
    const first = (await handlers['memory.importPick']({})).preview;
    if (!first) throw new Error('no preview');
    await handlers['memory.importApply']({ scope: 'bot', botId: 'bot-a', previewId: first.id, picks: [1] });
    expect((await handlers['memory.list']({ scope: 'bot', botId: 'bot-a' })).facts.map((f) => f.text)).toEqual(['Plays oud']);
    const second = (await handlers['memory.importPick']({})).preview;
    if (!second) throw new Error('no preview');
    await expect(
      handlers['memory.importApply']({ scope: 'bot', botId: 'nope', previewId: second.id, picks: [0] }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('keeps only the newest three previews and flags a file too large to read', async () => {
    const handlers = withPicker({ name: 'facts.txt', text: exportText });
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) ids.push((await handlers['memory.importPick']({})).preview?.id ?? '');
    await expect(handlers['memory.importApply']({ scope: 'user', previewId: ids[0] ?? '', picks: [0] })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(handlers['memory.importApply']({ scope: 'user', previewId: ids[3] ?? '', picks: [0] })).resolves.toEqual({ added: 1 });
    const big = await withPicker({ name: 'conversations.json', text: '', tooLarge: true })['memory.importPick']({});
    expect(big.preview).toMatchObject({ items: [], tooLarge: true });
  });

  it('the dispatcher refuses picks out of range', async () => {
    const dispatch = createIpcDispatcher(withPicker({ name: 'facts.txt', text: exportText }));
    await expect(
      dispatch('memory.importApply', { scope: 'user', previewId: '00000000-0000-4000-8000-000000000000', picks: [300] }),
    ).resolves.toMatchObject({ ok: false });
    await expect(
      dispatch('memory.importApply', { scope: 'user', previewId: '00000000-0000-4000-8000-000000000000', picks: [] }),
    ).resolves.toMatchObject({ ok: false });
  });
});

describe('memory.claudeCodePick / claudeCodeApply (P8-B7)', () => {
  const recorded: { kind: string; summary?: string; botId?: string }[] = [];
  const auditSink = {
    record: (e: { kind: string; summary?: string; botId?: string }) => {
      recorded.push({ ...e });
      return true;
    },
    list: () => ({ entries: [], nextBefore: null }) as never,
    range: () => [] as never,
  };
  const temps: string[] = [];
  const temp = (): string => {
    const dir = mkdtempSync(path.join(tmpdir(), 'majarra-cc-'));
    temps.push(dir);
    return dir;
  };
  const write = (root: string, rel: string, text: string) => {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  };
  let project: string;
  let skills: SkillStore;
  beforeEach(() => {
    recorded.length = 0;
    project = path.join(temp(), 'my-app');
    write(project, 'CLAUDE.md', '# Notes\nThis app ships on Sundays.\nAlways run the tests first.\nThe owner works as a data scientist.');
    write(project, '.claude/skills/deploy/SKILL.md', '---\nname: deploy\ndescription: Deploy a preview.\nallowed-tools: Bash(*)\n---\nRun the build.');
    write(project, '.claude/skills/keyed/SKILL.md', '---\nname: keyed\ndescription: Uses a key.\n---\nKey sk-live-abcdefghijklmnopqrstuvwxyz0123');
    write(project, '.claude/.credentials.json', '{}');
    skills = new SkillStore({ root: temp() });
  });
  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const handlersFor = (folder: string | null) =>
    createDefaultHandlers({
      appVersion: '0.0.0',
      memory,
      audit: auditSink as never,
      skills: { store: skills, botExists: (id) => id === 'bot-a' },
      pickClaudeCodeFolder: async () => (folder === null ? null : { folder: path.basename(folder), reading: await readClaudeCodeFolder(folder) }),
    });

  it('are not implemented without a picker; apply needs a preview', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', memory });
    await expect(handlers['memory.claudeCodePick']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(
      handlers['memory.claudeCodeApply']({ scope: 'user', previewId: '00000000-0000-4000-8000-000000000000', facts: [0], skills: [] }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(handlersFor(null)['memory.claudeCodePick']({})).resolves.toEqual({ preview: null });
  });

  it('shows facts and skills, keeps only the picked ones, marks skills imported and logs dropped keys', async () => {
    const handlers = handlersFor(project);
    const { preview } = await handlers['memory.claudeCodePick']({});
    if (!preview) throw new Error('no preview');
    expect(preview.folder).toBe('my-app');
    expect(preview.files).toEqual(['CLAUDE.md', '.claude/skills/deploy/SKILL.md', '.claude/skills/keyed/SKILL.md']);
    expect(preview.facts).toEqual(['This app ships on Sundays.', 'The owner works as a data scientist.']);
    expect(preview.instructions).toBe(1);
    expect(preview.skills.map((s) => [s.name, s.dropped, s.problem])).toEqual([
      ['deploy', ['allowed-tools'], null],
      ['keyed', [], 'secret'],
    ]);
    // Nothing kept before the person's yes.
    expect(memory.list({ scope: 'user' })).toEqual([]);
    expect(skills.list(null)).toEqual([]);

    await expect(handlers['memory.claudeCodeApply']({ scope: 'user', previewId: preview.id, facts: [1, 1, 7], skills: [0, 1] })).resolves.toEqual({
      facts: 1,
      skills: 1,
      refused: [{ name: 'keyed', problem: 'secret' }],
    });
    expect(memory.list({ scope: 'user' }).map((f) => f.text)).toEqual(['The owner works as a data scientist.']);
    const kept = skills.read('deploy', null);
    expect(kept).toMatchObject({ origin: 'imported', botId: null, body: 'Run the build.' });
    expect(recorded).toEqual([
      { kind: 'bot_change', summary: 'memory: imported 1 facts from Claude Code' },
      { kind: 'bot_change', summary: 'skills: imported 1 from Claude Code; dropped keys: allowed-tools' },
    ]);
    // A preview is used once.
    await expect(handlers['memory.claudeCodeApply']({ scope: 'user', previewId: preview.id, facts: [0], skills: [] })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("a bot's import goes to that bot; an unknown bot keeps nothing", async () => {
    const handlers = handlersFor(project);
    const first = (await handlers['memory.claudeCodePick']({})).preview;
    if (!first) throw new Error('no preview');
    await expect(handlers['memory.claudeCodeApply']({ scope: 'bot', botId: 'nope', previewId: first.id, facts: [0], skills: [0] })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(memory.list({ scope: 'user' })).toEqual([]);
    expect(skills.list(null)).toEqual([]);
    await handlers['memory.claudeCodeApply']({ scope: 'bot', botId: 'bot-a', previewId: first.id, facts: [0], skills: [0] });
    expect(memory.list({ scope: 'bot', botId: 'bot-a' }).map((f) => f.text)).toEqual(['This app ships on Sundays.']);
    expect(skills.read('deploy', 'bot-a')?.botId).toBe('bot-a');
    expect(skills.list(null)).toEqual([]);
  });
});
