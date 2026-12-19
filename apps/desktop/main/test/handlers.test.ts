import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { IPC_CHANNELS, type RunEventPayload } from '@majarra/shared';
import {
  BotStore,
  FakeEngine,
  Orchestrator,
  SecretStore,
  ThreadStore,
  openDatabase,
  runMigrations,
  type SecretCipher,
} from '@majarra/core';
import {
  BusyError,
  createDefaultHandlers,
  NotFoundError,
  NotImplementedError,
  SecretUnavailableError,
} from '../src/handlers.js';

describe('createDefaultHandlers without a store', () => {
  const handlers = createDefaultHandlers({ appVersion: '0.0.0' });

  it('covers every allowlisted channel', () => {
    expect(Object.keys(handlers).sort()).toEqual([...IPC_CHANNELS].sort());
  });

  it('answers app.ping with the nonce and version', async () => {
    await expect(handlers['app.ping']({ nonce: 'abc' })).resolves.toEqual({
      pong: true,
      nonce: 'abc',
      version: '0.0.0',
    });
  });

  it('marks thread handlers as not implemented yet', async () => {
    await expect(handlers['thread.list']({})).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('marks engine.detect as not implemented without a detector', async () => {
    await expect(handlers['engine.detect']({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});

describe('engine.detect', () => {
  it('answers with the detector result', async () => {
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      detectEngine: async () => ({ state: 'signed_out', version: '2.1.337' }),
    });
    await expect(handlers['engine.detect']({})).resolves.toEqual({ state: 'signed_out', version: '2.1.337' });
  });

  it('passes on only state and version, whatever else the detector returns', async () => {
    const leaky = { state: 'ready', version: '2.1.337', email: 'huda@example.com', token: 'sk-ant-x' };
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      detectEngine: async () => leaky as unknown as { state: 'ready'; version: string },
    });
    await expect(handlers['engine.detect']({})).resolves.toEqual({ state: 'ready', version: '2.1.337' });
  });

  it('reports not_installed when the detector fails', async () => {
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      detectEngine: async () => {
        throw new Error('spawn EPERM');
      },
    });
    await expect(handlers['engine.detect']({})).resolves.toEqual({ state: 'not_installed' });
  });
});

describe('engine.installed (P3-B6)', () => {
  it('answers no engines when main has no way to look', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['engine.installed']({})).resolves.toEqual({ engines: [] });
  });

  it('answers the engine ids found installed, and passes on nothing but known bot engines', async () => {
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      installedEngines: () => ['opencode', '/home/huda/.opencode/bin/opencode', 'qwen', 'copilot', 'opencode'],
    });
    await expect(handlers['engine.installed']({})).resolves.toEqual({ engines: ['opencode', 'copilot'] });
  });

  it('answers no engines when looking fails', async () => {
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      installedEngines: () => {
        throw new Error('EACCES');
      },
    });
    await expect(handlers['engine.installed']({})).resolves.toEqual({ engines: [] });
  });
});

