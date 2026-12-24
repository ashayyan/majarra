import { describe, expect, it, vi } from 'vitest';
import {
  BRIDGE_CHANNELS,
  getBridge,
  listThreads,
  onRoutineFired,
  onAuditAppended,
  readAuditEntry,
  readRoutineFired,
  type BridgeRequests,
  type MajarraBridge,
  type RoutineSummary,
} from '../src/bridge';
import { clockWords } from '../src/i18n/clock';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_MEMORY, SAMPLE_THREADS, type MockMemoryFact } from '../src/mockBridge';

/** The value, or a failed test when it is missing. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('missing test value');
  return value;
}

const bridgeReturning = (value: unknown): MajarraBridge => ({
  channels: BRIDGE_CHANNELS,
  invoke: vi.fn(async () => value),
});

describe('listThreads', () => {
  it('asks thread.list with an empty payload and returns the threads', async () => {
    const threads = [{ id: 'a', title: 'a', createdAt: '2026-12-10T06:00:00Z', updatedAt: '2026-12-10T07:00:00Z' }];
    const bridge = bridgeReturning({ ok: true, data: threads });
    await expect(listThreads(bridge)).resolves.toEqual({ ok: true, threads });
    expect(bridge.invoke).toHaveBeenCalledWith('thread.list', {});
  });

  it('asks for the archived chats, the last one put away on top', async () => {
    const chat = (id: string, updatedAt: string, archivedAt: string) => ({ id, title: id, createdAt: '2026-12-01T00:00:00Z', updatedAt, archivedAt });
    const bridge = bridgeReturning({ ok: true, data: [chat('a', '2026-12-09T00:00:00Z', '2026-12-10T00:00:00Z'), chat('b', '2026-12-02T00:00:00Z', '2026-12-11T00:00:00Z')] });
    const result = await listThreads(bridge, { archived: true });
    expect(bridge.invoke).toHaveBeenCalledWith('thread.list', { archived: true });
    expect(result.ok && result.threads.map((t) => t.id)).toEqual(['b', 'a']);
  });

  it('sorts the newest update first', async () => {
    const older = { id: 'o', title: 'old', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' };
    const newer = { id: 'n', title: 'new', createdAt: '2026-12-02T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' };
    const result = await listThreads(bridgeReturning({ ok: true, data: [older, newer] }));
    expect(result.ok && result.threads.map((t) => t.id)).toEqual(['n', 'o']);
  });

  it('passes main-side error codes through', async () => {
    const bridge = bridgeReturning({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Not implemented yet' } });
    await expect(listThreads(bridge)).resolves.toEqual({ ok: false, code: 'NOT_IMPLEMENTED' });
  });

  it.each([
    ['not an envelope', 'nope'],
    ['data is not a list', { ok: true, data: {} }],
    ['item without an id', { ok: true, data: [{ title: 'x', createdAt: 'a', updatedAt: 'b' }] }],
    ['title is not text', { ok: true, data: [{ id: 'a', title: 7, createdAt: 'a', updatedAt: 'b' }] }],
  ])('treats a malformed answer (%s) as BAD_RESPONSE', async (_name, value) => {
    await expect(listThreads(bridgeReturning(value))).resolves.toEqual({ ok: false, code: 'BAD_RESPONSE' });
  });

  it('turns a rejected call into UNAVAILABLE without leaking the error', async () => {
    const bridge: MajarraBridge = {
      channels: BRIDGE_CHANNELS,
      invoke: vi.fn(async () => {
        throw new Error('secret-ish detail');
      }),
    };
    await expect(listThreads(bridge)).resolves.toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('getBridge', () => {
  it('returns null when the preload bridge is missing', () => {
    expect(getBridge({})).toBeNull();
  });

  it('returns window.majarra when it has invoke', () => {
    const bridge = bridgeReturning(null);
    expect(getBridge({ majarra: bridge })).toBe(bridge);
  });
});

describe('mock bridge', () => {
  it('copyText follows the preload rules: true for 1 to a million chars, false for empty or longer', async () => {
    const bridge = createMockBridge();
    expect(await bridge.copyText('claude login')).toBe(true);
    expect(await bridge.copyText('x'.repeat(1_000_000))).toBe(true);
    expect(await bridge.copyText('')).toBe(false);
    expect(await bridge.copyText('x'.repeat(1_000_001))).toBe(false);
    expect(bridge.copied).toEqual(['claude login', 'x'.repeat(1_000_000)]);
  });

  it('exposes the same channels as the preload', () => {
    expect([...createMockBridge().channels]).toEqual([
      'app.ping',
      'engine.detect',
      'engine.installed',
      'thread.list',
      'thread.create',
      'thread.get',
      'thread.send',
      'thread.fork',
      'thread.setModel',
      'thread.setMode',
      'thread.helpers',
      'thread.setHelpers',
      'approval.decide',
      'settings.getYesRules',
      'settings.setYesRules',
      'settings.getAutoReview',
      'settings.setAutoReview',
      'approval.alwaysOffer',
      'settings.listAllowRules',
      'settings.removeAllowRule',
      'settings.addAskRule',
      'approval.privateCheck',
      'skills.list',
      'skills.get',
      'skills.draft',
      'skills.save',
      'skills.remove',
      'skills.curator',
      'skills.archive',
      'skills.unarchive',
      'skills.keepActive',
      'skills.undo',
      'skills.importPick',
      'skills.importApply',
      'skills.installPick',
      'settings.getOnboarding',
      'settings.setOnboarding',
      'settings.getBotToBot',
      'settings.setBotToBot',
      'settings.getTokenSavings',
      'settings.setTokenSavings',
      'settings.getNotifications',
      'settings.setNotifications',
      'settings.getBackground',
      'settings.setBackground',
      'run.reportPaint',
      'engine.prewarm',
      'approval.listPending',
      'run.stopAll',
      'run.cancel',
      'tool.get',
      'secret.put',
      'secret.delete',
      'secret.list',
      'secret.has',
      'usage.today',
      'usage.runs',
      'usage.daily',
      'usage.bots',
      'usage.week',
      'usage.engines',
      'usage.plans',
      'usage.series',
      'usage.threads',
      'usage.planValue',
      'usage.setPlanPrice',
      'usage.refreshPrices',
      'voice.status',
      'voice.set',
      'voice.download',
      'voice.cancelDownload',
      'voice.remove',
      'voice.transcribe',
      'memory.list',
      'memory.add',
      'memory.update',
      'memory.pin',
      'memory.forget',
      'memory.importPick',
      'memory.importApply',
      'offers.list',
      'offers.close',
      'brief.get',
      'brief.set',
      'brief.now',
      'updates.status',
      'updates.setCheck',
      'updates.checkNow',
      'updates.openPage',
      'updates.restart',
      'updates.later',
      'learn.list',
      'learn.keep',
      'learn.discard',
      'learn.setReview',
      'thread.queue.add',
      'thread.queue.list',
      'thread.queue.remove',
      'thread.queue.sendNext',
      'thread.queue.steer',
      'worktree.get',
      'worktree.create',
      'worktree.diff',
      'worktree.commit',
      'worktree.apply',
      'worktree.discard',
      'worktree.ask',
      'worktree.decide',
      'worktree.openPr',
      'terminal.open',
      'terminal.write',
      'terminal.resize',
      'terminal.read',
      'terminal.kill',
      'attach.pick',
      'attach.url',
      'attach.drop',
      'documents.list',
      'documents.get',
      'documents.keep',
      'documents.discard',
      'botSessions.list',
      'botSessions.signOut',
      'botSessions.signOutAll',
      'botFiles.list',
      'botFiles.add',
      'botFiles.repick',
      'botFiles.remove',
      'recording.start',
      'recording.stop',
      'pipeline.start',
      'team.list',
      'team.save',
      'team.delete',
      'team.estimate',
      'team.run',
      'team.runs',
      'team.exportPack',
      'team.importPack',
      'bot.list',
      'bot.get',
      'bot.create',
      'bot.update',
      'bot.delete',
      'bot.draft',
      'bot.packExport',
      'bot.packPreview',
      'bot.packImport',
      'bot.templates',
      'room.list',
      'room.get',
      'room.create',
      'room.update',
      'room.delete',
      'room.owner',
      'room.setOwner',
      'audit.list',
      'audit.export',
      'routine.list',
      'routine.get',
      'routine.create',
      'routine.update',
      'routine.delete',
      'routine.runNow',
      'routine.parseSchedule',
      'routine.previewSchedule',
      'routine.forecast',
      'job.start',
      'job.get',
      'job.answer',
      'job.cancel',
      'job.siteWarnings',
      'connection.list',
      'connection.connect',
      'connection.revoke',
      'connection.revokeAll',
      'catalogue.search',
      'catalogue.refresh',
      'phone.get',
      'phone.set',
      'phone.test',
      'slack.get',
      'slack.set',
      'slack.pasteToken',
      'slack.forget',
      'telegram.get',
      'telegram.set',
      'telegram.pasteToken',
      'telegram.pair',
      'telegram.unpair',
      'telegram.forget',
      'ownServer.get',
      'ownServer.pastePairing',
      'ownServer.sendKey',
      'ownServer.removeKey',
      'ownServer.pushRoutine',
      'ownServer.removeRoutine',
      'ownServer.runRoutine',
      'ownServer.forget',
      'gmailClient.get',
      'gmailClient.setClientId',
      'gmailClient.pasteSecret',
      'gmailClient.connect',
      'gmailClient.revoke',
      'gmailClient.forget',
      'githubClient.get',
      'githubClient.setClientId',
      'githubClient.connect',
      'githubClient.cancel',
      'githubClient.revoke',
      'slackClient.get',
      'slackClient.setClientId',
      'slackClient.connect',
      'slackClient.revoke',
      'localMcp.list',
      'localMcp.preview',
      'localMcp.add',
      'localMcp.setEnabled',
      'localMcp.remove',
      'localMcp.pasteEnv',
      'localMcp.check',
      'apiProviders.get',
      'apiProviders.pasteKey',
      'apiProviders.forget',
      'apiProviders.setModel',
      'apiProviders.check',
      'devin.get',
      'devin.pasteKey',
      'devin.forget',
      'devin.check',
      'accounts.list',
      'accounts.add',
      'accounts.update',
      'accounts.remove',
      'accounts.reorder',
      'accounts.setSettings',
      'accounts.signIn',
      'accounts.checkSignIn',
      'accounts.chat',
      'accounts.answerSwitch',
      'accounts.openHandover',
      'meetings.series',
      'meetings.get',
      'meetings.summary',
      'meetings.forget',
      'meetings.forgetSeries',
      'browser.get',
      'browser.takeControl',
      'browser.handBack',
      'browser.close',
      'browser.place',
      'browser.act',
      'browser.clear',
      'chatTools.get',
      'chatTools.set',
      'fileView.open',
      'fileView.save',
      'viz.frame',
      'pc.get',
      'pc.apps',
      'pc.setApps',
      'pc.start',
      'pc.stop',
      'godMode.get',
      'godMode.enable',
      'godMode.stop',
      'askBar.get',
      'askBar.set',
      'askBar.item',
      'askBar.close',
      'askBar.submit',
      'askBar.ask',
      'askBar.attach',
      'askBar.open',
      'deepLink.take',
      'trophies.get',
      'trophies.seen',
      'trophies.equip',
      'machine.list',
      'machine.add',
      'machine.remove',
      'machine.check',
      'machine.wslDistros',
      'machine.ofBot',
      'machine.setForBot',
      'machine.ofThread',
      'machine.setForThread',
      'godMode.confirm',
      'godMode.report',
      'godMode.history',
      'godMode.answer',
      'godMode.openPage',
      'godMode.restore',
      'settings.addNeverRule',
      'thread.setTeam',
      'team.check',
      'team.live',
      'team.continue',
      'team.keep',
      'board.list',
      'board.get',
      'board.create',
      'board.rename',
      'board.remove',
      'board.restore',
      'board.keep',
      'board.change',
      'board.undo',
      'board.redo',
      'board.refresh',
      'viz.save',
      'sheets.create',
      'sheets.rows',
      'sheets.edit',
      'sheets.undo',
      'sheets.view',
      'sheets.values',
      'sheets.find',
      'sheets.save',
      'sheets.resolve',
      'sheets.close',
      'sheets.export',
      'library.list',
      'library.act',
      'folder.roots',
      'folder.add',
      'folder.remove',
      'folder.list',
      'folder.act',
      'documents.preview',
      'thread.rename',
      'thread.pin',
      'thread.archive',
      'thread.deleteInfo',
      'thread.delete',
      'thread.restore',
      'thread.search',
      'thread.export',
      'thread.context',
      'thread.compact',
      'plan.setMode',
      'plan.get',
      'plan.save',
      'plan.approve',
      'plan.dismiss',
      'side.ask',
      'side.stop',
      'side.close',
      'thread.queue.edit',
      'attach.text',
      'attach.chat',
      'attach.find',
      'attach.file',
      'prompt.list',
      'prompt.save',
      'prompt.remove',
      'engine.abilities',
      'toolInstall.list',
      'toolInstall.start',
      'research.status',
      'research.pasteKey',
      'research.removeKey',
      'research.sources',
      'pictures.status',
      'pictures.set',
      'settings.getReadAloud',
      'settings.setReadAloud',
    ]);
  });

  it('memory.* list sample facts, add, edit (supersede) and forget, like main (P2-B3)', async () => {
    const bridge = createMockBridge();
    const list = async (payload: BridgeRequests['memory.list']) =>
      ((await bridge.invoke('memory.list', payload)) as { data: { facts: MockMemoryFact[] } }).data.facts;

    const user = await list({ scope: 'user' });
    expect(user.map((f) => f.text)).toEqual(
      SAMPLE_MEMORY.filter((f) => f.scope === 'user' && f.supersededBy === null).map((f) => f.text),
    );
    expect(user.some((f) => /^[\x20-\x7E]+$/.test(f.text))).toBe(true);
    expect((await list({ scope: 'bot', botId: must(SAMPLE_BOTS[1]).id })).length).toBeGreaterThan(0);
    expect((await list({ scope: 'user', includeSuperseded: true })).length).toBe(user.length + 1);
    await expect(bridge.invoke('memory.add', { scope: 'bot', botId: 'no-such-bot', text: 'x' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });

    const added = (await bridge.invoke('memory.add', { scope: 'user', text: '  Likes tea  ' })) as {
      ok: true;
      data: { fact: MockMemoryFact };
    };
    expect(added.data.fact).toMatchObject({ scope: 'user', botId: null, text: 'Likes tea', source: 'user' });
    expect((await list({ scope: 'user' }))[0]?.id).toBe(added.data.fact.id);

    const edited = (await bridge.invoke('memory.update', { id: added.data.fact.id, text: 'Likes coffee' })) as {
      data: { fact: MockMemoryFact };
    };
    expect((await list({ scope: 'user' })).map((f) => f.text)).not.toContain('Likes tea');
    expect((await list({ scope: 'user', includeSuperseded: true })).find((f) => f.id === added.data.fact.id)).toMatchObject({
      supersededBy: edited.data.fact.id,
    });

    await expect(bridge.invoke('memory.forget', { id: edited.data.fact.id })).resolves.toEqual({
      ok: true,
      data: { forgotten: true },
    });
    const all = await list({ scope: 'user', includeSuperseded: true });
    expect(all.map((f) => f.id)).not.toContain(added.data.fact.id);
    expect(all.map((f) => f.id)).not.toContain(edited.data.fact.id);

    await expect(
      bridge.invoke('memory.update', { id: added.data.fact.id, text: 'x' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
    for (const [channel, payload] of [
      ['memory.list', { scope: 'bot' }],
      ['memory.list', { scope: 'user', botId: must(SAMPLE_BOTS[1]).id }],
      ['memory.add', { scope: 'user', text: '   ' }],
      ['memory.add', { scope: 'user', text: 'x'.repeat(501) }],
      ['memory.update', { id: 'x', text: 'y', extra: 1 }],
      ['memory.forget', {}],
    ] as const) {
      await expect(bridge.invoke(channel, payload as never)).resolves.toMatchObject({
        ok: false,
        error: { code: 'INVALID_PAYLOAD' },
      });
    }
  });

  it('secret.* store by label and never answer with a value, like main (P0-B5)', async () => {
    const bridge = createMockBridge();
    const value = 'sk-mock-NEVER-ECHO';
    const answers = [
      await bridge.invoke('secret.put', { label: 'openai', value }),
      await bridge.invoke('secret.has', { label: 'openai' }),
      await bridge.invoke('secret.list', {}),
      await bridge.invoke('secret.delete', { label: 'openai' }),
      await bridge.invoke('secret.has', { label: 'openai' }),
    ];
    expect(answers).toEqual([
      { ok: true, data: { ok: true } },
      { ok: true, data: { exists: true } },
      { ok: true, data: { labels: ['openai'] } },
      { ok: true, data: { deleted: true } },
      { ok: true, data: { exists: false } },
    ]);
    expect(JSON.stringify(answers)).not.toContain(value);
    for (const payload of [
      { label: 'Bad Label', value },
      { label: 'openai', value: '' },
      { label: 'openai', value: 'x'.repeat(1_000_001) },
      { label: 'openai', value, extra: 1 },
    ]) {
      // Some of these break the request type on purpose, as a misbehaving renderer could.
      const res = await bridge.invoke('secret.put', payload as unknown as { label: string; value: string });
      expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
      expect(JSON.stringify(res)).not.toContain(value);
    }
    // @ts-expect-error: there is no way to read a value back
    await expect(bridge.invoke('secret.get', { label: 'openai' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_CHANNEL' },
    });
  });

  it('audit.list pages secret and team changes newest first, read-only and strict, like main (P4-B3)', async () => {
    const bridge = createMockBridge();
    await bridge.invoke('secret.put', { label: 'openai', value: 'sk-never-in-the-log' });
    await bridge.invoke('secret.delete', { label: 'openai' });
    const first = await bridge.invoke('audit.list', { limit: 1 });
    expect(first).toMatchObject({ ok: true, data: { hasMore: true, events: [{ id: 2, kind: 'secret_delete', summary: 'openai' }] } });
    await expect(bridge.invoke('audit.list', { limit: 5, before: 2 })).resolves.toMatchObject({
      ok: true,
      data: { hasMore: false, events: [{ id: 1, kind: 'secret_put', summary: 'openai', threadId: null }] },
    });
    expect(JSON.stringify(await bridge.invoke('audit.list', { limit: 10 }))).not.toContain('sk-never');
    for (const bad of [{}, { limit: 0 }, { limit: 201 }, { limit: 1, before: 0 }, { limit: 1, kind: 'x' }, null]) {
      await expect(bridge.invoke('audit.list', bad as never)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
  });

  it('audit.list filters by kind and bot, audit.export names a window, and appends push (P4-F1)', async () => {
    const bridge = createMockBridge();
    const pushed: unknown[] = [];
    const off = onAuditAppended(bridge, (e) => pushed.push(e));
    await bridge.invoke('secret.put', { label: 'openai', value: 'sk-never-in-the-log' });
    bridge.appendAudit({ kind: 'tool_call', threadId: 't', runId: 'r', botId: 'b1', roomId: null, summary: 'Bash: ls' });
    bridge.appendAudit({ kind: 'tool_call', threadId: 't', runId: 'r', botId: 'b2', roomId: null, summary: 'Read: a' });
    expect(pushed).toHaveLength(3);
    await expect(bridge.invoke('audit.list', { limit: 5, kinds: ['tool_call'], botId: 'b1' })).resolves.toMatchObject({
      ok: true,
      data: { hasMore: false, events: [{ id: 2, summary: 'Bash: ls' }] },
    });
    await expect(bridge.invoke('audit.export', { from: 1, through: 3, kinds: ['tool_call'] })).resolves.toEqual({
      ok: true,
      data: { saved: true, count: 2 },
    });
    expect(bridge.exports).toEqual([{ from: 1, through: 3, kinds: ['tool_call'], count: 2 }]);
    for (const bad of [{ limit: 1, kinds: [] }, { limit: 1, kinds: ['x'] }, { limit: 1, botId: '' }]) {
      await expect(bridge.invoke('audit.list', bad as never)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    for (const bad of [{ from: 3, through: 1 }, { from: 1, through: 2, path: '/x' }, {}]) {
      await expect(bridge.invoke('audit.export', bad as never)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    off();
    bridge.appendAudit({ kind: 'secret_delete', threadId: null, runId: null, botId: null, roomId: null, summary: 'openai' });
    expect(pushed).toHaveLength(3);
  });

  it('reads an audit entry and refuses a malformed one; onAuditAppended is a no-op without the push', () => {
    const entry = { id: 3, at: '2026-12-11T09:00:00.000Z', kind: 'run_stop', threadId: null, runId: 'r', botId: null, roomId: null, summary: 'cancelled' };
    expect(readAuditEntry(entry)).toEqual(entry);
    for (const bad of [
      { ...entry, id: 0 },
      { ...entry, kind: 'made_up' },
      { ...entry, botId: '' },
      { ...entry, summary: 'x'.repeat(501) },
      { ...entry, summary: 4 },
      null,
    ]) {
      expect(readAuditEntry(bad)).toBeNull();
    }
    const bridge = createMockBridge();
    const seen: unknown[] = [];
    onAuditAppended(bridge, (e) => seen.push(e));
    bridge.emitAuditAppended({ ...entry, kind: 'made_up' });
    bridge.emitAuditAppended(entry);
    expect(seen).toEqual([entry]);
    expect(onAuditAppended({ channels: [], invoke: async () => null }, () => undefined)()).toBeUndefined();
  });

  it('run.stopAll ends every live mock run as cancelled and takes no arguments, like main (P1-B7)', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, stepMs: 20 });
    const seen: { threadId: string; event: { type: string; status?: string; seq: number } }[] = [];
    bridge.onRunEvent((p) => seen.push(p as (typeof seen)[number]));
    const [a, b] = SAMPLE_THREADS.map((t) => t.id) as [string, string];
    await bridge.invoke('thread.send', { threadId: a, text: 'x' });
    await bridge.invoke('thread.send', { threadId: b, text: 'y' });
    await expect(bridge.invoke('run.stopAll', {})).resolves.toEqual({ ok: true, data: { stopped: 2 } });
    await new Promise((r) => setTimeout(r, 200));
    for (const id of [a, b]) {
      const events = seen.filter((p) => p.threadId === id).map((p) => p.event);
      expect(events).toEqual([{ type: 'result', status: 'cancelled', runId: expect.any(String), seq: 0 }]);
    }
    await expect(bridge.invoke('run.stopAll', {})).resolves.toEqual({ ok: true, data: { stopped: 0 } });
    // @ts-expect-error: extra fields are refused, like main's strict schema
    await expect(bridge.invoke('run.stopAll', { all: true })).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it("run.cancel ends only that thread's mock run, like main (P1-B7)", async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, stepMs: 20 });
    const seen: { threadId: string; event: { type: string; status?: string } }[] = [];
    bridge.onRunEvent((p) => seen.push(p as (typeof seen)[number]));
    const [a, b] = SAMPLE_THREADS.map((t) => t.id) as [string, string];
    await bridge.invoke('thread.send', { threadId: a, text: 'x' });
    await bridge.invoke('thread.send', { threadId: b, text: 'y' });
    await expect(bridge.invoke('run.cancel', { threadId: a })).resolves.toEqual({ ok: true, data: { cancelled: true } });
    await expect(bridge.invoke('run.cancel', { threadId: a })).resolves.toEqual({ ok: true, data: { cancelled: false } });
    await new Promise((r) => setTimeout(r, 200));
    const last = (id: string) => seen.filter((p) => p.threadId === id).at(-1)?.event;
    expect(last(a)).toMatchObject({ type: 'result', status: 'cancelled' });
    expect(last(b)).toMatchObject({ type: 'result', status: 'completed' });
    // @ts-expect-error: extra fields are refused, like main's strict schema
    await expect(bridge.invoke('run.cancel', { threadId: a, runId: 'r' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it("lists a thread's waiting approval once its card was shown, and drops it once decided (P1-B9)", async () => {
    vi.useFakeTimers();
    try {
      const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'approval', stepMs: 10 });
      const id = SAMPLE_THREADS[0]?.id ?? '';
      const otherId = SAMPLE_THREADS[1]?.id ?? '';
      await bridge.invoke('thread.send', { threadId: id, text: 'run' });
      await expect(bridge.invoke('approval.listPending', { threadId: id })).resolves.toEqual({
        ok: true,
        data: { approvals: [] },
      });
      await vi.advanceTimersByTimeAsync(100);
      await expect(bridge.invoke('approval.listPending', { threadId: id })).resolves.toEqual({
        ok: true,
        data: {
          approvals: [
            { approvalId: 'ap-shell', runId: 'mock-run-1', toolCallId: 'tc-shell', tool: 'shell', summary: 'dir', risk: 'high' },
          ],
        },
      });
      await expect(bridge.invoke('approval.listPending', { threadId: otherId })).resolves.toEqual({
        ok: true,
        data: { approvals: [] },
      });
      await bridge.invoke('approval.decide', { approvalId: 'ap-shell', decision: 'deny' });
      await expect(bridge.invoke('approval.listPending', { threadId: id })).resolves.toEqual({
        ok: true,
        data: { approvals: [] },
      });
      await vi.advanceTimersByTimeAsync(100);
    } finally {
      vi.useRealTimers();
    }
  });

  it('answers approval.listPending for a thread id only, like main', async () => {
    const bridge = createMockBridge();
    // @ts-expect-error: extra fields are refused, like main's strict schema
    await expect(bridge.invoke('approval.listPending', { threadId: 'x', runId: 'r' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('answers engine.prewarm for a thread id only, like main (P1.5-B4)', async () => {
    const bridge = createMockBridge();
    await expect(bridge.invoke('engine.prewarm', { threadId: '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60' })).resolves.toEqual({
      ok: true,
      data: { warmed: true },
    });
    // @ts-expect-error: extra fields are refused, like main's strict schema
    await expect(bridge.invoke('engine.prewarm', { threadId: 'x', prompt: 'hi' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('answers run.reportPaint once per run, like main', async () => {
    const bridge = createMockBridge();
    await expect(bridge.invoke('run.reportPaint', { runId: 'r1' })).resolves.toEqual({ ok: true, data: { recorded: true } });
    await expect(bridge.invoke('run.reportPaint', { runId: 'r1' })).resolves.toEqual({ ok: true, data: { recorded: false } });
  });

  it('refuses channels off the allowlist, like the preload', async () => {
    const bridge = createMockBridge();
    // @ts-expect-error: deliberately off the typed list
    await expect(bridge.invoke('shell.exec', {})).resolves.toMatchObject({
      ok: false,
      error: { code: 'UNKNOWN_CHANNEL' },
    });
  });

  it('answers thread.list with its threads, and ping with the nonce', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS });
    await expect(bridge.invoke('thread.list', {})).resolves.toEqual({ ok: true, data: SAMPLE_THREADS });
    await expect(bridge.invoke('app.ping', { nonce: 'n1' })).resolves.toMatchObject({
      ok: true,
      data: { pong: true, nonce: 'n1' },
    });
  });

  it('streams the FakeEngine plain reply on run.event after thread.send, then stores it', async () => {
    vi.useFakeTimers();
    try {
      const bridge = createMockBridge({ threads: SAMPLE_THREADS, stepMs: 10 });
      const seen: unknown[] = [];
      const stop = bridge.onRunEvent((p) => seen.push(p));
      const id = SAMPLE_THREADS[0]?.id ?? '';
      await bridge.invoke('thread.send', { threadId: id, text: 'hello' });
      await vi.advanceTimersByTimeAsync(100);
      stop();
      const events = seen.map((p) => (p as { event: { type: string; seq: number } }).event);
      expect(events.map((e) => [e.type, e.seq])).toEqual([
        ['text_delta', 0],
        ['text_delta', 1],
        ['usage', 2],
        ['result', 3],
      ]);
      const got = (await bridge.invoke('thread.get', { threadId: id })) as {
        data: { messages: { role: string; text: string }[] };
      };
      expect(got.data.messages.map((m) => [m.role, m.text])).toEqual([
        ['user', 'hello'],
        ['assistant', 'Hello! I am a test engine, and this is a short reply.'],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('can be told to fail a channel', async () => {
    const bridge = createMockBridge({ fail: { 'thread.list': 'INTERNAL' } });
    await expect(bridge.invoke('thread.list', {})).resolves.toMatchObject({ ok: false, error: { code: 'INTERNAL' } });
  });
});

describe('mock bridge history pages and tool details (P1.5-F2)', () => {
  const thread = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];
  const many = Array.from({ length: 250 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), text: `m${i}` }));

  it('answers the newest page and walks back with before, like main', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, messages: { [thread.id]: many } });
    const page = (await bridge.invoke('thread.get', { threadId: thread.id, limit: 100 })) as {
      ok: true;
      data: { messages: { id: string; text: string }[]; hasMore: boolean };
    };
    expect(page.data.hasMore).toBe(true);
    expect(page.data.messages.map((m) => m.text)).toEqual(many.slice(150).map((m) => m.text));
    const first = (page.data.messages[0] as { id: string }).id;
    const older = (await bridge.invoke('thread.get', { threadId: thread.id, limit: 200, before: first })) as typeof page;
    expect(older.data.hasMore).toBe(false);
    expect(older.data.messages).toHaveLength(150);
    const whole = (await bridge.invoke('thread.get', { threadId: thread.id })) as typeof page;
    expect(whole.data).toMatchObject({ hasMore: false });
    expect(whole.data.messages).toHaveLength(250);
  });

  it('lists a stored reply’s tools without input and hands the input over on tool.get', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: {
        [thread.id]: [
          { role: 'user', text: 'run it' },
          { role: 'assistant', text: 'done', tools: [{ name: 'Bash', input: { command: 'dir' }, status: 'done' }] },
        ],
      },
    });
    const got = (await bridge.invoke('thread.get', { threadId: thread.id, limit: 10 })) as {
      ok: true;
      data: { messages: { tools?: { id: string; name: string; target: string | null; status: string }[] }[] };
    };
    const tool = got.data.messages[1]?.tools?.[0] as { id: string; name: string; target: string | null; status: string };
    expect(tool).toEqual({ id: expect.any(String), name: 'Bash', target: 'dir', status: 'done' });
    expect(JSON.stringify(got)).not.toContain('"command"');
    await expect(bridge.invoke('tool.get', { toolRunId: tool.id })).resolves.toEqual({
      ok: true,
      data: { id: tool.id, name: 'Bash', status: 'done', input: '{\n  "command": "dir"\n}' },
    });
    expect(bridge.toolGets).toEqual([tool.id]);
    await expect(bridge.invoke('tool.get', { toolRunId: crypto.randomUUID() })).resolves.toEqual({ ok: true, data: null });
  });
});

describe('routines (P5-B1)', () => {
  const fired = {
    routineId: '0b9c1f6e-6a35-4f0e-9a6a-1f1f0c3f2a11',
    name: 'Morning brief',
    trigger: 'schedule',
    status: 'running',
    threadId: '1b9c1f6e-6a35-4f0e-9a6a-1f1f0c3f2a11',
    runId: '2b9c1f6e-6a35-4f0e-9a6a-1f1f0c3f2a11',
    at: '2026-12-11T06:00:00.000Z',
  };

  it('reads a routine.fired payload and refuses a malformed one', () => {
    expect(readRoutineFired(fired)).toEqual(fired);
    expect(readRoutineFired({ ...fired, status: 'refused', threadId: null, runId: null, code: 'BUSY' })).toMatchObject({ code: 'BUSY' });
    for (const bad of [null, 'x', {}, { ...fired, trigger: 'cron' }, { ...fired, status: 'ok' }, { ...fired, name: '' }]) {
      expect(readRoutineFired(bad)).toBeNull();
    }
  });

  it('onRoutineFired passes only well-formed payloads, and is a no-op without the push', () => {
    const bridge = createMockBridge();
    const seen: unknown[] = [];
    const off = onRoutineFired(bridge, (f) => seen.push(f));
    bridge.emitRoutineFired(fired);
    bridge.emitRoutineFired({ junk: true });
    off();
    bridge.emitRoutineFired(fired);
    expect(seen).toEqual([fired]);
    expect(onRoutineFired(bridgeReturning(null), () => undefined)()).toBeUndefined();
  });

  it('mock routine.* create, list, update, run now (pushing routine.fired) and delete, strictly', async () => {
    const bridge = createMockBridge();
    const botId = must(SAMPLE_BOTS[0]).id;
    const created = await bridge.invoke('routine.create', {
      name: '  Morning brief ',
      botId,
      prompt: 'Summarise my day',
      schedule: { kind: 'interval', minutes: 60 },
    });
    expect(created).toMatchObject({ ok: true, data: { name: 'Morning brief', enabled: true, catchUp: 'run_once', threadMode: 'same' } });
    const routine = (created as { data: RoutineSummary }).data;
    expect(routine.nextRunAt).not.toBeNull();

    await expect(bridge.invoke('routine.list', {})).resolves.toMatchObject({ ok: true, data: { routines: [{ id: routine.id }] } });
    await expect(bridge.invoke('routine.update', { routineId: routine.id, enabled: false })).resolves.toMatchObject({
      ok: true,
      data: { enabled: false, nextRunAt: null },
    });

    const pushes: unknown[] = [];
    bridge.onRoutineFired((p) => pushes.push(p));
    const run = await bridge.invoke('routine.runNow', { routineId: routine.id });
    expect(run).toMatchObject({ ok: true });
    expect(pushes).toMatchObject([{ routineId: routine.id, trigger: 'manual', status: 'running' }]);
    expect(bridge.sent.at(-1)).toMatchObject({ text: 'Summarise my day' });

    await expect(bridge.invoke('routine.delete', { routineId: routine.id })).resolves.toEqual({ ok: true, data: { deleted: true } });
    await expect(bridge.invoke('routine.get', { routineId: routine.id })).resolves.toEqual({ ok: true, data: null });

    const bad: unknown[] = [
      { name: 'x', prompt: 'p', schedule: { kind: 'interval', minutes: 60 } },
      { name: 'x', botId, roomId: botId, prompt: 'p', schedule: { kind: 'interval', minutes: 60 } },
      { name: 'x', botId, prompt: 'p', schedule: { kind: 'interval', minutes: 1 } },
      { name: 'x', botId, prompt: 'p', schedule: { kind: 'cron', expr: 'daily' } },
      { name: 'x', botId, prompt: 'p', schedule: { kind: 'interval', minutes: 60 }, extra: 1 },
    ];
    for (const payload of bad) {
      await expect(bridge.invoke('routine.create', payload as never)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
  });

  it('mock routine.parseSchedule knows a few sentences and refuses to guess the rest', async () => {
    // Friday 11 December 2026, 08:00 UTC; times are read in Riyadh (UTC+3), so 9:00 there is 06:00 UTC.
    const bridge = createMockBridge({ scheduleNow: () => Date.parse('2026-12-11T08:00:00Z') });
    await expect(bridge.invoke('routine.parseSchedule', { text: 'every day at 9am', timezone: 'Asia/Riyadh' })).resolves.toEqual({
      ok: true,
      data: {
        schedule: { kind: 'cron', expr: '0 9 * * *' },
        echo: 'Every day at 9:00 AM',
        nextRuns: ['2026-12-12T06:00:00.000Z', '2026-12-13T06:00:00.000Z', '2026-12-14T06:00:00.000Z'],
      },
    });
    await expect(bridge.invoke('routine.parseSchedule', { text: 'whenever you like' })).resolves.toMatchObject({
      ok: false,
      error: { code: 'SCHEDULE_NOT_UNDERSTOOD' },
    });
    await expect(bridge.invoke('routine.parseSchedule', { text: '' })).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });

  it('mock routine.previewSchedule judges a cron or an interval set directly, as main does', async () => {
    const bridge = createMockBridge({ scheduleNow: () => Date.parse('2026-12-11T08:00:00Z') });
    await expect(bridge.invoke('routine.previewSchedule', { schedule: { kind: 'cron', expr: ' 30  7 * * 0-4 ' }, timezone: 'UTC' })).resolves.toEqual({
      ok: true,
      data: {
        schedule: { kind: 'cron', expr: '30 7 * * 0-4' },
        echo: `Every workday (Sunday to Thursday) at ${clockWords(7, 30)}`,
        nextRuns: ['2026-12-13T07:30:00.000Z', '2026-12-14T07:30:00.000Z', '2026-12-15T07:30:00.000Z'],
      },
    });
    await expect(bridge.invoke('routine.previewSchedule', { schedule: { kind: 'interval', minutes: 45 } })).resolves.toMatchObject({
      ok: true,
      data: { schedule: { kind: 'interval', minutes: 45 }, echo: 'Every 45 minutes', nextRuns: ['2026-12-11T08:45:00.000Z', '2026-12-11T09:30:00.000Z', '2026-12-11T10:15:00.000Z'] },
    });
    await expect(bridge.invoke('routine.previewSchedule', { schedule: { kind: 'cron', expr: '0 25 * * *' } })).resolves.toMatchObject({
      ok: false,
      error: { code: 'SCHEDULE_NOT_UNDERSTOOD' },
    });
    await expect(bridge.invoke('routine.previewSchedule', { schedule: { kind: 'interval', minutes: 3 } })).resolves.toMatchObject({
      ok: false,
      error: { code: 'SCHEDULE_OUT_OF_RANGE' },
    });
    await expect(bridge.invoke('routine.previewSchedule', { schedule: { kind: 'weekly' } } as never)).resolves.toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });
});
