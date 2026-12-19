import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_YES_RULES, IPC_CHANNELS } from '@majarra/shared';
import {
  BotRuleError,
  BusyError,
  CatalogueRuleError,
  PhoneRuleError,
  ApiProviderRuleError,
  SlackRuleError,
  TelegramRuleError,
  OwnServerRuleError,
  LocalMcpRuleError,
  VoiceRuleError,
  ConnectionRuleError,
  JobRuleError,
  NotFoundError,
  NotImplementedError,
  RoomRuleError,
  RoutineRuleError,
  SecretUnavailableError,
  createIpcDispatcher,
  registerIpcHandlers,
  type IpcHandlers,
} from '../src/ipc-router.js';

const THREAD = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

const AT = '2026-12-10T09:00:00.000Z';

function makeHandlers(): IpcHandlers {
  return {
    'app.ping': vi.fn(async (p: { nonce?: string | undefined }) => ({
      pong: true as const,
      nonce: p.nonce ?? null,
      version: '0.0.0',
    })),
    'engine.detect': vi.fn(async () => ({ state: 'ready' as const, version: '2.1.337' })),
    'engine.installed': vi.fn(async () => ({ engines: [] })),
    'thread.list': vi.fn(async () => []),
    'thread.create': vi.fn(async () => ({ id: THREAD, title: 't', createdAt: AT, updatedAt: AT })),
    'thread.get': vi.fn(async () => null),
    'thread.send': vi.fn(async () => ({ id: THREAD, threadId: THREAD, role: 'user' as const, text: 'x', createdAt: AT })),
    'thread.fork': vi.fn(async () => ({
      thread: { id: THREAD, title: 't', createdAt: AT, updatedAt: AT },
      message: { id: THREAD, threadId: THREAD, role: 'user' as const, text: 'x', createdAt: AT },
    })),
    'thread.setModel': vi.fn(async () => ({ id: THREAD, title: 't', createdAt: AT, updatedAt: AT })),
    'thread.setMode': vi.fn(async () => ({ id: THREAD, title: 't', createdAt: AT, updatedAt: AT })),
    'thread.helpers': vi.fn(async () => ({ perTask: 16, parallel: 3 })),
    'thread.setHelpers': vi.fn(async () => ({ perTask: 16, parallel: 3 })),
    'approval.decide': vi.fn(async (p: { approvalId: string }) => ({ approvalId: p.approvalId, decision: 'denied' as const })),
    'settings.getLocale': vi.fn(async () => ({ locale: 'ar' as const })),
    'settings.setLocale': vi.fn(async (p: { locale: 'ar' | 'en' }) => ({ locale: p.locale })),
    'settings.getYesRules': vi.fn(async () => DEFAULT_YES_RULES),
    'settings.getAutoReview': vi.fn(async () => ({ enabled: false })),
    'settings.setAutoReview': vi.fn(async () => ({ enabled: false })),
    'approval.alwaysOffer': vi.fn(async () => ({ scope: null })),
    'approval.privateCheck': vi.fn(async () => ({ kinds: [] })),
    'skills.list': vi.fn(async () => ({ skills: [] })),
    'skills.get': vi.fn(async () => ({ skill: null })),
    'skills.draft': vi.fn(async () => ({ draft: null })),
    'skills.save': vi.fn(async () => ({ skill: null, problem: 'name' as const })),
    'skills.remove': vi.fn(async () => ({ removed: false })),
    'skills.curator': vi.fn(async () => ({ suggestions: [] })),
    'skills.archive': vi.fn(async () => ({ archived: false })),
    'skills.unarchive': vi.fn(async () => ({ restored: false })),
    'skills.keepActive': vi.fn(async () => ({ kept: false })),
    'skills.undo': vi.fn(async () => ({ skill: null })),
    'skills.importPick': vi.fn(async () => ({ preview: null })),
    'skills.importApply': vi.fn(async () => ({ skills: 0, facts: 0, refused: 0 })),
    'skills.installPick': vi.fn(async () => ({ preview: null })),
    'settings.listAllowRules': vi.fn(async () => ({ rules: [] })),
    'settings.removeAllowRule': vi.fn(async () => ({ removed: false })),
    'settings.addAskRule': vi.fn(async () => ({ rule: null })),
    'settings.setYesRules': vi.fn(async () => DEFAULT_YES_RULES),
    'settings.getOnboarding': vi.fn(async () => ({ done: false, step: 'meet' as const })),
    'settings.setOnboarding': vi.fn(async (p: { done: boolean; step: 'meet' | 'engine' | 'team' | 'message' }) => p),
    'settings.getBotToBot': vi.fn(async () => ({ on: true })),
    'settings.setBotToBot': vi.fn(async (p: { on: boolean }) => p),
    'settings.getTokenSavings': vi.fn(async () => ({ toolOutputStore: false, outputTrim: false })),
    'settings.setTokenSavings': vi.fn(async (p: { toolOutputStore: boolean; outputTrim: boolean }) => p),
    'settings.getNotifications': vi.fn(async () => ({ jobs: true, followUps: true, offers: true, brief: true, quiet: null })),
    'settings.setNotifications': vi.fn(async (p) => p),
    'settings.getBackground': vi.fn(async () => ({ keepWorking: false, startAtLogin: false, loginItem: 'windows' as const })),
    'settings.setBackground': vi.fn(async (p: { keepWorking: boolean; startAtLogin: boolean }) => ({ ...p, loginItem: 'windows' as const })),
    'updates.status': vi.fn(async () => ({ check: false, state: 'off' as const, mode: 'notify' as const, current: '0.0.0', latest: null, progress: null, notice: false, checkedAt: null })),
    'updates.setCheck': vi.fn(async () => ({ check: false, state: 'off' as const, mode: 'notify' as const, current: '0.0.0', latest: null, progress: null, notice: false, checkedAt: null })),
    'updates.checkNow': vi.fn(async () => ({ check: false, state: 'off' as const, mode: 'notify' as const, current: '0.0.0', latest: null, progress: null, notice: false, checkedAt: null })),
    'updates.openPage': vi.fn(async () => ({ opened: false })),
    'updates.restart': vi.fn(async () => ({ restarting: false })),
    'updates.later': vi.fn(async () => ({ check: false, state: 'off' as const, mode: 'notify' as const, current: '0.0.0', latest: null, progress: null, notice: false, checkedAt: null })),
    'learn.list': vi.fn(async () => ({ review: true, proposals: [] })),
    'learn.keep': vi.fn(async () => ({ kept: false, problem: 'gone' as const })),
    'learn.discard': vi.fn(async () => ({ discarded: false })),
    'learn.setReview': vi.fn(async ({ review }: { review: boolean }) => ({ review, proposals: [] })),
    'thread.queue.add': vi.fn(async () => ({ queued: [], runId: null, problem: null })),
    'thread.queue.list': vi.fn(async () => ({ queued: [] })),
    'thread.queue.remove': vi.fn(async () => ({ queued: [], removed: false })),
    'thread.queue.sendNext': vi.fn(async () => ({ queued: [], runId: null })),
    'thread.queue.steer': vi.fn(async () => ({ outcome: 'queued' as const, note: null, runId: null, queued: [], reason: 'engine' as const })),
    'worktree.get': vi.fn(async () => ({ worktree: null })),
    'worktree.create': vi.fn(async () => ({ worktree: null, problem: 'cancelled' as const })),
    'worktree.diff': vi.fn(async () => ({ files: [], truncated: false, problem: 'none' as const })),
    'worktree.commit': vi.fn(async () => ({ worktree: null, problem: 'none' as const })),
    'worktree.apply': vi.fn(async () => ({ worktree: null, problem: 'none' as const })),
    'worktree.discard': vi.fn(async () => ({ removed: false, problem: null })),
    'worktree.ask': vi.fn(async () => ({ ask: null, problem: 'none' as const })),
    'worktree.decide': vi.fn(async () => ({ worktree: null, done: null, pr: null, problem: 'expired' as const })),
    'worktree.openPr': vi.fn(async () => ({ opened: false })),
    'terminal.open': vi.fn(async () => ({ terminal: null, problem: 'no_worktree' as const })),
    'terminal.write': vi.fn(async () => ({ written: false })),
    'terminal.resize': vi.fn(async () => ({ resized: false })),
    'terminal.read': vi.fn(async () => ({ data: '', cursor: 0, skipped: false, ended: true, exitCode: null, gone: true })),
    'terminal.kill': vi.fn(async () => ({ killed: false })),
    'botSessions.list': vi.fn(async () => ({ sites: [] })),
    'botSessions.signOut': vi.fn(async () => ({ removed: 0 })),
    'botSessions.signOutAll': vi.fn(async () => ({ removed: 0 })),
    'pipeline.start': vi.fn(async () => ({ threadIds: [] })),
    'team.list': vi.fn(async () => ({ teams: [] })),
    'team.save': vi.fn(async () => {
      throw new Error('not in this test');
    }),
    'team.delete': vi.fn(async () => ({ deleted: false })),
    'team.estimate': vi.fn(async () => ({ roles: [], lowUsd: 0, highUsd: 0, listLowUsd: 0, listHighUsd: 0, seconds: 0, unknownRoles: 0 })),
    'team.run': vi.fn(async () => ({ runId: '00000000-0000-4000-8000-000000000001', threadIds: [] })),
    'team.runs': vi.fn(async () => ({ runs: [] })),
    'team.exportPack': vi.fn(async () => ({ text: '' })),
    'team.importPack': vi.fn(async () => {
      throw new Error('not in this test');
    }),
    'run.reportPaint': vi.fn(async () => ({ recorded: true })),
    'engine.prewarm': vi.fn(async () => ({ warmed: true })),
    'approval.listPending': vi.fn(async () => ({ approvals: [] })),
    'run.stopAll': vi.fn(async () => ({ stopped: 0 })),
    'run.cancel': vi.fn(async () => ({ cancelled: false })),
    'tool.get': vi.fn(async () => null),
    'secret.put': vi.fn(async () => ({ ok: true as const })),
    'secret.delete': vi.fn(async () => ({ deleted: false })),
    'secret.list': vi.fn(async () => ({ labels: [] })),
    'secret.has': vi.fn(async () => ({ exists: false })),
    'usage.today': vi.fn(async () => ({ tokens: 0, costUsd: 0, backgroundCostUsd: 0, capUsd: null })),
    'usage.runs': vi.fn(async () => ({ runs: [] })),
    'usage.daily': vi.fn(async () => ({ days: [] })),
    'usage.bots': vi.fn(async () => ({ bots: [] })),
    'usage.engines': vi.fn(async () => ({ engines: [] })),
    'usage.plans': vi.fn(async () => ({ plans: [] })),
    'usage.series': vi.fn(async () => ({ days: [] })),
    'usage.threads': vi.fn(async () => ({ threads: [] })),
    'usage.planValue': vi.fn(async () => ({ month: '2026-12', from: '2026-12-01', to: '2026-12-17', source: { kind: 'pinned' as const, name: 'litellm', date: '2026-12-12' }, accounts: [] })),
    'usage.setPlanPrice': vi.fn(async () => ({ ok: true as const })),
    'usage.refreshPrices': vi.fn(async () => ({ ok: false as const, reason: 'network' as const })),
    'usage.week': vi.fn(async () => ({
      from: '2026-12-06',
      to: '2026-12-12',
      costUsd: 0,
      tokens: 0,
      runs: 0,
      costEstimated: false,
      uncostedRuns: 0,
      previousCostUsd: 0,
      previousTokens: 0,
      capUsd: null,
    })),
    'memory.list': vi.fn(async () => ({ facts: [], pinned: { used: 0, max: 1500 } })),
    'memory.add': vi.fn(async () => {
      throw new Error('unused');
    }),
    'memory.update': vi.fn(async () => {
      throw new Error('unused');
    }),
    'memory.pin': vi.fn(async () => ({ fact: null, full: false })),
    'memory.forget': vi.fn(async () => ({ forgotten: false })),
    'memory.importPick': vi.fn(async () => ({ preview: null })),
    'memory.importApply': vi.fn(async () => ({ added: 0 })),
    'offers.list': vi.fn(async () => ({ offers: [] })),
    'offers.close': vi.fn(async () => ({ closed: false })),
    'brief.get': vi.fn(async () => ({ settings: { enabled: false, time: '08:00' }, today: null })),
    'brief.set': vi.fn(async () => ({ settings: { enabled: false, time: '08:00' } })),
    'brief.now': vi.fn(async () => {
      throw new Error('not used');
    }),
    'attach.pick': vi.fn(async () => ({ files: [], refused: [] })),
    'attach.url': vi.fn(async () => ({ files: [], refused: [] })),
    'attach.drop': vi.fn(async () => ({ files: [], refused: [] })),
    'bot.list': vi.fn(async () => ({ bots: [] })),
    'bot.get': vi.fn(async () => null),
    'bot.create': vi.fn(async () => {
      throw new BotRuleError('BOT_LIMIT');
    }),
    'bot.update': vi.fn(async () => {
      throw new BotRuleError('BOT_NAME_TAKEN');
    }),
    'bot.delete': vi.fn(async () => ({ deleted: true as const, archived: false })),
    'bot.draft': vi.fn(async () => ({
      name: 'Helper',
      avatar: 'sky' as const,
      rolePrompt: 'Helps',
      description: '',
      engine: 'claude' as const,
      approvalLevel: 'ask_risky' as const,
      budgetDaily: null,
      tone: null,
      source: 'words' as const,
    })),
    'bot.packExport': vi.fn(async () => ({ text: '{}' })),
    'bot.packPreview': vi.fn(async () => {
      throw new BotRuleError('BOT_PACK_SECRET');
    }),
    'bot.packImport': vi.fn(async () => {
      throw new BotRuleError('BOT_PACK_INVALID');
    }),
    'bot.templates': vi.fn(async () => ({ templates: [] })),
    'room.list': vi.fn(async () => ({ rooms: [] })),
    'room.get': vi.fn(async () => null),
    'room.create': vi.fn(async () => ({
      id: THREAD,
      name: 'Team',
      memberIds: [THREAD],
      leadBotId: THREAD,
      capDaily: null,
      createdAt: AT,
      updatedAt: AT,
    })),
    'room.update': vi.fn(async () => {
      throw new RoomRuleError('ROOM_LEAD_NOT_MEMBER');
    }),
    'room.delete': vi.fn(async () => ({ deleted: true as const, archived: true })),
    'room.owner': vi.fn(async (p: { threadId: string }) => ({ threadId: p.threadId, ownerBotId: null, log: [] })),
    'room.setOwner': vi.fn(async (p: { threadId: string; botId: string }) => ({ threadId: p.threadId, ownerBotId: p.botId, log: [] })),
    'audit.list': vi.fn(async () => ({ events: [], hasMore: false })),
    'audit.export': vi.fn(async () => ({ saved: true, count: 0 })),
    'routine.list': vi.fn(async () => ({ routines: [] })),
    'routine.get': vi.fn(async () => null),
    'routine.create': vi.fn(async () => {
      throw new RoutineRuleError('ROUTINE_LIMIT');
    }),
    'routine.update': vi.fn(async () => {
      throw new NotFoundError();
    }),
    'routine.delete': vi.fn(async () => ({ deleted: true as const })),
    'routine.runNow': vi.fn(async () => {
      throw new BusyError();
    }),
    'routine.parseSchedule': vi.fn(async () => {
      throw new RoutineRuleError('SCHEDULE_NOT_UNDERSTOOD');
    }),
    'routine.previewSchedule': vi.fn(async () => {
      throw new RoutineRuleError('SCHEDULE_OUT_OF_RANGE');
    }),
    'routine.forecast': vi.fn(async () => {
      throw new NotFoundError();
    }),
    'job.start': vi.fn(async () => {
      throw new JobRuleError('JOB_OPEN');
    }),
    'job.get': vi.fn(async () => null),
    'job.answer': vi.fn(async () => ({ answered: false })),
    'job.cancel': vi.fn(async () => ({ cancelled: false })),
    'connection.list': vi.fn(async () => ({ connections: [] })),
    'connection.connect': vi.fn(async () => {
      throw new ConnectionRuleError('CONNECT_DENIED');
    }),
    'connection.revoke': vi.fn(async () => ({ revoked: false })),
    'connection.revokeAll': vi.fn(async () => ({ revoked: 0 })),
    'catalogue.search': vi.fn(async () => ({ entries: [], total: 0, status: { count: 0, syncedAt: null, fullAt: null } })),
    'catalogue.refresh': vi.fn(async () => {
      throw new CatalogueRuleError('CATALOGUE_UNAVAILABLE');
    }),
    'phone.get': vi.fn(async () => PHONE),
    'phone.set': vi.fn(async () => PHONE),
    'phone.test': vi.fn(async () => {
      throw new PhoneRuleError('PHONE_TIMEOUT');
    }),
    'slack.get': vi.fn(async () => SLACK),
    'slack.set': vi.fn(async () => SLACK),
    'slack.pasteToken': vi.fn(async () => {
      throw new SlackRuleError('SLACK_TOKEN_SHAPE');
    }),
    'slack.forget': vi.fn(async () => SLACK),
    'telegram.get': vi.fn(async () => TELEGRAM),
    'telegram.set': vi.fn(async () => TELEGRAM),
    'telegram.pasteToken': vi.fn(async () => {
      throw new TelegramRuleError('TELEGRAM_TOKEN_SHAPE');
    }),
    'telegram.pair': vi.fn(async () => {
      throw new TelegramRuleError('TELEGRAM_NEEDS_ON');
    }),
    'telegram.unpair': vi.fn(async () => TELEGRAM),
    'telegram.forget': vi.fn(async () => TELEGRAM),
    'ownServer.get': vi.fn(async () => OWN_SERVER),
    'ownServer.sendKey': vi.fn(async () => OWN_SERVER),
    'ownServer.removeKey': vi.fn(async () => OWN_SERVER),
    'ownServer.removeRoutine': vi.fn(async () => OWN_SERVER),
    'ownServer.runRoutine': vi.fn(async () => OWN_SERVER),
    'ownServer.forget': vi.fn(async () => OWN_SERVER),
    'ownServer.pastePairing': vi.fn(async () => {
      throw new OwnServerRuleError('OWN_SERVER_TEXT_SHAPE');
    }),
    'ownServer.pushRoutine': vi.fn(async () => {
      throw new OwnServerRuleError('OWN_SERVER_ENGINE');
    }),
    'gmailClient.get': vi.fn(async () => GMAIL),
    'gmailClient.setClientId': vi.fn(async () => GMAIL),
    'gmailClient.pasteSecret': vi.fn(async () => GMAIL),
    'gmailClient.connect': vi.fn(async () => GMAIL),
    'gmailClient.revoke': vi.fn(async () => GMAIL),
    'gmailClient.forget': vi.fn(async () => GMAIL),
    'githubClient.get': vi.fn(async () => GITHUB),
    'githubClient.setClientId': vi.fn(async () => GITHUB),
    'githubClient.connect': vi.fn(async () => GITHUB),
    'githubClient.cancel': vi.fn(async () => GITHUB),
    'githubClient.revoke': vi.fn(async () => GITHUB),
    'slackClient.get': vi.fn(async () => SLACK_CLIENT),
    'slackClient.setClientId': vi.fn(async () => SLACK_CLIENT),
    'slackClient.connect': vi.fn(async () => SLACK_CLIENT),
    'slackClient.revoke': vi.fn(async () => SLACK_CLIENT),
    'localMcp.list': vi.fn(async () => ({ servers: [] })),
    'localMcp.preview': vi.fn(async () => {
      throw new LocalMcpRuleError('LOCAL_MCP_SECRET_IN_ARGS');
    }),
    'localMcp.add': vi.fn(async () => Promise.reject(new Error('not used'))),
    'localMcp.setEnabled': vi.fn(async () => Promise.reject(new Error('not used'))),
    'localMcp.remove': vi.fn(async () => ({ removed: false })),
    'localMcp.pasteEnv': vi.fn(async () => Promise.reject(new Error('not used'))),
    'localMcp.check': vi.fn(async () => Promise.reject(new Error('not used'))),
    'apiProviders.get': vi.fn(async () => ({ providers: [] })),
    'apiProviders.pasteKey': vi.fn(async () => {
      throw new ApiProviderRuleError('API_PROVIDER_KEY_SHAPE');
    }),
    'apiProviders.forget': vi.fn(async () => ({ providers: [] })),
    'apiProviders.setModel': vi.fn(async () => ({ providers: [] })),
    'apiProviders.check': vi.fn(async () => ({ id: 'ollama' as const, health: 'ready' as const })),
    'devin.get': vi.fn(async () => ({ hasKey: false })),
    'devin.pasteKey': vi.fn(async () => {
      throw new ApiProviderRuleError('API_PROVIDER_KEY_SHAPE');
    }),
    'devin.forget': vi.fn(async () => ({ hasKey: false })),
    'devin.check': vi.fn(async () => ({ health: 'no_key' as const })),
    'accounts.list': vi.fn(async () => ({ accounts: [], ownOrder: false, settings: { askBeforeSwitch: false, sameCompany: false } })),
    'accounts.add': vi.fn(async () => Promise.reject(new Error('not used'))),
    'accounts.update': vi.fn(async () => Promise.reject(new Error('not used'))),
    'accounts.remove': vi.fn(async () => ({ removed: false })),
    'accounts.reorder': vi.fn(async () => ({ ok: true as const })),
    'accounts.setSettings': vi.fn(async () => ({ askBeforeSwitch: false, sameCompany: false })),
    'accounts.signIn': vi.fn(async () => ({ opened: false, problem: 'not_a_profile' as const })),
    'accounts.checkSignIn': vi.fn(async () => ({ results: [] })),
    'accounts.chat': vi.fn(async () => ({ account: null, switches: [], ask: null })),
    'accounts.answerSwitch': vi.fn(async () => ({ switched: false })),
    'accounts.openHandover': vi.fn(async () => ({ opened: false })),
    'meetings.series': vi.fn(async () => ({ series: [] })),
    'meetings.get': vi.fn(async () => ({ series: 'Board', decisions: [], openActions: [], meetings: [] })),
    'meetings.summary': vi.fn(async () => {
      throw new NotFoundError();
    }),
    'meetings.forget': vi.fn(async () => ({ forgotten: true as const })),
    'meetings.forgetSeries': vi.fn(async () => ({ forgotten: 0 })),
    'trophies.get': vi.fn(async () => { throw new Error('unused'); }),
    'trophies.seen': vi.fn(async () => ({ seen: 0 })),
    'trophies.equip': vi.fn(async () => ({ equipped: { theme: null, skins: {}, badges: {} } })),
    'machine.list': vi.fn(async () => ({ machines: [] })),
    'machine.add': vi.fn(async () => {
      throw new Error('unused');
    }),
    'machine.remove': vi.fn(async () => ({ machines: [] })),
    'machine.check': vi.fn(async ({ id }: { id: string }) => ({ machineId: id, reachable: true, os: 'windows' as const, clis: [], problem: null })),
    'machine.wslDistros': vi.fn(async () => ({ available: false, distros: [] })),
    'machine.ofBot': vi.fn(async ({ botId }: { botId: string }) => ({ botId, machineId: null })),
    'machine.setForBot': vi.fn(async ({ botId, machineId }: { botId: string; machineId: string | null }) => ({ botId, machineId })),
    'machine.ofThread': vi.fn(async ({ threadId }: { threadId: string }) => ({ threadId, machineId: null })),
    'machine.setForThread': vi.fn(async ({ threadId, machineId }: { threadId: string; machineId: string | null }) => ({ threadId, machineId })),
    'browser.get': vi.fn(async () => BROWSER),
    'browser.takeControl': vi.fn(async () => ({ ...BROWSER, control: 'person' as const, step: 'You took control' })),
    'browser.handBack': vi.fn(async () => BROWSER),
    'browser.close': vi.fn(async () => BROWSER_CLOSED),
    'browser.place': vi.fn(async () => ({ placed: true })),
    'browser.act': vi.fn(async () => ({ done: false, problem: 'not-in-control' as const, view: BROWSER })),
    'browser.clear': vi.fn(async () => BROWSER_CLOSED),
    'chatTools.get': vi.fn(async () => ({ tools: [] })),
    'chatTools.set': vi.fn(async () => ({ tools: [] })),
    'fileView.open': vi.fn(async () => ({ ok: false as const, problem: 'gone' as const })),
    'fileView.save': vi.fn(async () => ({ ok: false as const, problem: 'gone' as const })),
    'viz.frame': vi.fn(async () => ({ url: 'app://majarra/frames/3f2504e0-4f89-41d3-9a0c-0305e82c3301' })),
    'pc.get': vi.fn(async () => ({ ready: false, active: [] })),
    'pc.apps': vi.fn(async ({ botId }: { botId: string }) => ({ botId, apps: [] })),
    'pc.setApps': vi.fn(async ({ botId, apps }: { botId: string; apps: string[] }) => ({ botId, apps })),
    'pc.start': vi.fn(async () => ({ ready: false, active: [] })),
    'pc.stop': vi.fn(async () => ({ ready: false, active: [] })),
    'godMode.get': vi.fn(async () => ({ sessions: [], paymentReady: false })),
    'godMode.enable': vi.fn(async () => ({ sessions: [], paymentReady: false })),
    'godMode.stop': vi.fn(async () => ({ sessions: [], paymentReady: false })),
    'askBar.get': vi.fn(async () => ASK_BAR),
    'askBar.set': vi.fn(async () => ASK_BAR),
    'askBar.item': vi.fn(async () => ({ item: null })),
    'askBar.close': vi.fn(async () => ({ closed: true as const })),
    'askBar.submit': vi.fn(async () => ({ sent: true as const })),
    'askBar.ask': vi.fn(async () => ({ threadId: '00000000-0000-4000-8000-000000000001', runId: '00000000-0000-4000-8000-000000000002' })),
    'askBar.attach': vi.fn(async () => ({ files: [], refused: [] })),
    'documents.list': vi.fn(async () => ({ documents: [] })),
    'documents.get': vi.fn(async () => {
      throw new Error('none');
    }),
    'documents.keep': vi.fn(async () => ({ problem: 'not_written' as const })),
    'documents.discard': vi.fn(async () => ({ discarded: true as const })),
    'botFiles.list': vi.fn(async ({ botId }: { botId: string }) => ({ botId, files: [] })),
    'botFiles.add': vi.fn(async ({ botId }: { botId: string }) => ({ botId, files: [], refused: [] })),
    'botFiles.repick': vi.fn(async ({ botId }: { botId: string }) => ({ botId, files: [], refused: null })),
    'botFiles.remove': vi.fn(async ({ botId }: { botId: string }) => ({ botId, files: [] })),
    'recording.start': vi.fn(async () => ({ recording: true as const })),
    'recording.stop': vi.fn(async () => ({ draft: null, steps: 0, secret: 0 })),
    'askBar.open': vi.fn(async () => ({ opened: true as const })),
    'deepLink.take': vi.fn(async () => ({ link: null })),
    'job.siteWarnings': vi.fn(async () => ({ warnings: [] })),
    'voice.status': vi.fn(async () => VOICE),
    'voice.set': vi.fn(async () => VOICE),
    'voice.download': vi.fn(async () => {
      throw new VoiceRuleError('VOICE_NOT_AVAILABLE');
    }),
    'voice.cancelDownload': vi.fn(async () => VOICE),
    'voice.remove': vi.fn(async () => VOICE),
    'voice.transcribe': vi.fn(async () => ({ text: 'hello' })),
  };
}