describe('createDefaultHandlers with a thread store', () => {
  let db: DatabaseSync;
  let handlers: ReturnType<typeof createDefaultHandlers>;

  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    handlers = createDefaultHandlers({ appVersion: '0.0.0', threads: new ThreadStore(db) });
  });
  afterEach(() => db.close());

  it('creates, lists, sends to and reads back a thread', async () => {
    const created = await handlers['thread.create']({ title: 'أول محادثة' });
    await expect(handlers['thread.list']({})).resolves.toEqual([created]);

    const message = await handlers['thread.send']({ threadId: created.id, text: 'مرحبا' });
    expect(message).toMatchObject({ threadId: created.id, role: 'user', text: 'مرحبا' });

    await expect(handlers['thread.get']({ threadId: created.id })).resolves.toMatchObject({
      id: created.id,
      title: 'أول محادثة',
      messages: [message],
    });
  });

  it('returns null for an unknown thread', async () => {
    await expect(handlers['thread.get']({ threadId: '0f8fad5b-d9cb-469f-a165-70867728950e' })).resolves.toBeNull();
  });

  it('pages history with limit and before (P1.5-F2)', async () => {
    const created = await handlers['thread.create']({ title: 't' });
    const sent: { id: string }[] = [];
    for (let i = 0; i < 5; i++) sent.push(await handlers['thread.send']({ threadId: created.id, text: `m${i}` }));
    const newest = await handlers['thread.get']({ threadId: created.id, limit: 2 });
    expect(newest).toMatchObject({ hasMore: true, messages: [{ text: 'm3' }, { text: 'm4' }] });
    const older = await handlers['thread.get']({ threadId: created.id, limit: 10, before: (sent[3] as { id: string }).id });
    expect(older).toMatchObject({ hasMore: false });
    expect(older?.messages.map((m) => m.text)).toEqual(['m0', 'm1', 'm2']);
  });

  it('thread.setModel changes a plain chat\'s model for its later messages (P8-F2 /model)', async () => {
    const created = await handlers['thread.create']({ title: 't' });
    await expect(handlers['thread.setModel']({ threadId: created.id, model: 'haiku' })).resolves.toMatchObject({ id: created.id, model: 'haiku' });
    const back = await handlers['thread.setModel']({ threadId: created.id, model: null });
    expect(back).not.toHaveProperty('model');
    await expect(handlers['thread.setModel']({ threadId: '0f8fad5b-d9cb-469f-a165-70867728950e', model: 'opus' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('thread.setModel refuses a bot\'s chat: its bot editor sets the model', async () => {
    const bot = new BotStore(db).create({ name: 'Mine', avatar: 'gold' });
    const created = await handlers['thread.create']({ title: 't', botId: bot.id });
    await expect(handlers['thread.setModel']({ threadId: created.id, model: 'opus' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("thread.setMode changes a chat's mode after it started, a bot's chat too", async () => {
    const created = await handlers['thread.create']({ title: 't' });
    await expect(handlers['thread.setMode']({ threadId: created.id, mode: 'ask_always' })).resolves.toMatchObject({ id: created.id, mode: 'ask_always' });
    const bot = new BotStore(db).create({ name: 'Mine', avatar: 'gold' });
    const forBot = await handlers['thread.create']({ title: 't', botId: bot.id, mode: 'full_access' });
    const back = await handlers['thread.setMode']({ threadId: forBot.id, mode: null });
    expect(back).not.toHaveProperty('mode');
    await expect(handlers['thread.setMode']({ threadId: '0f8fad5b-d9cb-469f-a165-70867728950e', mode: 'ask_risky' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('tool.get answers null for an unknown tool run (P1.5-F2)', async () => {
    await expect(handlers['tool.get']({ toolRunId: '0f8fad5b-d9cb-469f-a165-70867728950e' })).resolves.toBeNull();
  });

  it('without an orchestrator, a send only stores the message', async () => {
    const created = await handlers['thread.create']({ title: 't' });
    await handlers['thread.send']({ threadId: created.id, text: 'plain' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM run').get()).toEqual({ n: 0 });
  });

  it('reports a send to an unknown thread as not found', async () => {
    await expect(
      handlers['thread.send']({ threadId: '0f8fad5b-d9cb-469f-a165-70867728950e', text: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('createDefaultHandlers with an orchestrator', () => {
  let db: DatabaseSync;
  let threads: ThreadStore;
  let orchestrator: Orchestrator;
  let pushed: RunEventPayload[];
  let handlers: ReturnType<typeof createDefaultHandlers>;

  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    threads = new ThreadStore(db);
    pushed = [];
    orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: (p) => pushed.push(p) });
    handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
  });
  afterEach(async () => {
    await orchestrator.cancelAll();
    db.close();
  });

  it('answers thread.send with the user message and streams the reply into the store', async () => {
    const created = await handlers['thread.create']({ title: 't' });
    const message = await handlers['thread.send']({ threadId: created.id, text: 'plain' });
    expect(message).toMatchObject({ threadId: created.id, role: 'user', text: 'plain' });

    await vi.waitFor(() => expect(pushed.at(-1)?.event.type).toBe('result'));
    const detail = await handlers['thread.get']({ threadId: created.id });
    expect(detail?.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
  });

  it('a /model change after the first reply reaches the next turn, and its run and usage name the new model (P3-Q1)', async () => {
    await orchestrator.cancelAll();
    orchestrator = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      onEvent: (p) => pushed.push(p),
      threadChoiceFor: (id) => threads.choice(id),
    });
    handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const created = await handlers['thread.create']({ title: 't' });
    const ended = (): number => pushed.filter((p) => p.event.type === 'result').length;

    await handlers['thread.send']({ threadId: created.id, text: 'plain' });
    await vi.waitFor(() => expect(ended()).toBe(1));
    await handlers['thread.setModel']({ threadId: created.id, model: 'sonnet' });
    await handlers['thread.send']({ threadId: created.id, text: 'plain' });
    await vi.waitFor(() => expect(ended()).toBe(2));

    expect(db.prepare('SELECT model FROM run ORDER BY started_at, rowid').all()).toEqual([{ model: null }, { model: 'sonnet' }]);
    expect(db.prepare('SELECT model FROM usage_event ORDER BY created_at, rowid').all()).toEqual([{ model: null }, { model: 'sonnet' }]);
  });

  it('reports a second send while a reply is running as busy', async () => {
    const created = await handlers['thread.create']({ title: 't' });
    await handlers['thread.send']({ threadId: created.id, text: 'slow' });
    await expect(handlers['thread.send']({ threadId: created.id, text: 'again' })).rejects.toBeInstanceOf(BusyError);
  });

  it('reports a send to an unknown thread as not found', async () => {
    await expect(
      handlers['thread.send']({ threadId: '0f8fad5b-d9cb-469f-a165-70867728950e', text: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(pushed).toEqual([]);
  });
});

describe('approval.decide', () => {
  let db: DatabaseSync;
  let threads: ThreadStore;
  let pushed: RunEventPayload[];
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    threads = new ThreadStore(db);
    pushed = [];
  });
  afterEach(() => db.close());

  it('is not implemented without an orchestrator', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads });
    await expect(handlers['approval.decide']({ approvalId: 'ap-shell', decision: 'deny' })).rejects.toBeInstanceOf(
      NotImplementedError,
    );
  });

  it('denies a pending approval and reports the decision', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: (p) => pushed.push(p) });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const thread = threads.create({ title: 't' });
    await handlers['thread.send']({ threadId: thread.id, text: 'approval' });
    await vi.waitFor(() => expect(pushed.some((p) => p.event.type === 'approval_request')).toBe(true));

    const request = pushed.find((p) => p.event.type === 'approval_request')?.event;
    const approvalId = request?.type === 'approval_request' ? request.approvalId : '';
    expect(approvalId).not.toBe('ap-shell');

    await expect(handlers['approval.decide']({ approvalId, decision: 'deny' })).resolves.toEqual({
      approvalId,
      decision: 'denied',
    });
    await vi.waitFor(() => expect(pushed.at(-1)?.event.type).toBe('result'));
  });

  it('answers NOT_FOUND for an approval that is not pending', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    await expect(handlers['approval.decide']({ approvalId: 'ap-none', decision: 'approve' })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('Always allow (P12-L2)', () => {
  const stub = (over: Record<string, unknown>) => over as unknown as Orchestrator;
  let db: DatabaseSync;
  let threads: ThreadStore;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    threads = new ThreadStore(db);
  });
  afterEach(() => db.close());

  it('approval.decide with always saves the rule through the orchestrator', async () => {
    const decideAlways = vi.fn(async () => ({ outcome: 'approved' as const, saved: true }));
    const decide = vi.fn();
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator: stub({ decideAlways, decide }) });
    await expect(handlers['approval.decide']({ approvalId: 'ap-1', decision: 'approve', always: true })).resolves.toEqual({
      approvalId: 'ap-1',
      decision: 'approved',
      saved: true,
    });
    expect(decideAlways).toHaveBeenCalledWith('ap-1');
    expect(decide).not.toHaveBeenCalled();
  });

  it('a Deny never saves a rule, even with always', async () => {
    const decideAlways = vi.fn();
    const decide = vi.fn(async () => 'denied' as const);
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator: stub({ decideAlways, decide }) });
    await expect(handlers['approval.decide']({ approvalId: 'ap-1', decision: 'deny', always: true })).resolves.toEqual({
      approvalId: 'ap-1',
      decision: 'denied',
    });
    expect(decideAlways).not.toHaveBeenCalled();
  });

  it('approval.alwaysOffer answers the scope, and the rule list can be read and trimmed', async () => {
    const scope = { kind: 'command' as const, tool: 'Bash', value: 'npm test' };
    const rule = { id: '00000000-0000-4000-8000-000000000001', botId: 'bot-a', scope, effect: 'allow' as const, createdAt: '2026-12-12T00:00:00.000Z' };
    const remove = vi.fn(() => true);
    const handlers = createDefaultHandlers({
      appVersion: '0.0.0',
      threads,
      orchestrator: stub({ alwaysOffer: vi.fn(() => scope) }),
      allowRules: { list: () => [rule], add: vi.fn(), remove },
    });
    await expect(handlers['approval.alwaysOffer']({ approvalId: 'ap-1' })).resolves.toEqual({ scope });
    await expect(handlers['settings.listAllowRules']({})).resolves.toEqual({ rules: [rule] });
    await expect(handlers['settings.removeAllowRule']({ id: rule.id })).resolves.toEqual({ removed: true });
    expect(remove).toHaveBeenCalledWith(rule.id);
  });

  it('settings.addAskRule saves an Ask first rule, and answers null when 20 are kept (P12-L4)', async () => {
    const scope = { kind: 'host' as const, tool: 'browser_navigate', value: 'shop.example' };
    const saved = { id: '00000000-0000-4000-8000-000000000002', botId: null, scope, effect: 'ask' as const, createdAt: '2026-12-12T00:00:00.000Z' };
    const add = vi.fn().mockReturnValueOnce(saved).mockReturnValueOnce('full');
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, allowRules: { list: () => [], add, remove: vi.fn() } });
    await expect(handlers['settings.addAskRule']({ botId: null, scope })).resolves.toEqual({ rule: saved });
    expect(add).toHaveBeenCalledWith(null, scope, 'ask');
    await expect(handlers['settings.addAskRule']({ botId: null, scope })).resolves.toEqual({ rule: null });
  });

  it('approval.privateCheck answers the kinds found in a public post (P12-L9)', async () => {
    const privateCheck = vi.fn(() => ['email', 'phone']);
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator: stub({ privateCheck }) });
    await expect(handlers['approval.privateCheck']({ approvalId: 'ap-1' })).resolves.toEqual({ kinds: ['email', 'phone'] });
    expect(privateCheck).toHaveBeenCalledWith('ap-1');
    await expect(createDefaultHandlers({ appVersion: '0.0.0' })['approval.privateCheck']({ approvalId: 'ap-1' })).rejects.toBeInstanceOf(
      NotImplementedError,
    );
  });

  it('answers NOT_IMPLEMENTED without an orchestrator or a rule store', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['approval.alwaysOffer']({ approvalId: 'ap-1' })).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['settings.listAllowRules']({})).rejects.toBeInstanceOf(NotImplementedError);
  });
});

describe('approval.listPending (P1-B9)', () => {
  let db: DatabaseSync;
  let threads: ThreadStore;
  let pushed: RunEventPayload[];
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    threads = new ThreadStore(db);
    pushed = [];
  });
  afterEach(() => db.close());

  const approvalIdOf = (threadId: string): string => {
    const ev = pushed.find((p) => p.threadId === threadId && p.event.type === 'approval_request')?.event;
    return ev?.type === 'approval_request' ? ev.approvalId : '';
  };

  it('is not implemented without an orchestrator', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    await expect(createDefaultHandlers({ appVersion: '0.0.0' })['approval.listPending']({ threadId: id })).rejects.toBeInstanceOf(
      NotImplementedError,
    );
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads });
    await expect(handlers['approval.listPending']({ threadId: id })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it("lists the thread's waiting approval with the card fields, and drops it once decided", async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: (p) => pushed.push(p) });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const thread = threads.create({ title: 't' });
    const other = threads.create({ title: 'o' });
    await handlers['thread.send']({ threadId: thread.id, text: 'approval' });
    await vi.waitFor(() => expect(approvalIdOf(thread.id)).not.toBe(''));
    const { id: runId } = db.prepare('SELECT id FROM run').get() as { id: string };

    await expect(handlers['approval.listPending']({ threadId: thread.id })).resolves.toEqual({
      approvals: [
        { approvalId: approvalIdOf(thread.id), runId, toolCallId: 'tc-shell', tool: 'shell', summary: 'dir', risk: 'high' },
      ],
    });
    await expect(handlers['approval.listPending']({ threadId: other.id })).resolves.toEqual({ approvals: [] });

    await handlers['approval.decide']({ approvalId: approvalIdOf(thread.id), decision: 'deny' });
    await expect(handlers['approval.listPending']({ threadId: thread.id })).resolves.toEqual({ approvals: [] });
    await orchestrator.cancelAll();
  });

  it('passes on only the card fields, whatever else the orchestrator returns', async () => {
    const leaky = {
      pendingApprovals: () => [
        {
          approvalId: 'ap-1',
          runId: 'run-1',
          toolCallId: 'tc-1',
          tool: 'Bash',
          summary: 'ls',
          risk: 'high',
          input: { token: 'sk-ant-x' },
        },
      ],
    } as unknown as Orchestrator;
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator: leaky });
    const answer = await handlers['approval.listPending']({ threadId: threads.create({ title: 't' }).id });
    expect(answer).toEqual({
      approvals: [{ approvalId: 'ap-1', runId: 'run-1', toolCallId: 'tc-1', tool: 'Bash', summary: 'ls', risk: 'high' }],
    });
    expect(JSON.stringify(answer)).not.toContain('sk-ant-x');
  });

  it('an unknown thread is NOT_FOUND', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    await expect(
      handlers['approval.listPending']({ threadId: '00000000-0000-4000-8000-000000000000' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('run.reportPaint (P1.5-B5)', () => {
  let db: DatabaseSync;
  let threads: ThreadStore;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    threads = new ThreadStore(db);
  });
  afterEach(() => db.close());

  it('is not implemented without an orchestrator', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads });
    await expect(handlers['run.reportPaint']({ runId: 'r1' })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('records the first paint of a run once, and ignores unknown runs', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const thread = threads.create({ title: 't' });
    await handlers['thread.send']({ threadId: thread.id, text: 'plain' });
    const { id: runId } = db.prepare('SELECT id FROM run').get() as { id: string };

    await expect(handlers['run.reportPaint']({ runId })).resolves.toEqual({ recorded: true });
    await expect(handlers['run.reportPaint']({ runId })).resolves.toEqual({ recorded: false });
    await expect(handlers['run.reportPaint']({ runId: 'nope' })).resolves.toEqual({ recorded: false });
    const row = db.prepare('SELECT t_first_paint FROM run WHERE id = ?').get(runId) as { t_first_paint: number | null };
    expect(row.t_first_paint).toEqual(expect.any(Number));
    await orchestrator.cancelAll();
  });

  it('awaits the E2E-only beforePaintReport hook before recording (P1.5-Q1)', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator, beforePaintReport: () => gate });
    const thread = threads.create({ title: 't' });
    await handlers['thread.send']({ threadId: thread.id, text: 'plain' });
    const { id: runId } = db.prepare('SELECT id FROM run').get() as { id: string };
    const paint = () => (db.prepare('SELECT t_first_paint FROM run WHERE id = ?').get(runId) as { t_first_paint: number | null }).t_first_paint;

    const reported = handlers['run.reportPaint']({ runId });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(paint()).toBeNull();
    release();
    await expect(reported).resolves.toEqual({ recorded: true });
    expect(paint()).toEqual(expect.any(Number));
    await orchestrator.cancelAll();
  });
});

