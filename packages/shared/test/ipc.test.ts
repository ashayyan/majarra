import { describe, expect, it } from 'vitest';
import { IPC_CHANNELS, isIpcChannel, parseIpcRequest } from '../src/ipc.js';
import { engineInstalledResponseSchema } from '../src/engine.js';

const THREAD_ID = '6f1c2a4e-8b3d-4c5e-9f7a-1b2c3d4e5f60';

describe('IPC allowlist', () => {
  it('lists exactly the v0 channels', () => {
    expect([...IPC_CHANNELS].sort()).toEqual(
      [
        'app.ping',
        'approval.decide',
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
        'audit.list',
        'audit.export',
        'approval.listPending',
        'bot.create',
        'bot.delete',
        'bot.draft',
        'bot.packExport',
        'bot.packImport',
        'bot.packPreview',
        'bot.templates',
        'bot.get',
        'bot.list',
        'bot.update',
        'engine.detect',
        'engine.installed',
        'engine.prewarm',
        'connection.connect',
        'connection.list',
        'connection.revoke',
        'connection.revokeAll',
        'catalogue.refresh',
        'catalogue.search',
        'job.answer',
        'job.cancel',
        'job.siteWarnings',
        'job.get',
        'job.start',
        'run.cancel',
        'run.reportPaint',
        'run.stopAll',
        'room.create',
        'room.delete',
        'room.owner',
        'room.setOwner',
        'room.get',
        'room.list',
        'room.update',
        'routine.create',
        'routine.delete',
        'routine.forecast',
        'routine.get',
        'routine.list',
        'routine.parseSchedule',
        'routine.previewSchedule',
        'routine.runNow',
        'routine.update',
        'secret.delete',
        'secret.has',
        'secret.list',
        'secret.put',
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
        'thread.create',
        'thread.fork',
        'thread.get',
        'thread.list',
        'thread.send',
        'thread.setMode',
        'thread.helpers',
        'thread.setHelpers',
        'thread.setModel',
        'tool.get',
        'trophies.equip',
        'trophies.get',
        'trophies.seen',
        'memory.add',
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
        'memory.list',
        'memory.update',
        'memory.pin',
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
        'usage.runs',
        'usage.today',
        'machine.list',
        'machine.add',
        'machine.remove',
        'machine.check',
        'machine.wslDistros',
        'machine.ofBot',
        'machine.setForBot',
        'machine.ofThread',
        'machine.setForThread',
      ].sort(),
    );
  });

  it('recognises allowlisted channels only', () => {
    expect(isIpcChannel('app.ping')).toBe(true);
    expect(isIpcChannel('fs.readFile')).toBe(false);
    expect(isIpcChannel(42)).toBe(false);
  });
});