const VOICE = {
  setting: { on: false, model: 'whisper-turbo' as const, language: 'ar' as const },
  engine: true,
  models: [],
  download: null,
  ready: false,
};

const BROWSER = {
  open: true,
  url: 'https://example.com/',
  control: 'bot' as const,
  step: null,
  botId: null,
  title: '',
  tabs: [{ id: 1, url: 'https://example.com/', title: '', active: true }],
  canGoBack: false,
  canGoForward: false,
};
const BROWSER_CLOSED = { ...BROWSER, open: false, url: '', control: 'stopped' as const, tabs: [] };

const ASK_BAR = { enabled: true, accelerator: 'Control+Alt+Space', registered: true, problem: null, offer: null, point: false, pointApps: [] };
const TELEGRAM = {
  enabled: false,
  route: { kind: 'chat' as const },
  token: false,
  paired: 0,
  pairing: null,
  state: 'off' as const,
  failure: null,
};
const OWN_SERVER = { server: null, reachable: false, keysHere: [], keysThere: [], routines: [] };
const SLACK = { enabled: false, ownerId: '', botId: null, appToken: false, botToken: false, state: 'off' as const, failure: null };
const GMAIL = { clientId: '', secretSaved: false, status: 'none' as const, calendar: 'none' as const, drive: 'none' as const };
const GITHUB = { clientId: '', status: 'none' as const, code: null, problem: null };
const SLACK_CLIENT = { clientId: '', status: 'none' as const };
const PHONE = { enabled: false, server: 'https://ntfy.sh', topic: 'majarra-AbCdEfGhIjKlMnOpQrStUv_-', showGoal: false };