describe('engine.prewarm (P1.5-B4)', () => {
  let db: DatabaseSync;
  let threads: ThreadStore;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    threads = new ThreadStore(db);
  });
  afterEach(() => db.close());

  const warmingEngine = (warmed: string[]): FakeEngine =>
    Object.assign(new FakeEngine(), {
      prewarm: async ({ threadId }: { threadId: string }) => {
        warmed.push(threadId);
        return true;
      },
    });

  it('is not implemented without an orchestrator', async () => {
    await expect(createDefaultHandlers({ appVersion: '0.0.0' })['engine.prewarm']({ threadId: 'x' })).rejects.toBeInstanceOf(
      NotImplementedError,
    );
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads });
    await expect(handlers['engine.prewarm']({ threadId: 'x' })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('warms the thread through the orchestrator and writes nothing', async () => {
    const warmed: string[] = [];
    const orchestrator = new Orchestrator({ db, threads, engine: warmingEngine(warmed), onEvent: () => undefined });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const thread = threads.create({ title: 't' });
    await expect(handlers['engine.prewarm']({ threadId: thread.id })).resolves.toEqual({ warmed: true });
    expect(warmed).toEqual([thread.id]);
    expect(db.prepare('SELECT COUNT(*) AS n FROM run').get()).toEqual({ n: 0 });
  });

  it('answers warmed: false for an engine that cannot prewarm', async () => {
    const orchestrator = new Orchestrator({ db, threads, engine: new FakeEngine(), onEvent: () => undefined });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    const thread = threads.create({ title: 't' });
    await expect(handlers['engine.prewarm']({ threadId: thread.id })).resolves.toEqual({ warmed: false });
  });

  it('an unknown thread is NOT_FOUND', async () => {
    const warmed: string[] = [];
    const orchestrator = new Orchestrator({ db, threads, engine: warmingEngine(warmed), onEvent: () => undefined });
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator });
    await expect(
      handlers['engine.prewarm']({ threadId: '00000000-0000-4000-8000-000000000000' }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(warmed).toEqual([]);
  });
});