describe('parseIpcRequest', () => {
  it('accepts engine.detect with an empty payload only', () => {
    expect(parseIpcRequest('engine.detect', {})).toEqual({ ok: true, channel: 'engine.detect', payload: {} });
    expect(parseIpcRequest('engine.detect', { command: 'C:\\evil.exe' })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('accepts engine.installed with an empty payload only, and answers known bot engines only (P3-B6)', () => {
    expect(parseIpcRequest('engine.installed', {})).toEqual({ ok: true, channel: 'engine.installed', payload: {} });
    expect(parseIpcRequest('engine.installed', { path: '/usr/bin' })).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(engineInstalledResponseSchema.safeParse({ engines: ['opencode', 'copilot'] }).success).toBe(true);
    expect(engineInstalledResponseSchema.safeParse({ engines: ['opencode'], path: '/usr/bin/opencode' }).success).toBe(false);
    expect(engineInstalledResponseSchema.safeParse({ engines: ['/usr/bin/opencode'] }).success).toBe(false);
  });

  it('accepts a valid app.ping', () => {
    expect(parseIpcRequest('app.ping', {})).toEqual({ ok: true, channel: 'app.ping', payload: {} });
    expect(parseIpcRequest('app.ping', { nonce: 'abc' })).toEqual({
      ok: true,
      channel: 'app.ping',
      payload: { nonce: 'abc' },
    });
  });

  it('accepts valid thread stubs', () => {
    expect(parseIpcRequest('thread.list', {}).ok).toBe(true);
    expect(parseIpcRequest('thread.list', { archived: true }).ok).toBe(true);
    expect(parseIpcRequest('thread.list', { archived: 'only' }).ok).toBe(false);
    expect(parseIpcRequest('thread.create', { title: 'Hello' }).ok).toBe(true);
    expect(parseIpcRequest('thread.get', { threadId: THREAD_ID }).ok).toBe(true);
    expect(parseIpcRequest('thread.send', { threadId: THREAD_ID, text: 'hi' }).ok).toBe(true);
    expect(parseIpcRequest('thread.fork', { threadId: THREAD_ID, messageId: THREAD_ID, text: 'again' }).ok).toBe(true);
    expect(parseIpcRequest('thread.fork', { threadId: THREAD_ID, messageId: 'local-1', text: 'again' }).ok).toBe(false);
    expect(parseIpcRequest('thread.fork', { threadId: THREAD_ID, messageId: THREAD_ID, text: '  ' }).ok).toBe(false);
  });

  it('thread.fork without words only makes the chat; research and "send as it is" are true or left out', () => {
    expect(parseIpcRequest('thread.fork', { threadId: THREAD_ID, messageId: THREAD_ID }).ok).toBe(true);
    expect(parseIpcRequest('thread.send', { threadId: THREAD_ID, text: 'hi', research: true, secretOk: true }).ok).toBe(true);
    expect(parseIpcRequest('thread.send', { threadId: THREAD_ID, text: 'hi', research: false }).ok).toBe(false);
    expect(parseIpcRequest('thread.send', { threadId: THREAD_ID, text: 'hi', secretOk: false }).ok).toBe(false);
  });

  it('thread.get takes one cursor at a time, with a page size', () => {
    expect(parseIpcRequest('thread.get', { threadId: THREAD_ID, limit: 20, around: THREAD_ID }).ok).toBe(true);
    expect(parseIpcRequest('thread.get', { threadId: THREAD_ID, around: THREAD_ID }).ok).toBe(false);
    expect(parseIpcRequest('thread.get', { threadId: THREAD_ID, limit: 20, around: THREAD_ID, before: THREAD_ID }).ok).toBe(false);
  });

  it('thread.setModel also takes an engine and a thinking level Majarra knows, or null for the bot own', () => {
    expect(parseIpcRequest('thread.setModel', { threadId: THREAD_ID, model: null, engine: 'codex', effort: 'high' }).ok).toBe(true);
    expect(parseIpcRequest('thread.setModel', { threadId: THREAD_ID, model: null, engine: null, effort: null }).ok).toBe(true);
    expect(parseIpcRequest('thread.setModel', { threadId: THREAD_ID, model: null, engine: 'mystery' }).ok).toBe(false);
    expect(parseIpcRequest('thread.setModel', { threadId: THREAD_ID, model: null, effort: 'huge' }).ok).toBe(false);
  });

  it("thread.setMode takes a chat mode, or null for the bot's level or the default", () => {
    expect(parseIpcRequest('thread.setMode', { threadId: THREAD_ID, mode: 'full_access' }).ok).toBe(true);
    expect(parseIpcRequest('thread.setMode', { threadId: THREAD_ID, mode: null }).ok).toBe(true);
    expect(parseIpcRequest('thread.setMode', { threadId: THREAD_ID, mode: 'just_do_it' }).ok).toBe(false);
    expect(parseIpcRequest('thread.setMode', { threadId: THREAD_ID }).ok).toBe(false);
  });

  it('thread.setModel (P8-F2 /model) takes a model id, or null for the default, and nothing that could pose as a flag', () => {
    expect(parseIpcRequest('thread.setModel', { threadId: THREAD_ID, model: 'sonnet' }).ok).toBe(true);
    expect(parseIpcRequest('thread.setModel', { threadId: THREAD_ID, model: null }).ok).toBe(true);
    expect(parseIpcRequest('thread.setModel', { threadId: THREAD_ID, model: '--dangerously-skip-permissions' }).ok).toBe(false);
    expect(parseIpcRequest('thread.setModel', { threadId: THREAD_ID, model: '' }).ok).toBe(false);
    expect(parseIpcRequest('thread.setModel', { threadId: THREAD_ID }).ok).toBe(false);
    expect(parseIpcRequest('thread.setModel', { threadId: 'x', model: 'opus' }).ok).toBe(false);
  });

  it('rejects an unknown channel', () => {
    expect(parseIpcRequest('shell.exec', { cmd: 'calc' })).toEqual({
      ok: false,
      error: { code: 'UNKNOWN_CHANNEL', message: 'Channel is not allowlisted' },
    });
  });

  it('rejects a non-string channel and prototype keys', () => {
    expect(parseIpcRequest(undefined, {})).toMatchObject({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } });
    expect(parseIpcRequest('__proto__', {})).toMatchObject({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } });
    expect(parseIpcRequest('toString', {})).toMatchObject({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } });
  });

  it('rejects an invalid payload', () => {
    const cases: [string, unknown][] = [
      ['app.ping', null],
      ['app.ping', 'ping'],
      ['app.ping', { nonce: 7 }],
      ['thread.create', {}],
      ['thread.create', { title: '' }],
      ['thread.create', { title: 'x'.repeat(201) }],
      ['thread.get', { threadId: 'not-a-uuid' }],
      ['thread.send', { threadId: THREAD_ID, text: '' }],
      ['thread.send', { threadId: THREAD_ID, text: ' \n\t ' }],
      ['thread.send', { threadId: THREAD_ID, text: 'x'.repeat(32_001) }],
    ];
    for (const [channel, payload] of cases) {
      expect(parseIpcRequest(channel, payload), `${channel} ${JSON.stringify(payload)}`).toMatchObject({
        ok: false,
        error: { code: 'INVALID_PAYLOAD' },
      });
    }
  });

  it('rejects unexpected extra keys', () => {
    expect(parseIpcRequest('thread.list', { admin: true })).toMatchObject({
      ok: false,
      error: { code: 'INVALID_PAYLOAD' },
    });
  });

  it('does not echo payload values in the error message', () => {
    const secret = 'sk-live-should-not-leak';
    const result = parseIpcRequest('thread.get', { threadId: secret });
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain(secret);
  });

  it('keeps surrounding whitespace in a real message', () => {
    const result = parseIpcRequest('thread.send', { threadId: THREAD_ID, text: '  Hello  ' });
    expect(result).toMatchObject({ ok: true, payload: { text: '  Hello  ' } });
  });
});