describe('createIpcDispatcher', () => {
  it('answers a failed test push with its phone code, and never lets the renderer name a topic (P11-B2)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('phone.test', {})).resolves.toEqual({
      ok: false,
      error: { code: 'PHONE_TIMEOUT', message: 'The push server took too long' },
    });
    const bad = await dispatch('phone.set', { enabled: true, server: 'https://ntfy.sh', showGoal: false, topic: PHONE.topic });
    expect(bad.ok).toBe(false);
    expect(handlers['phone.set']).not.toHaveBeenCalled();
  });

  it('answers a copied text that is not a Devin token with its code, and never takes a token in a payload', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('devin.pasteKey', {})).resolves.toMatchObject({ ok: false, error: { code: 'API_PROVIDER_KEY_SHAPE' } });
    const bad = await dispatch('devin.pasteKey', { key: 'cog_x' });
    expect(bad.ok).toBe(false);
    expect(handlers['devin.pasteKey']).toHaveBeenCalledTimes(1);
    await expect(dispatch('devin.check', {})).resolves.toEqual({ ok: true, data: { health: 'no_key' } });
  });

  it('answers a wrong model API key with its code, and never takes a key in a payload (P3-F1)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('apiProviders.pasteKey', { id: 'openai' })).resolves.toEqual({
      ok: false,
      error: { code: 'API_PROVIDER_KEY_SHAPE', message: 'What is copied is not a key for that model API' },
    });
    const bad = await dispatch('apiProviders.pasteKey', { id: 'openai', key: 'sk-1' });
    expect(bad.ok).toBe(false);
    expect(handlers['apiProviders.pasteKey']).toHaveBeenCalledTimes(1);
  });

  it('answers own-server refusals with their codes, and never takes a pairing text or key in a payload (P10-B5)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('ownServer.pastePairing', {})).resolves.toEqual({
      ok: false,
      error: { code: 'OWN_SERVER_TEXT_SHAPE', message: 'What is copied is not a pairing text' },
    });
    expect((await dispatch('ownServer.pastePairing', { text: 'majarra-pair:1:abc' })).ok).toBe(false);
    expect(handlers['ownServer.pastePairing']).toHaveBeenCalledTimes(1);
    expect((await dispatch('ownServer.sendKey', { engine: 'openai', key: 'sk-1' })).ok).toBe(false);
    expect((await dispatch('ownServer.sendKey', { engine: 'claude' })).ok).toBe(false);
    expect(handlers['ownServer.sendKey']).not.toHaveBeenCalled();
    await expect(dispatch('ownServer.pushRoutine', { routineId: 'r1' })).resolves.toMatchObject({ ok: false, error: { code: 'OWN_SERVER_ENGINE' } });
    expect((await dispatch('ownServer.runRoutine', { id: 'not-a-uuid' })).ok).toBe(false);
    await expect(dispatch('ownServer.get', {})).resolves.toEqual({ ok: true, data: OWN_SERVER });
  });

  it('answers a wrong Telegram token with its code, and never takes a token or chat id in a payload (P8-B6)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('telegram.pasteToken', {})).resolves.toEqual({
      ok: false,
      error: { code: 'TELEGRAM_TOKEN_SHAPE', message: 'What is copied is not a Telegram bot token' },
    });
    expect((await dispatch('telegram.pasteToken', { value: '1:abc' })).ok).toBe(false);
    expect(handlers['telegram.pasteToken']).toHaveBeenCalledTimes(1);
    await expect(dispatch('telegram.pair', {})).resolves.toMatchObject({ ok: false, error: { code: 'TELEGRAM_NEEDS_ON' } });
    expect((await dispatch('telegram.pair', { chatId: '5550001' })).ok).toBe(false);
    await expect(dispatch('telegram.get', {})).resolves.toEqual({ ok: true, data: TELEGRAM });
  });

  it('answers a wrong Slack token with its code, and never takes a token in a payload (P12-I1)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('slack.pasteToken', { kind: 'bot' })).resolves.toEqual({
      ok: false,
      error: { code: 'SLACK_TOKEN_SHAPE', message: 'What is copied is not that Slack token' },
    });
    const bad = await dispatch('slack.pasteToken', { kind: 'bot', value: 'xoxb-123' });
    expect(bad.ok).toBe(false);
    expect(handlers['slack.pasteToken']).toHaveBeenCalledTimes(1);
  });

  it('answers a local server refusal with its code, and add takes only a preview id', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    const input = { name: 'Files', command: 'npx', args: ['x'], envNames: [], cwd: null };
    await expect(dispatch('localMcp.preview', input)).resolves.toEqual({
      ok: false,
      error: { code: 'LOCAL_MCP_SECRET_IN_ARGS', message: 'A key goes in a variable, not in the command line' },
    });
    expect((await dispatch('localMcp.add', input)).ok).toBe(false);
    expect((await dispatch('localMcp.pasteEnv', { id: 'local-0123456789ab', name: 'KEY', value: 'v' })).ok).toBe(false);
    expect(handlers['localMcp.add']).not.toHaveBeenCalled();
    expect(handlers['localMcp.pasteEnv']).not.toHaveBeenCalled();
  });

  it('answers voice rule codes, and takes only 16 kHz float samples to transcribe (P12-B3)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('voice.download', { model: 'whisper-turbo' })).resolves.toEqual({
      ok: false,
      error: { code: 'VOICE_NOT_AVAILABLE', message: 'This speech model is not available yet' },
    });
    await expect(dispatch('voice.transcribe', { pcm: new Float32Array(16_000) })).resolves.toEqual({ ok: true, data: { text: 'hello' } });
    for (const pcm of [[0.1, 0.2], new Float64Array(16_000), new Float32Array(10), new Float32Array(16_000 * 31), 'audio']) {
      expect((await dispatch('voice.transcribe', { pcm })).ok).toBe(false);
    }
    expect((await dispatch('voice.download', { model: 'other' })).ok).toBe(false);
    expect(handlers['voice.transcribe']).toHaveBeenCalledTimes(1);
    expect(handlers['voice.download']).toHaveBeenCalledTimes(1);
  });

  it('validates bot.* payloads and answers team rule codes (P2-B1)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('bot.create', { name: 'x', avatar: 'sky' })).resolves.toEqual({
      ok: false,
      error: { code: 'BOT_LIMIT', message: 'A team has at most 8 bots' },
    });
    await expect(dispatch('bot.update', { botId: THREAD, name: 'y' })).resolves.toEqual({
      ok: false,
      error: { code: 'BOT_NAME_TAKEN', message: 'Another bot already has that name' },
    });
    for (const [channel, payload] of [
      ['bot.create', { name: 'x', avatar: 'moon' }],
      ['bot.create', { name: 'x', avatar: 'sky', engine: 'qwen' }],
      ['bot.update', { botId: THREAD }],
      ['bot.get', { botId: 'bot-general' }],
      ['bot.delete', { botId: THREAD, force: true }],
      ['bot.list', { archived: true }],
    ] as const) {
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['bot.get']).not.toHaveBeenCalled();
    expect(handlers['bot.delete']).not.toHaveBeenCalled();
    expect(handlers['bot.list']).not.toHaveBeenCalled();
  });

  it('validates room.* payloads and answers room rule codes (P2-B2)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('room.create', { name: 'Team', memberIds: [THREAD] })).resolves.toMatchObject({ ok: true });
    await expect(dispatch('room.update', { roomId: THREAD, leadBotId: THREAD })).resolves.toEqual({
      ok: false,
      error: { code: 'ROOM_LEAD_NOT_MEMBER', message: 'The lead must be a member of the room' },
    });
    for (const [channel, payload] of [
      ['room.create', { name: 'Team', memberIds: [] }],
      ['room.create', { name: 'Team', memberIds: [THREAD], leadBotId: '9f2504e0-4f89-41d3-9a0c-0305e82c3301' }],
      ['room.update', { roomId: THREAD }],
      ['room.get', { roomId: 'room-1' }],
      ['room.delete', { roomId: THREAD, force: true }],
      ['room.list', { archived: true }],
    ] as const) {
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['room.get']).not.toHaveBeenCalled();
    expect(handlers['room.delete']).not.toHaveBeenCalled();
    expect(handlers['room.list']).not.toHaveBeenCalled();
  });

  it('validates audit.list payloads before the log is read (P4-B3)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('audit.list', { limit: 20 })).resolves.toEqual({ ok: true, data: { events: [], hasMore: false } });
    for (const payload of [{}, { limit: 0 }, { limit: 500 }, { limit: 5, before: 0 }, { limit: 5, kind: 'tool_call' }]) {
      await expect(dispatch('audit.list', payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['audit.list']).toHaveBeenCalledTimes(1);
  });

  it('validates audit.list filters and audit.export windows before main reads or saves (P4-F1)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('audit.list', { limit: 20, kinds: ['tool_call'], botId: 'b1' })).resolves.toMatchObject({ ok: true });
    await expect(dispatch('audit.export', { from: 1, through: 3, kinds: ['secret_put'] })).resolves.toEqual({
      ok: true,
      data: { saved: true, count: 0 },
    });
    for (const payload of [{ limit: 5, kinds: [] }, { limit: 5, kinds: ['x'] }, { limit: 5, botId: '' }]) {
      await expect(dispatch('audit.list', payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    for (const payload of [{}, { from: 3, through: 1 }, { from: 1, through: 2, path: 'C:\\x.json' }, { from: 1, through: 2, json: '{}' }]) {
      await expect(dispatch('audit.export', payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['audit.list']).toHaveBeenCalledTimes(1);
    expect(handlers['audit.export']).toHaveBeenCalledTimes(1);
  });

  it('validates job.* payloads and maps an open job to JOB_OPEN (P11-F1)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('job.start', { threadId: THREAD, goal: 'Build me a website' })).resolves.toEqual({
      ok: false,
      error: { code: 'JOB_OPEN', message: 'This thread already has an unfinished job' },
    });
    await expect(dispatch('job.get', { threadId: THREAD })).resolves.toEqual({ ok: true, data: null });
    await expect(dispatch('job.answer', { jobId: 'j1', text: 'Use the blue one', budgetUsd: null })).resolves.toEqual({
      ok: true,
      data: { answered: false },
    });
    await expect(dispatch('job.cancel', { jobId: 'j1' })).resolves.toEqual({ ok: true, data: { cancelled: false } });
    for (const [channel, payload] of [
      ['job.start', { threadId: THREAD, goal: '   ' }],
      ['job.start', { threadId: THREAD, goal: 'x'.repeat(4001) }],
      ['job.start', { threadId: 'not-a-uuid', goal: 'x' }],
      ['job.start', { threadId: THREAD, goal: 'x', budgetUsd: 0 }],
      ['job.start', { threadId: THREAD, goal: 'x', budgetUsd: 1001 }],
      ['job.start', { threadId: THREAD, goal: 'x', command: 'rm -rf /' }],
      ['job.answer', { jobId: 'j1', text: '  ' }],
      ['job.answer', { jobId: 'j1', text: 'x'.repeat(2001) }],
      ['job.cancel', { jobId: '' }],
    ] as const) {
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['job.start']).toHaveBeenCalledTimes(1);
  });

  it('validates connection.* payloads and maps a sign-in that did not finish to a code (P6-B2)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('connection.list', {})).resolves.toEqual({ ok: true, data: { connections: [] } });
    await expect(dispatch('connection.connect', { serverUrl: 'https://mcp.example.test/mcp', name: 'Notion' })).resolves.toEqual({
      ok: false,
      error: { code: 'CONNECT_DENIED', message: 'The sign-in was refused or closed' },
    });
    await expect(dispatch('connection.revoke', { id: 'c1' })).resolves.toEqual({ ok: true, data: { revoked: false } });
    await expect(dispatch('connection.revokeAll', {})).resolves.toEqual({ ok: true, data: { revoked: 0 } });
    for (const [channel, payload] of [
      ['connection.connect', { serverUrl: 'http://mcp.example.test/mcp', name: 'x' }],
      ['connection.connect', { serverUrl: 'https://mcp.example.test/mcp', name: '  ' }],
      ['connection.connect', { serverUrl: 'https://mcp.example.test/mcp', name: 'x', accessToken: 'abc' }],
      ['connection.revoke', { id: '' }],
      ['connection.revokeAll', { all: true }],
    ] as const) {
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['connection.connect']).toHaveBeenCalledTimes(1);
  });

  it('validates routine.* payloads and maps routine refusals to codes (P5-B1)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    const ROUTINE = '0d6c1b2a-3f40-4a51-8b62-7c8d9e0f1c01';
    await expect(dispatch('routine.list', {})).resolves.toEqual({ ok: true, data: { routines: [] } });
    await expect(
      dispatch('routine.create', { name: 'x', botId: THREAD, prompt: 'p', schedule: { kind: 'interval', minutes: 30 } }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'ROUTINE_LIMIT' } });
    await expect(dispatch('routine.update', { routineId: ROUTINE, enabled: false })).resolves.toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    await expect(dispatch('routine.runNow', { routineId: ROUTINE })).resolves.toMatchObject({ ok: false, error: { code: 'BUSY' } });
    await expect(dispatch('routine.parseSchedule', { text: 'whenever' })).resolves.toEqual({
      ok: false,
      error: { code: 'SCHEDULE_NOT_UNDERSTOOD', message: 'The schedule was not understood' },
    });
    await expect(dispatch('routine.previewSchedule', { schedule: { kind: 'interval', minutes: 2 } })).resolves.toMatchObject({
      ok: false,
      error: { code: 'SCHEDULE_OUT_OF_RANGE' },
    });
    for (const [channel, payload] of [
      ['routine.get', {}],
      ['routine.create', { name: 'x', prompt: 'p', schedule: { kind: 'interval', minutes: 30 } }],
      ['routine.create', { name: 'x', botId: THREAD, prompt: 'p', schedule: { kind: 'cron', expr: '99 * * * *' } }],
      ['routine.parseSchedule', { text: '' }],
      ['routine.previewSchedule', { schedule: { kind: 'cron', expr: 'x'.repeat(101) } }],
      ['routine.previewSchedule', { schedule: { kind: 'interval', minutes: 1.5 } }],
      ['routine.previewSchedule', { schedule: { kind: 'once', at: 'tomorrow' } }],
      ['routine.previewSchedule', { schedule: { kind: 'cron', expr: '0 9 * * *' }, timezone: 'Mars/Olympus' }],
      ['routine.runNow', { routineId: ROUTINE, now: true }],
      ['routine.forecast', { routineId: ROUTINE, days: 30 }],
    ] as const) {
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['routine.get']).not.toHaveBeenCalled();
  });

  it('validates usage.* payloads before the ledger sees them (P1-B5)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('usage.daily', { days: 7 })).resolves.toEqual({ ok: true, data: { days: [] } });
    expect(handlers['usage.daily']).toHaveBeenCalledWith({ days: 7 });
    for (const [channel, payload] of [
      ['usage.daily', { days: 91 }],
      ['usage.daily', { days: 0 }],
      ['usage.runs', { threadId: 'nope' }],
      ['usage.today', { all: true }],
    ] as const) {
      await expect(dispatch(channel, payload)).resolves.toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['usage.runs']).not.toHaveBeenCalled();
    expect(handlers['usage.today']).not.toHaveBeenCalled();
    expect(handlers['usage.daily']).toHaveBeenCalledTimes(1);
  });

  it('runs the handler with the validated payload', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    await expect(dispatch('app.ping', { nonce: 'n1' })).resolves.toEqual({
      ok: true,
      data: { pong: true, nonce: 'n1', version: '0.0.0' },
    });
    expect(handlers['app.ping']).toHaveBeenCalledWith({ nonce: 'n1' });
  });

  it('never reaches a handler for a channel off the allowlist', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    for (const channel of ['shell.exec', '__proto__', 'constructor', 'toString', '']) {
      const res = await dispatch(channel, {});
      expect(res).toMatchObject({ ok: false, error: { code: 'UNKNOWN_CHANNEL' } });
    }
    for (const fn of Object.values(handlers)) expect(fn).not.toHaveBeenCalled();
  });

  it('never reaches a handler with an invalid payload', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    const res = await dispatch('thread.send', { threadId: THREAD, text: 'hi', extra: 1 });
    expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(handlers['thread.send']).not.toHaveBeenCalled();
  });

  it('never saves an onboarding state off the strict shape (P5-F2)', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    for (const payload of [{ done: true }, { done: true, step: 'tour' }, { done: 1, step: 'meet' }, { done: true, step: 'meet', x: 1 }]) {
      const res = await dispatch('settings.setOnboarding', payload);
      expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['settings.setOnboarding']).not.toHaveBeenCalled();
    await expect(dispatch('settings.setOnboarding', { done: true, step: 'team' })).resolves.toEqual({
      ok: true,
      data: { done: true, step: 'team' },
    });
  });

  it('never saves an unknown locale or one with extra fields', async () => {
    const handlers = makeHandlers();
    const dispatch = createIpcDispatcher(handlers);
    for (const payload of [{ locale: 'fr' }, { locale: 'en', dir: 'ltr' }, {}]) {
      const res = await dispatch('settings.setLocale', payload);
      expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    }
    expect(handlers['settings.setLocale']).not.toHaveBeenCalled();
    await expect(dispatch('settings.setLocale', { locale: 'en' })).resolves.toEqual({ ok: true, data: { locale: 'en' } });
  });

  it('turns a handler crash into INTERNAL without leaking its message', async () => {
    const handlers = makeHandlers();
    handlers['thread.list'] = vi.fn(async () => {
      throw new Error('db at C:/Users/secret/sk-live-123 failed');
    });
    const onError = vi.fn();
    const dispatch = createIpcDispatcher(handlers, { onError });
    const res = await dispatch('thread.list', {});
    expect(res).toEqual({ ok: false, error: { code: 'INTERNAL', message: 'Request failed' } });
    expect(JSON.stringify(res)).not.toContain('secret');
    expect(onError).toHaveBeenCalledWith('thread.list', expect.any(Error));
  });

  it('reports NOT_IMPLEMENTED for stub handlers', async () => {
    const handlers = makeHandlers();
    handlers['thread.list'] = vi.fn(async () => {
      throw new NotImplementedError('thread.list');
    });
    await expect(createIpcDispatcher(handlers)('thread.list', {})).resolves.toEqual({
      ok: false,
      error: { code: 'NOT_IMPLEMENTED', message: 'Not implemented yet' },
    });
  });

  it('reports NOT_FOUND without echoing the id', async () => {
    const handlers = makeHandlers();
    handlers['thread.send'] = vi.fn(async () => {
      throw new NotFoundError();
    });
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
    const res = await createIpcDispatcher(handlers)('thread.send', { threadId: id, text: 'hi' });
    expect(res).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    expect(JSON.stringify(res)).not.toContain(id);
  });

  it('reports SECRET_STORE_UNAVAILABLE when OS encryption is missing (P0-B5)', async () => {
    const handlers = makeHandlers();
    handlers['secret.put'] = vi.fn(async () => {
      throw new SecretUnavailableError();
    });
    const onError = vi.fn();
    const res = await createIpcDispatcher(handlers, { onError })('secret.put', { label: 'openai', value: 'sk-1' });
    expect(res).toEqual({
      ok: false,
      error: { code: 'SECRET_STORE_UNAVAILABLE', message: 'Secure storage is not available on this device' },
    });
    expect(onError).not.toHaveBeenCalled();
  });

  it('never echoes or hands on a secret.put value it rejects (P0-B5)', async () => {
    const handlers = makeHandlers();
    const onError = vi.fn();
    const value = 'sk-live-NEVER-ECHO';
    const res = await createIpcDispatcher(handlers, { onError })('secret.put', { label: 'BAD', value });
    expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_PAYLOAD' } });
    expect(JSON.stringify(res)).not.toContain(value);
    expect(handlers['secret.put']).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports BUSY when the thread already has a live run', async () => {
    const handlers = makeHandlers();
    handlers['thread.send'] = vi.fn(async () => {
      throw new BusyError();
    });
    const res = await createIpcDispatcher(handlers)('thread.send', {
      threadId: '0f8fad5b-d9cb-469f-a165-70867728950e',
      text: 'hi',
    });
    expect(res).toEqual({ ok: false, error: { code: 'BUSY', message: 'A reply is still running' } });
  });

  it('requires a handler for every allowlisted channel', () => {
    const handlers = makeHandlers() as Partial<IpcHandlers>;
    delete handlers['thread.get'];
    expect(() => createIpcDispatcher(handlers as IpcHandlers)).toThrow(/thread\.get/);
  });
});