describe('run.stopAll and run.cancel (P1-B7)', () => {
  let db: DatabaseSync;
  let threads: ThreadStore;
  let pushed: RunEventPayload[];
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
    threads = new ThreadStore(db);
    pushed = [];
  });
  afterEach(() => db.close());

  const make = (engine = new FakeEngine()) => {
    const orchestrator = new Orchestrator({ db, threads, engine, onEvent: (p) => pushed.push(p) });
    return { orchestrator, handlers: createDefaultHandlers({ appVersion: '0.0.0', threads, orchestrator }) };
  };
  const lastEvent = (threadId: string) => pushed.filter((p) => p.threadId === threadId).at(-1)?.event;

  it('without an orchestrator there is nothing to stop: answers, never throws', async () => {
    for (const handlers of [
      createDefaultHandlers({ appVersion: '0.0.0' }),
      createDefaultHandlers({ appVersion: '0.0.0', threads }),
    ]) {
      await expect(handlers['run.stopAll']({})).resolves.toEqual({ stopped: 0 });
      await expect(handlers['run.cancel']({ threadId: '00000000-0000-4000-8000-000000000000' })).resolves.toEqual({
        cancelled: false,
      });
    }
  });

  it('run.stopAll ends every running turn as cancelled and says how many', async () => {
    const { handlers } = make();
    const [a, b] = [threads.create({ title: 'a' }), threads.create({ title: 'b' })];
    await handlers['thread.send']({ threadId: a.id, text: 'slow' });
    await handlers['thread.send']({ threadId: b.id, text: 'slow' });
    await expect(handlers['run.stopAll']({})).resolves.toEqual({ stopped: 2 });
    for (const t of [a, b]) expect(lastEvent(t.id)).toMatchObject({ type: 'result', status: 'cancelled' });
    await expect(handlers['run.stopAll']({})).resolves.toEqual({ stopped: 0 });
  });

  it('run.stopAll never throws to the renderer', async () => {
    const { orchestrator, handlers } = make();
    vi.spyOn(orchestrator, 'stopAll').mockRejectedValue(new Error('boom'));
    await expect(handlers['run.stopAll']({})).resolves.toEqual({ stopped: 0 });
  });

  it("run.cancel cancels only that thread's turn", async () => {
    const { handlers } = make();
    const [a, b] = [threads.create({ title: 'a' }), threads.create({ title: 'b' })];
    await handlers['thread.send']({ threadId: a.id, text: 'slow' });
    await handlers['thread.send']({ threadId: b.id, text: 'slow' });
    await expect(handlers['run.cancel']({ threadId: a.id })).resolves.toEqual({ cancelled: true });
    await vi.waitFor(() => expect(lastEvent(a.id)).toMatchObject({ type: 'result', status: 'cancelled' }));
    expect(lastEvent(b.id)?.type).not.toBe('result');
    await vi.waitFor(() => expect(lastEvent(b.id)).toMatchObject({ type: 'result', status: 'completed' }), {
      timeout: 3_000,
    });
  });

  it('run.cancel for a thread with nothing running answers cancelled: false', async () => {
    const { handlers } = make();
    const thread = threads.create({ title: 't' });
    await expect(handlers['run.cancel']({ threadId: thread.id })).resolves.toEqual({ cancelled: false });
  });
});