describe('run.stopAll request (P1-B7)', () => {
  it('takes no arguments', () => {
    expect(parseIpcRequest('run.stopAll', {})).toEqual({ ok: true, channel: 'run.stopAll', payload: {} });
  });

  it.each([{ threadId: THREAD_ID }, { all: true }, null, undefined, 'all'])('rejects %j', (payload) => {
    expect(parseIpcRequest('run.stopAll', payload)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });
});

describe('run.cancel request (P1-B7)', () => {
  it('takes a thread id only', () => {
    expect(parseIpcRequest('run.cancel', { threadId: THREAD_ID })).toEqual({
      ok: true,
      channel: 'run.cancel',
      payload: { threadId: THREAD_ID },
    });
  });

  it.each([
    {},
    { threadId: 'not-a-uuid' },
    { threadId: 7 },
    { threadId: THREAD_ID, runId: 'r-1' },
    { runId: 'r-1' },
    null,
  ])('rejects %j', (payload) => {
    expect(parseIpcRequest('run.cancel', payload)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });
});

describe('engine.prewarm request (P1.5-B4)', () => {
  it('takes a thread id only', () => {
    expect(parseIpcRequest('engine.prewarm', { threadId: THREAD_ID })).toEqual({
      ok: true,
      channel: 'engine.prewarm',
      payload: { threadId: THREAD_ID },
    });
  });

  it.each([
    {},
    { threadId: 'not-a-uuid' },
    { threadId: 7 },
    { threadId: THREAD_ID, prompt: 'hi' },
    { threadId: THREAD_ID, instructions: 'role' },
    null,
  ])('rejects %j', (payload) => {
    expect(parseIpcRequest('engine.prewarm', payload)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
  });
});

describe('run.reportPaint request (P1.5-B5)', () => {
  it('takes a run id only', () => {
    expect(parseIpcRequest('run.reportPaint', { runId: 'r-1' })).toEqual({
      ok: true,
      channel: 'run.reportPaint',
      payload: { runId: 'r-1' },
    });
  });

  it.each([{}, { runId: '' }, { runId: 'x'.repeat(129) }, { runId: 7 }, { runId: 'r', at: 5 }])(
    'rejects %j',
    (payload) => {
      expect(parseIpcRequest('run.reportPaint', payload)).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    },
  );
});

describe('approval.listPending request (P1-B9)', () => {
  it('takes a thread id only', () => {
    expect(parseIpcRequest('approval.listPending', { threadId: THREAD_ID })).toEqual({
      ok: true,
      channel: 'approval.listPending',
      payload: { threadId: THREAD_ID },
    });
  });

  it.each([{}, { threadId: 'not-a-uuid' }, { threadId: 7 }, { threadId: THREAD_ID, runId: 'r-1' }, null])(
    'rejects %j',
    (payload) => {
      expect(parseIpcRequest('approval.listPending', payload)).toMatchObject({
        ok: false,
        error: { code: 'INVALID_PAYLOAD' },
      });
    },
  );
});

describe('devin.* channels (owner, 2026-12-17)', () => {
  it('take no arguments at all, so no token can ride along', async () => {
    const { devinRequestSchemas, devinResponseSchemas } = await import('../src/index.js');
    for (const channel of ['devin.get', 'devin.pasteKey', 'devin.forget', 'devin.check'] as const) {
      expect(devinRequestSchemas[channel].safeParse({}).success).toBe(true);
      expect(devinRequestSchemas[channel].safeParse({ key: 'cog_x' }).success).toBe(false);
    }
    expect(devinResponseSchemas['devin.get'].safeParse({ hasKey: true }).success).toBe(true);
    expect(devinResponseSchemas['devin.get'].safeParse({ hasKey: true, key: 'cog_x' }).success).toBe(false);
    expect(devinResponseSchemas['devin.check'].safeParse({ health: 'no_org' }).success).toBe(true);
    expect(devinResponseSchemas['devin.check'].safeParse({ health: 'fine' }).success).toBe(false);
  });
});

describe('accounts.* channels (owner, 2026-12-17)', () => {
  it('check the kind and engine pair, the limit range and that an update changes something', async () => {
    const { accountRequestSchemas, accountResponseSchemas, accountCompany } = await import('../src/index.js');
    const add = accountRequestSchemas['accounts.add'];
    expect(add.safeParse({ kind: 'claude_plan', engine: 'claude', label: 'Claude Max', ownProfile: true }).success).toBe(true);
    expect(add.safeParse({ kind: 'claude_plan', engine: 'codex', label: 'x' }).success).toBe(false);
    expect(add.safeParse({ kind: 'api_key', engine: 'ollama', label: 'x' }).success).toBe(false);
    expect(add.safeParse({ kind: 'local', engine: 'ollama', label: 'x' }).success).toBe(true);
    expect(add.safeParse({ kind: 'copilot', engine: 'copilot', label: 'x', ownProfile: true }).success).toBe(false);
    expect(add.safeParse({ kind: 'api_key', engine: 'openai', label: 'x', key: 'sk-1' }).success).toBe(false);
    expect(add.safeParse({ kind: 'api_key', engine: 'openai', label: 'a\u202eb' }).success).toBe(false);
    const update = accountRequestSchemas['accounts.update'];
    const id = '11111111-1111-4111-8111-111111111111';
    expect(update.safeParse({ accountId: id }).success).toBe(false);
    expect(update.safeParse({ accountId: id, limitPercent: 49 }).success).toBe(false);
    expect(update.safeParse({ accountId: id, limitPercent: 100 }).success).toBe(true);
    expect(accountResponseSchemas['accounts.setSettings'].safeParse({ askBeforeSwitch: true, sameCompany: false }).success).toBe(true);
    expect(accountCompany('api_key', 'gemini')).toBe('google');
    expect(accountCompany('codex_plan', 'codex')).toBe('openai');
  });
});