describe('registerIpcHandlers', () => {
  function fakeIpcMain() {
    const registered = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();
    return {
      registered,
      handle: vi.fn((channel: string, fn: (event: unknown, payload: unknown) => Promise<unknown>) => {
        registered.set(channel, fn);
      }),
    };
  }

  it('registers exactly the allowlisted channels', () => {
    const ipc = fakeIpcMain();
    registerIpcHandlers(ipc, createIpcDispatcher(makeHandlers()), () => true);
    expect([...ipc.registered.keys()].sort()).toEqual([...IPC_CHANNELS].sort());
  });

  it('rejects calls from an untrusted sender before dispatching', async () => {
    const ipc = fakeIpcMain();
    const handlers = makeHandlers();
    registerIpcHandlers(ipc, createIpcDispatcher(handlers), () => false);
    const fn = ipc.registered.get('app.ping');
    await expect(fn?.({}, {})).resolves.toEqual({
      ok: false,
      error: { code: 'FORBIDDEN_SENDER', message: 'Sender is not trusted' },
    });
    expect(handlers['app.ping']).not.toHaveBeenCalled();
  });

  it('dispatches calls from a trusted sender', async () => {
    const ipc = fakeIpcMain();
    registerIpcHandlers(ipc, createIpcDispatcher(makeHandlers()), () => true);
    await expect(ipc.registered.get('app.ping')?.({}, {})).resolves.toEqual({
      ok: true,
      data: { pong: true, nonce: null, version: '0.0.0' },
    });
  });
});