describe('settings.getLocale / settings.setLocale (D21)', () => {
  it('are not implemented without locale settings', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['settings.getLocale']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['settings.setLocale']({ locale: 'en' })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('read and save the locale, with or without a thread store', async () => {
    let saved: 'ar' | 'en' = 'ar';
    const locale = { get: () => saved, set: (l: 'ar' | 'en') => (saved = l) };
    for (const handlers of [
      createDefaultHandlers({ appVersion: '0.0.0', locale }),
      createDefaultHandlers({ appVersion: '0.0.0', locale, threads: {} as ThreadStore }),
    ]) {
      saved = 'ar';
      await expect(handlers['settings.getLocale']({})).resolves.toEqual({ locale: 'ar' });
      await expect(handlers['settings.setLocale']({ locale: 'en' })).resolves.toEqual({ locale: 'en' });
      expect(saved).toBe('en');
      await expect(handlers['settings.getLocale']({})).resolves.toEqual({ locale: 'en' });
    }
  });
});

describe('settings.getYesRules / settings.setYesRules (P12-L1)', () => {
  it('are not implemented without the settings', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['settings.getYesRules']({})).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('read and save through the settings', async () => {
    let saved = { send: 'bot_level', publish: 'bot_level', delete: 'bot_level', write: 'bot_level', spend: 'ask', password: 'ask' } as const;
    const yesRules = {
      get: vi.fn(() => ({ ...saved })),
      set: vi.fn((rules: typeof saved) => {
        saved = { ...rules };
        return { ...saved };
      }),
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', yesRules });
    await expect(handlers['settings.getYesRules']({})).resolves.toEqual(saved);
    const next = { ...saved, send: 'ask' as const };
    await expect(handlers['settings.setYesRules'](next)).resolves.toEqual(next);
    expect(yesRules.set).toHaveBeenCalledWith(next);
  });
});

describe('settings.getAutoReview / settings.setAutoReview (P12-L3)', () => {
  it('are not implemented without the setting, and read and save through it', async () => {
    const none = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(none['settings.getAutoReview']({})).rejects.toBeInstanceOf(NotImplementedError);
    let enabled = false;
    const autoReview = {
      get: vi.fn(() => ({ enabled })),
      set: vi.fn((s: { enabled: boolean }) => {
        enabled = s.enabled;
        return { enabled };
      }),
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', autoReview });
    await expect(handlers['settings.getAutoReview']({})).resolves.toEqual({ enabled: false });
    await expect(handlers['settings.setAutoReview']({ enabled: true })).resolves.toEqual({ enabled: true });
    expect(autoReview.set).toHaveBeenCalledWith({ enabled: true });
  });
});

describe('deepLink.take (P12-I5)', () => {
  it('is not implemented without the inbox', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['deepLink.take']({})).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('hands over what the inbox held', async () => {
    const take = vi.fn(() => ({ kind: 'new' as const, text: 'hi' }));
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', deepLinks: { take } });
    await expect(handlers['deepLink.take']({})).resolves.toEqual({ link: { kind: 'new', text: 'hi' } });
    expect(take).toHaveBeenCalledTimes(1);
  });
});

describe('job.siteWarnings (P12-D3)', () => {
  it('is not implemented without the site list', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['job.siteWarnings']({ goal: 'post on linkedin' })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('answers what the site list warns about', async () => {
    const warningsFor = vi.fn(() => [{ host: 'linkedin.com', reason: 'known' as const }]);
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', siteWarnings: { warningsFor } });
    await expect(handlers['job.siteWarnings']({ goal: 'post on linkedin' })).resolves.toEqual({
      warnings: [{ host: 'linkedin.com', reason: 'known' }],
    });
    expect(warningsFor).toHaveBeenCalledWith('post on linkedin');
  });
});

describe('settings.getOnboarding / settings.setOnboarding (P5-F2)', () => {
  it('are not implemented without onboarding settings', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['settings.getOnboarding']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['settings.setOnboarding']({ done: true, step: 'meet' })).rejects.toBeInstanceOf(
      NotImplementedError,
    );
  });

  it('read and save the state, with or without a thread store', async () => {
    type State = { done: boolean; step: 'meet' | 'engine' | 'team' | 'message' };
    let saved: State = { done: false, step: 'meet' };
    const onboarding = { get: () => saved, set: (s: State) => (saved = s) };
    for (const handlers of [
      createDefaultHandlers({ appVersion: '0.0.0', onboarding }),
      createDefaultHandlers({ appVersion: '0.0.0', onboarding, threads: {} as ThreadStore }),
    ]) {
      saved = { done: false, step: 'meet' };
      await expect(handlers['settings.getOnboarding']({})).resolves.toEqual({ done: false, step: 'meet' });
      await expect(handlers['settings.setOnboarding']({ done: false, step: 'team' })).resolves.toEqual({
        done: false,
        step: 'team',
      });
      expect(saved).toEqual({ done: false, step: 'team' });
      await expect(handlers['settings.getOnboarding']({})).resolves.toEqual({ done: false, step: 'team' });
    }
  });
});

describe('settings.getBotToBot / settings.setBotToBot (P12-H5)', () => {
  it('are not implemented without the setting', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['settings.getBotToBot']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['settings.setBotToBot']({ on: false })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('read and save the switch, with or without a thread store', async () => {
    let saved = true;
    const botToBot = { get: () => ({ on: saved }), set: (s: { on: boolean }) => ((saved = s.on), { on: saved }), on: () => saved };
    for (const handlers of [
      createDefaultHandlers({ appVersion: '0.0.0', botToBot }),
      createDefaultHandlers({ appVersion: '0.0.0', botToBot, threads: {} as ThreadStore }),
    ]) {
      saved = true;
      await expect(handlers['settings.getBotToBot']({})).resolves.toEqual({ on: true });
      await expect(handlers['settings.setBotToBot']({ on: false })).resolves.toEqual({ on: false });
      expect(saved).toBe(false);
      await expect(handlers['settings.getBotToBot']({})).resolves.toEqual({ on: false });
    }
  });
});

describe('secret.* (P0-B5)', () => {
  const VALUE = 'sk-live-handler-NEVER-ECHO';
  const xor: SecretCipher = {
    isAvailable: async () => true,
    encrypt: async (p) => Buffer.from(Buffer.from(p, 'utf8').map((b) => b ^ 0x33)),
    decrypt: async (b) => ({ value: Buffer.from(b.map((x) => x ^ 0x33)).toString('utf8'), shouldReEncrypt: false }),
  };
  let db: DatabaseSync;
  beforeEach(() => {
    db = openDatabase(':memory:');
    runMigrations(db);
  });
  afterEach(() => db.close());

  it('are not implemented without a secret store', async () => {
    const handlers = createDefaultHandlers({ appVersion: '0.0.0' });
    await expect(handlers['secret.list']({})).rejects.toBeInstanceOf(NotImplementedError);
    await expect(handlers['secret.put']({ label: 'a', value: VALUE })).rejects.toBeInstanceOf(NotImplementedError);
  });

  it('put, has, list and delete by label; responses carry no value', async () => {
    const secrets = new SecretStore({ db, cipher: xor });
    await secrets.open();
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', secrets });
    const responses = [
      await handlers['secret.put']({ label: 'openai', value: VALUE }),
      await handlers['secret.has']({ label: 'openai' }),
      await handlers['secret.list']({}),
      await handlers['secret.delete']({ label: 'openai' }),
      await handlers['secret.has']({ label: 'openai' }),
      await handlers['secret.delete']({ label: 'openai' }),
    ];
    expect(responses).toEqual([
      { ok: true },
      { exists: true },
      { labels: ['openai'] },
      { deleted: true },
      { exists: false },
      { deleted: false },
    ]);
    expect(JSON.stringify(responses)).not.toContain(VALUE);
  });

  it('stores the value so main can read it back, without exposing get as a channel', async () => {
    const secrets = new SecretStore({ db, cipher: xor });
    await secrets.open();
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', secrets });
    await handlers['secret.put']({ label: 'openai', value: VALUE });
    expect(secrets.get('openai')).toBe(VALUE);
    expect(Object.keys(handlers).filter((c) => c.startsWith('secret.')).sort()).toEqual([
      'secret.delete',
      'secret.has',
      'secret.list',
      'secret.put',
    ]);
  });

  it('refuses put with SecretUnavailableError when OS encryption is missing', async () => {
    const secrets = new SecretStore({ db, cipher: { ...xor, isAvailable: async () => false } });
    await secrets.open();
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', secrets });
    await expect(handlers['secret.put']({ label: 'openai', value: VALUE })).rejects.toBeInstanceOf(
      SecretUnavailableError,
    );
    await expect(handlers['secret.list']({})).resolves.toEqual({ labels: [] });
  });

  it('hands main a bare error with no value and no cause when the cipher fails', async () => {
    const cipher: SecretCipher = {
      ...xor,
      encrypt: () => Promise.reject(new Error(`keychain said no to ${VALUE}`)),
    };
    const failing = new SecretStore({ db, cipher });
    await failing.open();
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', secrets: failing });
    const error = await handlers['secret.put']({ label: 'openai', value: VALUE }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain(VALUE);
    expect((error as Error).cause).toBeUndefined();
    expect(JSON.stringify(error)).not.toContain(VALUE);
  });

  it('a store that throws something unexpected still leaks nothing', async () => {
    const secrets = {
      put: () => Promise.reject(new Error(`raw ${VALUE}`)),
      has: () => false,
      delete: () => false,
      list: () => [],
    };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', secrets });
    const error = await handlers['secret.put']({ label: 'openai', value: VALUE }).catch((e: unknown) => e);
    expect(String(error)).not.toContain(VALUE);
    expect((error as Error).cause).toBeUndefined();
  });

  it('passes on only labels that match the pattern from list', async () => {
    const secrets = { put: async () => {}, has: () => false, delete: () => false, list: () => ['openai', VALUE, 'Bad'] };
    const handlers = createDefaultHandlers({ appVersion: '0.0.0', secrets });
    await expect(handlers['secret.list']({})).resolves.toEqual({ labels: ['openai'] });
  });
});
