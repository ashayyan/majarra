/**
 * Typed view of the preload bridge (window.majarra, P0-B3).
 *
 * The renderer has no dependency on @majarra/shared, so the v0 channel names and the
 * thread.list response shape are mirrored here. They match packages/shared/src/channels.ts
 * and, once PR #7 lands, packages/shared/src/thread.ts (ThreadSummary). Switch these to
 * imports when the renderer takes that dependency.
 */
import { PLAN_UNIT_NAMES, type EnginePlanUnitsView, type PlanUnitName } from './galaxy/model';
import type { TeamEffort } from './teams/model';
import type { FeatureBridgeRequests, GodModeTarget, SecretOk, TeamDraft, TeamDraftRole } from './featureRequests';
import type { MachineBridgeRequests } from './settings/machines';

export const BRIDGE_CHANNELS = Object.freeze([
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
] as const);

/** Mirrors THREAD_PAGE_MAX in packages/shared/src/tool.ts: most messages one thread.get page holds. */
export const THREAD_PAGE_MAX = 200;

/** Mirrors SECRET_LABEL_PATTERN and MAX_SECRET_VALUE_BYTES in packages/shared/src/secret.ts. */
export const SECRET_LABEL_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const MAX_SECRET_VALUE_BYTES = 8192;
/** Mirrors MAX_CLIPBOARD_TEXT in packages/shared/src/channels.ts. */
export const MAX_CLIPBOARD_TEXT = 1_000_000;

/** Mirrors MEMORY_TEXT_MAX in packages/shared/src/memory.ts: longest fact, after trimming. */
export const MEMORY_TEXT_MAX = 500;
/** P12-M2: most candidates one import shows (shared MEMORY_IMPORT_MAX). */
export const MEMORY_IMPORT_MAX = 300;

/** Same shape as memoryFactSchema in @majarra/shared (P2-B3). */
/** P12-G4: the morning brief. Titles are the person's own calendar and mail: data. */
/** P12-F3: which moments show a notification on this PC, and quiet hours (local HH:MM). */
export interface NotificationSettingsView {
  jobs: boolean;
  followUps: boolean;
  offers: boolean;
  brief: boolean;
  quiet: { from: string; to: string } | null;
}

/** P5-B6: how this PC can start Majarra at sign-in (shared LOGIN_ITEM_KINDS). */
export const LOGIN_ITEM_KINDS = ['windows', 'mac', 'none'] as const;
export type LoginItemKind = (typeof LOGIN_ITEM_KINDS)[number];

/** P5-B6: keep working when the window is closed; start with the computer, in the background. */
export interface BackgroundSettingsView {
  keepWorking: boolean;
  startAtLogin: boolean;
  loginItem: LoginItemKind;
}

/** P5-B3: new versions, updated automatically or told (packages/shared/src/updates.ts). */
export const UPDATE_STATES = ['off', 'checking', 'current', 'available', 'downloading', 'ready', 'failed'] as const;
export type UpdateStateView = (typeof UPDATE_STATES)[number];
export const UPDATE_MODES = ['auto', 'notify'] as const;
export type UpdateModeView = (typeof UPDATE_MODES)[number];
export interface UpdateStatusView {
  check: boolean;
  state: UpdateStateView;
  /** auto: this build downloads and installs updates itself; notify: it only tells. */
  mode: UpdateModeView;
  current: string;
  latest: string | null;
  /** Per cent downloaded while downloading, else null. */
  progress: number | null;
  /** An update is ready and the person has not said Later: show "restart to finish". */
  notice: boolean;
  checkedAt: number | null;
}

/** P7-B1: messages waiting behind a live run (packages/shared/src/queue.ts). */
export const QUEUE_MAX_PER_THREAD = 20;
export interface QueuedMessageView {
  id: string;
  text: string;
  createdAt: string;
  /** From a copy of the data that was opened: it goes out only when the person sends it. */
  held?: true;
}

/** P8-B2: what the learning review proposes (packages/shared/src/learn.ts). */
export const LEARN_TEXT_MAX = 500;
// P8-B3: 'replay', the skill's steps no longer fit the tools available, so it was dropped.
export const LEARN_KEEP_PROBLEMS = ['gone', 'text', 'name', 'description', 'steps', 'too_long', 'secret', 'too_many', 'bot', 'replay'] as const;
export type LearnKeepProblemView = (typeof LEARN_KEEP_PROBLEMS)[number];
export interface LearnProposalView {
  id: string;
  kind: 'memory' | 'skill';
  /** A memory about the person ('user') or a bot's way of working ('bot'); null for a skill. */
  scope: 'user' | 'bot' | null;
  botName: string | null;
  /** The fact, or the skill's description. */
  text: string;
  skillName: string | null;
  skillSteps: string | null;
  /** Keeping it replaces a skill of the same name (the old version is kept beside it). */
  updatesSkill: boolean;
  threadId: string;
  createdAt: string;
  /** P8-B1: add a fact, replace one (before: its text now), or move one out of the always-read memory. */
  action: 'add' | 'replace' | 'archive';
  before: string | null;
  /** Suggested in a chat that read outside content. */
  outside: boolean;
}
export interface LearnStateView {
  review: boolean;
  proposals: LearnProposalView[];
}

/** Mirrors packages/shared/src/voice.ts (P12-B3). */
export const VOICE_MODEL_IDS = ['whisper-turbo', 'cohere-transcribe', 'whisper-small'] as const;
export type VoiceModelIdView = (typeof VOICE_MODEL_IDS)[number];
export const VOICE_SAMPLE_RATE = 16_000;
export const VOICE_MAX_SECONDS = 30;
export const VOICE_MIN_SAMPLES = VOICE_SAMPLE_RATE / 10;
export const VOICE_TEXT_MAX = 4000;
export const VOICE_DOWNLOAD_ERRORS = ['network', 'checksum', 'disk', 'unavailable'] as const;
export interface VoiceSettingView {
  on: boolean;
  model: VoiceModelIdView;
}
export interface VoiceModelView {
  id: VoiceModelIdView;
  bytes: number;
  available: boolean;
  installed: boolean;
}
export interface VoiceDownloadView {
  model: VoiceModelIdView;
  state: 'running' | 'failed';
  receivedBytes: number;
  totalBytes: number;
  error: (typeof VOICE_DOWNLOAD_ERRORS)[number] | null;
}
export interface VoiceStatusView {
  setting: VoiceSettingView;
  engine: boolean;
  models: VoiceModelView[];
  download: VoiceDownloadView | null;
  ready: boolean;
}

/** Mirrors packages/shared/src/bot-files.ts (P12-M1b). */
export const BOT_FILES_MAX = 10;
export const BOT_FILE_REFUSALS = ['full', 'duplicate', 'too_large', 'not_text', 'unreadable'] as const;
export type BotFileRefusal = (typeof BOT_FILE_REFUSALS)[number];

/** A file one bot remembers: its name, and whether it is still where it was picked. Never its place. */
export interface BotFileView {
  id: string;
  name: string;
  missing: boolean;
}

/** A site the bots' browser is signed in to (P12-M1): its name and how many cookies it keeps. */
export interface BotSessionSiteView {
  site: string;
  cookies: number;
}

export interface BriefSettingsView {
  enabled: boolean;
  /** Local time, HH:MM. */
  time: string;
}
export interface BriefView {
  day: string;
  madeAt: string;
  meetings: { title: string; at: string }[];
  deadlines: string[];
  waiting: number;
  /** P12-G5: Slack messages sent to the person, Notion pages with action items, and what to look at first. */
  messages: { where: string | null; text: string }[];
  notes: string[];
  first: BriefFirstView[];
  calendar: boolean;
  mail: boolean;
  chat: boolean;
  notebook: boolean;
}
export const BRIEF_FIRST_KINDS = ['waiting', 'meeting', 'deadline', 'message', 'note'] as const;
export interface BriefFirstView {
  kind: (typeof BRIEF_FIRST_KINDS)[number];
  title: string | null;
  at: string | null;
}

/** P12-G1: something coming that Majarra offers to take. The title is the person's own calendar or mail: data. */
export const OFFER_SOURCES = ['calendar', 'mail'] as const;
export interface OfferView {
  key: string;
  source: (typeof OFFER_SOURCES)[number];
  title: string;
  /** When it starts (ISO), or null for a mail. */
  at: string | null;
}

export interface MemoryFact {
  id: string;
  scope: 'user' | 'bot';
  /** Set for scope 'bot' only. */
  botId: string | null;
  text: string;
  /** 'user': typed in the memory panel. 'extracted': learned from a run (runId). */
  source: 'user' | 'extracted';
  runId: string | null;
  createdAt: string;
  /** The fact that replaced this one after an edit; null while current. */
  supersededBy: string | null;
  /** P8-B1: always read (pinned); false: in the searchable archive. */
  pinned: boolean;
  /** P8-B1: kept from a chat that read outside content. */
  outside: boolean;
}
/** P8-B1: how full one scope's always-read memory is, in characters. */
export interface MemoryPinnedUsage {
  used: number;
  max: number;
}

export type BridgeChannel = (typeof BRIDGE_CHANNELS)[number];

/** The machine.* requests live with their reader in settings/machines.ts, those of packages 1 to 6 in featureRequests.ts. */
export interface BridgeRequests extends MachineBridgeRequests, FeatureBridgeRequests {
  'app.ping': { nonce?: string };
  'engine.detect': Record<string, never>;
  /** P3-B6: which engines offered only once installed main found on PATH; ids only. */
  'engine.installed': Record<string, never>;
  /** `archived`: the archived chats instead, the last one put away on top. */
  'thread.list': { archived?: boolean };
  /** botId: a bot's thread (P2-B1); roomId: a room thread (P2-B2). Never both. */
  /** mode and model: the chat's own picks when it starts (never on a room). */
  'thread.create': { title: string; botId?: string; roomId?: string; mode?: ChatMode; model?: string };
  /**
   * A thread with its messages. With limit (1..THREAD_PAGE_MAX), one page of history (P1.5-F2): the
   * newest `limit` messages, or those just before the `before` message id; hasMore says older ones exist.
   * With `around`, the page holds that message; newer says later ones exist. One cursor at a time.
   * A stored reply lists its tools as { id, name, target, status }; tool.get has the input.
   */
  'thread.get': { threadId: string; limit?: number; before?: string; around?: string };
  /** An opened stored tool row's full input (P1.5-F2). Resolves { id, name, status, input } or null. */
  'tool.get': { toolRunId: string };
  /** P12-O3: with `attachments`, the ids attach.pick answered; their text goes as outside text. research: for this one turn. */
  'thread.send': { threadId: string; text: string; attachments?: string[]; research?: true } & SecretOk;
  /**
   * P7-B1: edit from here. A new chat with the words before `messageId`, then `text` sent in it.
   * Resolves { thread, message }; the source chat stays as it was. No text: nothing is sent, message is null.
   */
  'thread.fork': { threadId: string; messageId: string; text?: string } & SecretOk;
  /** P8-F2 `/model`: a plain chat's model for its later messages; null is the default. engine and effort: left out, unchanged. */
  'thread.setModel': { threadId: string; model: string | null; engine?: BotEngineChoice | null; effort?: TeamEffort | null };
  /** A chat's mode for its later messages; null is the bot's level, or a plain chat's default. Not a room's chat. */
  'thread.setMode': { threadId: string; mode: ChatMode | null };
  /** Agents (2026-12-19): a chat's helper limits. Resolves HelperLimitsView. */
  'thread.helpers': { threadId: string };
  /** Agents (2026-12-19): set them; null goes back to the defaults. Resolves HelperLimitsView. */
  'thread.setHelpers': { threadId: string; limits: HelperLimitsView | null };
  'approval.decide': { approvalId: string; decision: 'approve' | 'deny'; always?: true };
  /** P12-L1: which actions need a yes. Resolves YesRulesView. */
  'settings.getYesRules': Record<string, never>;
  /** P12-L1: save them; spend and password must stay 'ask'. Resolves YesRulesView. */
  'settings.setYesRules': YesRulesView;
  /** P12-L3: whether the auto review's second opinion is on. Resolves { enabled, allowLow }. */
  'settings.getAutoReview': Record<string, never>;
  /** P12-L3: turn it on or off. allowLow: it may also let a low-risk step run. Resolves { enabled, allowLow }. */
  'settings.setAutoReview': { enabled: boolean; allowLow?: boolean };
  /** P12-L2: whether this approval's card may offer Always allow, and for what. */
  'approval.alwaysOffer': { approvalId: string };
  'settings.listAllowRules': Record<string, never>;
  'settings.removeAllowRule': { id: string };
  /** P12-L4: an Ask first rule for one bot (null: chats with no bot). */
  'approval.privateCheck': { approvalId: string };
  /** P8-B3: a bot's skills (null: shared only). */
  'skills.list': { botId: string | null; archived?: boolean };
  'skills.get': { name: string; botId: string | null };
  /** P12-S3: a skill drafted from written instructions; nothing is kept. */
  'skills.draft': { instructions: string; title?: string };
  'skills.save': { name: string; description: string; body: string; botId: string | null };
  'skills.remove': { name: string; botId: string | null };
  /** P8-B4: skills unused for 30 days, suggested for the archive; nothing moves until a press. */
  'skills.curator': Record<string, never>;
  'skills.archive': { name: string; botId: string | null };
  'skills.unarchive': { name: string; botId: string | null };
  /** "Not now" on a curator suggestion: not suggested again for 30 days. */
  'skills.keepActive': { name: string; botId: string | null };
  /** S4: back one version; the version undone stays on disk. */
  'skills.undo': { name: string; botId: string | null };
  /** P8-B7: main's folder dialog reads a Claude Code folder; a preview only. */
  'skills.importPick': { botId: string | null };
  'skills.importApply': { previewId: string; skills: string[]; facts: number[]; botId: string | null };
  'skills.installPick': { botId: string | null; from: 'file' | 'folder' };
  'settings.addAskRule': { botId: string | null; scope: { kind: 'tool' | 'host' | 'command'; tool: string; value: string } };
  /** First-run onboarding (P5-F2): resolves { done, step }. A fresh profile answers { done: false, step: 'meet' }. */
  'settings.getOnboarding': Record<string, never>;
  /** Save where the person is, or that they finished or skipped. Strict: exactly { done, step }. */
  'settings.setOnboarding': OnboardingState;
  /** Whether bots may bring each other in by @mention (P12-H5): resolves { on }. On by default. */
  'settings.getBotToBot': Record<string, never>;
  /** Turn bots bringing each other in on or off. Strict: exactly { on }. */
  'settings.setBotToBot': { on: boolean };
  /** P9-F1: ways to save tokens, off by default: resolves { toolOutputStore }. */
  'settings.getTokenSavings': Record<string, never>;
  /** Turn the tool-output store on or off. Strict: exactly { toolOutputStore }. */
  'settings.setTokenSavings': { toolOutputStore: boolean; outputTrim: boolean };
  /** P12-F3: which moments notify on this PC, and quiet hours. Resolves NotificationSettingsView. */
  'settings.getNotifications': Record<string, never>;
  /** Save them all at once. Resolves the saved NotificationSettingsView. */
  'settings.setNotifications': NotificationSettingsView;
  /** P5-B6: keep working in the background. Resolves BackgroundSettingsView. */
  'settings.getBackground': Record<string, never>;
  /** Save both switches. Resolves what is in effect (start at sign-in needs keep working). */
  'settings.setBackground': { keepWorking: boolean; startAtLogin: boolean };
  /** First paint of a run's text, for speed telemetry (P1.5-B5); main stamps the time. */
  'run.reportPaint': { runId: string };
  /**
   * Start the thread's engine process before the user sends (P1.5-B4): call when a thread opens
   * or the composer gets its first keystroke. Never sends a prompt. Resolves { warmed }.
   */
  'engine.prewarm': { threadId: string };
  /** Kill switch (P1-B7): stop every run and engine process. Resolves { stopped }; never fails in main. */
  'run.stopAll': Record<string, never>;
  /** Esc in a thread (P1-B7): cancel that thread's running turn. Resolves { cancelled }. */
  'run.cancel': { threadId: string };
  /**
   * The thread's approvals still waiting on the person (P1-B9), oldest first, to show their cards
   * again after a thread switch or reload. Resolves { approvals: PendingApproval[] }. family: those of
   * its helpers, roles and handed-on chats too.
   */
  'approval.listPending': { threadId: string; family?: true };
  /**
   * Secret store (P0-B5): save an API key under a label. Resolves { ok: true }, or the error
   * SECRET_STORE_UNAVAILABLE when the device has no OS encryption. There is no channel that reads
   * a value back: has, list and delete work by label only.
   */
  'secret.put': { label: string; value: string };
  /** Resolves { deleted }. */
  'secret.delete': { label: string };
  /** Resolves { labels }, sorted. Never values. */
  'secret.list': Record<string, never>;
  /** Resolves { exists }. */
  'secret.has': { label: string };
  /**
   * Usage ledger (P1-B5): today's totals for the header. Resolves { tokens, costUsd,
   * backgroundCostUsd, capUsd } (capUsd null: no daily cap set), checked with readUsageToday.
   */
  'usage.today': Record<string, never>;
  /** Per-run usage of a thread, oldest first. Resolves { runs }. */
  'usage.runs': { threadId: string };
  /** The last `days` local days (1..90), oldest first. Resolves { days }. */
  'usage.daily': { days: number };
  /** P12-O4: totals per bot over the last `days` local days (1..90). Resolves { bots }. */
  'usage.bots': { days: number };
  /** P12-O4: this week against the week before. Resolves the meter's figures. */
  'usage.week': Record<string, never>;
  /** P3-F1: runs and cost per engine and model over the last `days` local days (1..90). Resolves { engines }. */
  'usage.engines': { days: number };
  /** P3-B12: what each subscription tool last said of its plan's room. Resolves { plans }. */
  'usage.plans': Record<string, never>;
  'usage.series': { days: number };
  /** P9-F1: tokens and cache share per thread over the last `days` local days (1..90). Resolves { threads }. */
  'usage.threads': { days: number };
  /** Plan value: this month's usage per account and model at the API list prices. Resolves { month, from, to, source, accounts }. */
  'usage.planValue': Record<string, never>;
  /** Plan value: the plan's name and monthly price for one account; null clears. Resolves { ok: true }. */
  'usage.setPlanPrice': { engine: string; planName: string | null; monthlyUsd: number | null };
  /** Plan value: main fetches the latest list prices now (only on the person's press). Resolves what changed, or why not. */
  'usage.refreshPrices': Record<string, never>;
  /**
   * Memory (P2-B3): one scope's facts, newest first; botId with scope 'bot' only.
   * includeSuperseded adds edited-away versions (audit). Resolves { facts: MemoryFact[] }.
   */
  'memory.list': { scope: 'user'; includeSuperseded?: boolean } | { scope: 'bot'; botId: string; includeSuperseded?: boolean };
  /** Add a fact the person typed (1..500 chars, trimmed). Resolves { fact }; unknown bot is NOT_FOUND. */
  'memory.add': { scope: 'user'; text: string } | { scope: 'bot'; botId: string; text: string };
  /** Edit = supersede: resolves { fact } (the new one); the old one is kept, hidden. Unknown id is NOT_FOUND. */
  'memory.update': { id: string; text: string };
  /** P8-B1: always read or archived. Resolves { fact, full }; full (fact null) when it would pass the cap. */
  'memory.pin': { id: string; pinned: boolean };
  /** Privacy: delete the fact and its earlier versions. Resolves { forgotten }. */
  'memory.forget': { id: string };
  // P12-M2: main opens its own file dialog; nothing is kept until importApply.
  'memory.importPick': Record<string, never>;
  'memory.importApply': ({ scope: 'user' } | { scope: 'bot'; botId: string }) & { previewId: string; picks: number[] };
  /** P12-G1: what is coming that Majarra offers to take. Resolves { offers: OfferView[] }. */
  'offers.list': Record<string, never>;
  /** Taken or set aside; never offered again. Resolves { closed }. */
  'offers.close': { key: string; taken: boolean };
  /** P12-G4: the morning brief's settings and today's brief, if made. */
  'brief.get': Record<string, never>;
  /** Turn it on or off and set its local time (HH:MM). Resolves { settings }. */
  'brief.set': BriefSettingsView;
  /** Make today's brief now. Resolves { today }. */
  'brief.now': Record<string, never>;
  /** P5-B3: whether updates are on and where they stand. Resolves UpdateStatusView. */
  'updates.status': Record<string, never>;
  /** Turn updates on (also checks once now) or off. Resolves UpdateStatusView. */
  'updates.setCheck': { check: boolean };
  /** Check now, on the person's press. Resolves UpdateStatusView. */
  'updates.checkNow': Record<string, never>;
  /** Main opens the newer version's release page in the browser. Resolves { opened }. */
  'updates.openPage': Record<string, never>;
  /** Auto mode, an update ready: main quits, installs it and starts Majarra again. Resolves { restarting }. */
  'updates.restart': Record<string, never>;
  /** Auto mode, an update ready: hide the notice; it installs when Majarra quits. Resolves UpdateStatusView. */
  'updates.later': Record<string, never>;
  /** P8-B2: the review switch and the proposals waiting. Resolves LearnStateView. */
  'learn.list': Record<string, never>;
  /** Keep a proposal, optionally in the person's own words. Resolves { kept, problem }. */
  'learn.keep': { id: string; text?: string };
  /** Drop a proposal. Resolves { discarded }. */
  'learn.discard': { id: string };
  /** Turn the review after each run on or off. Resolves LearnStateView. */
  'learn.setReview': { review: boolean };
  /**
   * P7-B1: a message written while a run is live waits; with none live it goes out now. Resolves
   * { queued, runId (null while it waits), problem ('full' when 20 already wait, else null) }.
   */
  'thread.queue.add': { threadId: string; text: string } & SecretOk;
  /** The thread's waiting messages, oldest first. Resolves { queued }. */
  'thread.queue.list': { threadId: string };
  /** Takes one out without sending it. Resolves { queued, removed }. */
  'thread.queue.remove': { threadId: string; id: string };
  /** Sends the oldest now (after a stop or an error); nothing while a run is live. Resolves { queued, runId }. */
  'thread.queue.sendNext': { threadId: string };
  /**
   * P7-B1 steering: a short note for the live run, read at its next step without stopping it.
   * Resolves { outcome: steered | queued | sent | approval_pending | full, note (the stored message
   * when steered), runId, queued, reason (engine | ending when queued) }. Never answers an approval.
   */
  'thread.queue.steer': { threadId: string; text: string } & SecretOk;
  /** P7-B4: the chat's own git worktree, or { worktree: null }. */
  'worktree.get': { threadId: string };
  /** Main asks for the folder in its own dialog. Resolves { worktree, problem }. */
  'worktree.create': { threadId: string };
  /** runId null: the whole copy against where it started. Resolves { files, truncated, problem }. */
  'worktree.diff': { threadId: string; runId: string | null };
  /** Commits everything on the chat's own branch. Resolves { worktree, problem }. */
  'worktree.commit': { threadId: string; message: string };
  /** Into the person's branch: only after their second press. Resolves { worktree, problem }. */
  'worktree.apply': { threadId: string; confirm: true };
  /** Deletes the copy and its branch: only after their second press. Resolves { removed, problem }. */
  'worktree.discard': { threadId: string; confirm: true };
  /**
   * Main checks a push or a pull request (remote on github.com, GitHub connected, not the default
   * branch) and resolves { ask, problem }: what the approval card shows. Nothing is sent yet.
   */
  'worktree.ask': { threadId: string; action: 'push' } | { threadId: string; action: 'pr'; title: string; body: string };
  /** The person's answer on that card, for that one ask. Resolves { worktree, done, pr, problem }. */
  'worktree.decide': { threadId: string; askId: string; decision: 'approve' | 'deny' };
  /** Opens the chat's last pull request on github.com in the person's browser. Resolves { opened }. */
  'worktree.openPr': { threadId: string };
  /**
   * P7-B6: the person's own shell in the chat's git worktree (main finds the folder and the
   * program). Resolves { terminal: { terminalId, shell } | null, problem }.
   */
  'terminal.open': { threadId: string; cols: number; rows: number };
  /** Keys typed or text pasted (at most 8000 characters a write). Resolves { written }. */
  'terminal.write': { terminalId: string; data: string };
  'terminal.resize': { terminalId: string; cols: number; rows: number };
  /** Output after the cursor; main may wait a moment for some. Resolves { data, cursor, skipped, ended, exitCode, gone }. */
  'terminal.read': { terminalId: string; cursor: number };
  /** Ends the shell and what it started. Resolves { killed }. */
  'terminal.kill': { terminalId: string };
  /**
   * P12-O3: main's own dialog for files to attach. Resolves { files: { id, name, cut? }[], refused:
   * { name, reason }[] }; never a path.
   */
  'attach.pick': { folder?: true };
  /**
   * Composer audit: a public https page or a GitHub repository, read by main as outside text.
   * Resolves like attach.pick; a refused address comes back as a refusal (not_public, unreachable, not_text).
   */
  'attach.url': { url: string };
  /**
   * Composer audit: what the person dropped or pasted on the box: each entry's path as dropped (a
   * folder's files as `folder/inner/file`), size, and bytes when read. Resolves like attach.pick.
   */
  'attach.drop': { entries: { path: string; size: number; bytes?: Uint8Array }[] };
  /** P12-O3b: documents the bots delivered this session, newest first. Resolves { documents }. */
  'documents.list': Record<string, never>;
  /** P12-O3b: one delivered document's words. Resolves { document, words }. */
  'documents.get': { id: string };
  /** P12-O3b: keep it with the person's edits; they change the file only. Resolves { document } or { problem }. */
  'documents.keep': { id: string; words: DocumentWordsView };
  /** P12-O3b: delete the file and forget it. Resolves { discarded: true }. */
  'documents.discard': { id: string };
  'botSessions.list': Record<string, never>;
  'botSessions.signOut': { site: string };
  'botSessions.signOutAll': Record<string, never>;
  /** P12-M1b: the files one bot remembers, by name. Resolves { botId, files: BotFileView[] }. */
  'botFiles.list': { botId: string };
  /** Main's own dialog picks files for the bot. Resolves { botId, files, refused }. */
  'botFiles.add': { botId: string };
  /** Pick a missing file again. Resolves { botId, files, refused: reason | null }. */
  'botFiles.repick': { botId: string; id: string };
  /** Forget one file; the file is not touched. Resolves { botId, files }. */
  'botFiles.remove': { botId: string; id: string };
  /** P12-S1, P12-S2: record the person's steps in Majarra's browser. Resolves { recording: true }. */
  'recording.start': Record<string, never>;
  /** Stop and get a draft skill. Resolves { draft: { name, description, body } | null, steps, secret }; nothing is kept. */
  'recording.stop': { title?: string };
  /**
   * P12-H4: bots in order, each step in a chat of its own. Resolves { threadIds: string[] }, the
   * steps' chats in order; NOT_FOUND when a bot is gone.
   */
  'pipeline.start': { title: string; goal: string; botIds: string[]; secretOk?: true };
  /** Model teams: saved teams, newest change first. Resolves { teams }, checked with teams/model.ts readTeam. */
  'team.list': Record<string, never>;
  /** Make a team, or change one by id. Resolves the team; NOT_FOUND when the bot is gone. */
  'team.save': TeamDraft;
  'team.delete': { id: string };
  /** Per role and total, from the person's own runs in 30 days. Resolves a TeamEstimateView. */
  'team.estimate': { roles: TeamDraftRole[] };
  /** Runs a saved team as a pipeline. Resolves { runId, threadIds }. */
  'team.run': { teamId: string; goal: string } & SecretOk;
  /** The team's last runs with estimate and real cost per role. Resolves { runs }. */
  'team.runs': { teamId: string };
  /** The team as a pack: its design, never a bot or a key. Resolves { text }. */
  'team.exportPack': { teamId: string };
  /** A pack's text saved as a new team for the bot picked. PACK_INVALID or PACK_SECRET when refused. */
  'team.importPack': { text: string; botId: string };
  /** Live bots, oldest first (P2-B1). Resolves { bots: BotSummary[] }, checked with listBots. */
  'bot.list': Record<string, never>;
  /** One live bot, or null. */
  'bot.get': { botId: string };
  /**
   * A new bot. Resolves the stored bot, or the errors BOT_LIMIT (MAX_BOTS live bots already) and
   * BOT_NAME_TAKEN (same name ignoring case).
   */
  'bot.create': BotFields & { name: string; avatar: BotAvatar };
  /** Change at least one field. Same errors as bot.create, and NOT_FOUND. */
  'bot.update': BotFields & { botId: string; name?: string; avatar?: BotAvatar };
  /** Resolves { deleted: true, archived } (archived: the bot had threads or runs, kept as history). */
  'bot.delete': { botId: string };
  /** P12-B10: a bot drafted from the person's words (readBotSuggestion). Creates nothing. */
  'bot.draft': { description: string };
  /** P12-B13: the chosen bots as pack text (readPackText). Refused with BOT_PACK_SECRET when one holds a secret. */
  'bot.packExport': { botIds: string[]; title: string };
  /** P12-B13: what importing the pack would do (readBotPackPreview). Creates nothing. BOT_PACK_INVALID / BOT_PACK_SECRET. */
  'bot.packPreview': { text: string };
  /** P12-B13: creates the pack's bots, every one at Ask every time. Same errors, and BOT_LIMIT. */
  'bot.packImport': { text: string };
  /** P12-B14: the job and industry templates the app ships (readBotTemplates). */
  'bot.templates': Record<string, never>;
  /** Live rooms, oldest first (P2-B2). Resolves { rooms: RoomSummary[] }, checked with listRooms. */
  'room.list': Record<string, never>;
  /** One live room, or null. */
  'room.get': { roomId: string };
  /**
   * A new room: 1..MAX_ROOM_MEMBERS distinct live bots; the lead (an untagged message goes to it)
   * defaults to the first. An unknown bot is NOT_FOUND.
   */
  'room.create': { name: string; memberIds: string[]; leadBotId?: string; capDaily?: number | null };
  /**
   * Change at least one field. memberIds replaces the list (a lead left out moves to the first
   * member); a lead outside the members is ROOM_LEAD_NOT_MEMBER; NOT_FOUND for an unknown room or bot.
   */
  'room.update': { roomId: string; name?: string; memberIds?: string[]; leadBotId?: string; capDaily?: number | null; pick?: RoomPick };
  /** Resolves { deleted: true, archived } (archived: the room had threads, which keep working). */
  'room.delete': { roomId: string };
  /** P12-H3: a room chat's owner and its newest changes: { threadId, ownerBotId, log }. */
  'room.owner': { threadId: string };
  /** Hand a room chat's work to another member. Answers like room.owner. */
  'room.setOwner': { threadId: string; botId: string };
  /**
   * The audit log, read-only (P4-B3): newest first, `limit` (1..AUDIT_LIST_MAX) entries, or those
   * just older than entry `before`. Resolves { events: AuditEntry[], hasMore }.
   */
  'audit.list': { limit: number; before?: number; kinds?: AuditKind[]; botId?: string };
  /**
   * P4-F1 "Save a copy": main asks where with its own save dialog and writes the entries with ids
   * from..through (both included) that pass the same filters, as JSON. Resolves { saved, count };
   * saved false when the person closed the dialog.
   */
  'audit.export': { from: number; through: number; kinds?: AuditKind[]; botId?: string };
  /** Every routine, oldest first (P5-B1). Resolves { routines: RoutineSummary[] }. */
  'routine.list': Record<string, never>;
  /** Resolves the routine, or null. */
  'routine.get': { routineId: string };
  /**
   * A new routine: exactly one of botId / roomId. Defaults: the computer's zone, enabled,
   * catchUp 'run_once', threadMode 'same', no cap. ROUTINE_LIMIT at MAX_ROUTINES_PER_TARGET on one bot or room; NOT_FOUND for
   * an unknown bot or room; SCHEDULE_OUT_OF_RANGE for a one-shot time already past.
   */
  'routine.create': { name: string; botId?: string; roomId?: string; prompt: string; schedule: RoutineSchedule } & RoutineOptions;
  /** Change at least one field; a new bot or room replaces the target. */
  'routine.update': { routineId: string; name?: string; botId?: string; roomId?: string; prompt?: string; schedule?: RoutineSchedule } & RoutineOptions;
  /** Resolves { deleted: true }. Its threads and runs stay. */
  'routine.delete': { routineId: string };
  /** Fire now, outside the schedule. Resolves { threadId, runId }; BUSY while it runs; the budget and cap codes. */
  'routine.runNow': { routineId: string };
  /**
   * One sentence to a schedule: resolves { schedule, echo, nextRuns } (echo: the schedule in words;
   * nextRuns: up to SCHEDULE_PREVIEW_RUNS ISO times, soonest first), or SCHEDULE_NOT_UNDERSTOOD
   * (never a guess) / SCHEDULE_OUT_OF_RANGE.
   */
  'routine.parseSchedule': { text: string; timezone?: string; workWeek?: WorkWeek };
  /**
   * A schedule set directly in Advanced, or a stored one, as main reads it: the same answer as
   * parseSchedule. A cron main can't read is SCHEDULE_NOT_UNDERSTOOD, an interval out of range
   * SCHEDULE_OUT_OF_RANGE. Main is the only judge of a schedule: the renderer keeps no cron rules.
   */
  'routine.previewSchedule': { schedule: RoutineSchedule; timezone?: string };
  /**
   * P5-B2: the fair-use forecast. Resolves { routineId, runsNext24h, runsLeftToday, avgCostUsd,
   * runsAveraged, cap: { source: 'routine' | 'bot', capUsd, spentUsd } | null, projectedUsd,
   * overCap, passesAtRun, onPlan } (RoutineForecastView); NOT_FOUND for an unknown routine.
   */
  'routine.forecast': { routineId: string };
  /**
   * Goal mode (P11-F1): start a job on a thread, worked to the end item by item. Resolves the
   * JobView; JOB_OPEN when the thread already has an unfinished job, NOT_FOUND for an unknown
   * thread. budgetUsd (>0, up to JOB_BUDGET_MAX_USD): stop and ask once the job spent this much.
   */
  'job.start': { threadId: string; goal: string; budgetUsd?: number; persist?: boolean; tries?: JobTries } & SecretOk;
  /** The thread's newest job, finished or not, or null. */
  'job.get': { threadId: string };
  /**
   * The person's answer to the job's one question (1..JOB_ANSWER_MAX chars, not blank). budgetUsd
   * answers a `cap` block: a new budget, or null for none. Resolves { answered } (false: it no longer waits).
   */
  'job.answer': { jobId: string; text: string; budgetUsd?: number | null; approve?: boolean; position?: number } & SecretOk;
  /** Stop the job and its running turn. Resolves { cancelled } (false: it had already ended). */
  'job.cancel': { jobId: string };
  /** P12-D3: sites in a goal that often stop automated browsers. */
  'job.siteWarnings': { goal: string };
  /** P12-B3: voice input. Resolves VoiceStatusView. */
  'voice.status': Record<string, never>;
  /** Turn voice on or off and pick the model. Strict: exactly these two. */
  'voice.set': VoiceSettingView;
  /** Start downloading a model, after the person said yes to its size. Resolves VoiceStatusView. */
  'voice.download': { model: VoiceModelIdView };
  'voice.cancelDownload': Record<string, never>;
  'voice.remove': { model: VoiceModelIdView };
  /** One hold's samples, mono at 16 kHz. Resolves { text } for the text box; nothing is sent. */
  'voice.transcribe': { pcm: Float32Array };
  /** Connector sign-ins (P6-B2). Resolves { connections: ConnectionView[] }. No token ever comes back. */
  'connection.list': Record<string, never>;
  /**
   * Opens the server's sign-in page in the person's browser and resolves the ConnectionView once
   * they finish there. serverUrl: https, or http on this machine. Refusals: CONNECTION_ERROR_CODES.
   */
  'connection.connect': { serverUrl: string; name: string };
  /** Forget one sign-in. Resolves { revoked } (false: there was none). */
  'connection.revoke': { id: string };
  /** Forget every sign-in. Resolves { revoked: count }. */
  'connection.revokeAll': Record<string, never>;
  /**
   * The connector catalogue on the device (P11-B3): vetted first, then community by title.
   * Resolves { entries: CatalogueEntryView[], total, status }. query: plain text, no wildcards.
   */
  'catalogue.search': { query?: string; offset?: number; limit?: number };
  /** Read the official MCP registry now and keep it. Resolves the status; CATALOGUE_UNAVAILABLE when it could not. */
  'catalogue.refresh': Record<string, never>;
  /** Job news on the phone (P11-B2). Resolves PhoneSettingsView. */
  'phone.get': Record<string, never>;
  /** Save the choices; main makes the topic (newTopic: a fresh one). Resolves PhoneSettingsView. */
  'phone.set': { enabled: boolean; server: string; showGoal: boolean; newTopic?: boolean };
  /** Send one test push now. Resolves { sent: true }; PHONE_UNREACHABLE / PHONE_REFUSED / PHONE_TIMEOUT. */
  'phone.test': Record<string, never>;
  /** Bots in Slack (P12-I1). Resolves SlackView; no answer ever carries a token. */
  'slack.get': Record<string, never>;
  /** Save the choices. Turning on needs an owner and both tokens: SLACK_NEEDS_OWNER / SLACK_NEEDS_TOKENS. */
  'slack.set': { enabled: boolean; ownerId: string; botId: string | null };
  /** Main reads the clipboard once and keeps the token if it fits; SLACK_CLIPBOARD_EMPTY / SLACK_TOKEN_SHAPE. */
  'slack.pasteToken': { kind: 'app' | 'bot' };
  /** Turn off and delete both tokens. Resolves SlackView. */
  'slack.forget': Record<string, never>;
  /** Messaging gateway v1: Telegram (P8-B6). Resolves TelegramView; no answer carries the token or a chat id. */
  'telegram.get': Record<string, never>;
  /** Save the choices: TELEGRAM_NEEDS_TOKEN to turn on without the token, TELEGRAM_TARGET_GONE for a gone bot or room. */
  'telegram.set': { enabled: boolean; route: TelegramRoute };
  /** Main reads the clipboard once and keeps the token if it fits; TELEGRAM_CLIPBOARD_EMPTY / TELEGRAM_TOKEN_SHAPE. */
  'telegram.pasteToken': Record<string, never>;
  /** A new one-time code to send to the bot; TELEGRAM_NEEDS_ON while off. */
  'telegram.pair': Record<string, never>;
  /** Unpair every chat. */
  'telegram.unpair': Record<string, never>;
  /** Turn off, unpair every chat and delete the token. */
  'telegram.forget': Record<string, never>;
  /** Majarra on the person's own server (P10-B5). Each resolves OwnServerView; no key or pairing text crosses. */
  'ownServer.get': Record<string, never>;
  /** Main reads the pairing text from the clipboard once and pairs; OWN_SERVER_CLIPBOARD_EMPTY / OWN_SERVER_TEXT_SHAPE / OWN_SERVER_PAIRED. */
  'ownServer.pastePairing': Record<string, never>;
  /** Send this PC's key for the provider; OWN_SERVER_NO_KEY without one. */
  'ownServer.sendKey': { engine: OwnServerEngine };
  'ownServer.removeKey': { engine: OwnServerEngine };
  /** Copy a routine to the server; OWN_SERVER_ENGINE for a Claude Code, Codex or room routine, OWN_SERVER_EVENT for an event one, OWN_SERVER_SKILL for one that runs a saved skill. */
  'ownServer.pushRoutine': { routineId: string };
  'ownServer.removeRoutine': { id: string };
  'ownServer.runRoutine': { id: string };
  /** Unpair on the server if it answers, and delete this PC's device key. */
  'ownServer.forget': Record<string, never>;
  /** Gmail with the person's own Google client (P6-B5). Resolves GmailClientView; never a secret or token. */
  'gmailClient.get': Record<string, never>;
  /** Save the client id (empty clears it); a new id ends the sign-in made with the old one. */
  'gmailClient.setClientId': { clientId: string };
  /** Main reads the clipboard once and keeps the secret if it fits; GMAIL_CLIPBOARD_EMPTY / GMAIL_SECRET_SHAPE. */
  'gmailClient.pasteSecret': Record<string, never>;
  /** Sign one app in, in the person's browser (no app: Gmail); GMAIL_NEEDS_CLIENT, or connection.connect's CONNECT_* codes. */
  'gmailClient.connect': { app?: GoogleApp };
  /**
   * End one app's sign-in and forget its tokens (no app: Gmail); the client stays. While another
   * of the apps is signed in, only here: Google ends them all at once, so the last one tells Google.
   */
  'gmailClient.revoke': { app?: GoogleApp };
  /** Revoke every app, then forget the client id and delete the secret. */
  'gmailClient.forget': Record<string, never>;
  /** GitHub with the person's own OAuth app (P6-B3). Resolves GithubClientView; never a token. */
  'githubClient.get': Record<string, never>;
  /** Save the client id (empty clears it); a new id forgets the sign-in made with the old one. GITHUB_BAD_CLIENT. */
  'githubClient.setClientId': { clientId: string };
  /** Start GitHub's device flow; answers with the code (status waiting). GITHUB_NEEDS_CLIENT / GITHUB_DEVICE_FLOW_OFF / GITHUB_BAD_CLIENT / CONNECT_*. */
  'githubClient.connect': Record<string, never>;
  /** Stop a sign-in that is waiting for the code. */
  'githubClient.cancel': Record<string, never>;
  /** Forget the sign-in's tokens here; the client id stays. */
  'githubClient.revoke': Record<string, never>;
  /** Slack's MCP server with the person's own Slack app (P6-B3). Resolves SlackClientView; never a token. */
  'slackClient.get': Record<string, never>;
  /** Save the client id (empty clears it); a new id forgets the sign-in made with the old one. SLACK_BAD_CLIENT. */
  'slackClient.setClientId': { clientId: string };
  /** Sign in in the browser; answers once Slack has said yes or no. SLACK_NEEDS_CLIENT / SLACK_BAD_CLIENT / SLACK_PORT_BUSY / CONNECT_*. */
  'slackClient.connect': Record<string, never>;
  /** Forget the sign-in's tokens here; the client id stays. */
  'slackClient.revoke': Record<string, never>;
  /** Local MCP servers on this PC. Resolves { servers: LocalMcpView[] }; never a variable's value. */
  'localMcp.list': Record<string, never>;
  /** Checks the details and answers LocalMcpPreview (the exact command line); saves nothing. */
  'localMcp.preview': { name: string; command: string; args: string[]; envNames: string[]; cwd: string | null };
  /** Saves the preview the person confirmed, by its id only. Resolves LocalMcpView. */
  'localMcp.add': { confirmId: string };
  'localMcp.setEnabled': { id: string; enabled: boolean };
  /** Stops it and deletes it with its values. Resolves { removed }. */
  'localMcp.remove': { id: string };
  /** Main reads the clipboard once and keeps it as this variable's value. Resolves LocalMcpView. */
  'localMcp.pasteEnv': { id: string; name: string };
  /** Starts it now and lists its tools. Resolves LocalMcpView. */
  'localMcp.check': { id: string };
  /** Model APIs (P3-F1). Resolves ApiProvidersView; no answer ever carries a key. */
  'apiProviders.get': Record<string, never>;
  /** Main reads the clipboard once and keeps the key if it has that provider's shape. */
  'apiProviders.pasteKey': { id: ApiEngineId };
  /** Delete the provider's key. Resolves ApiProvidersView. */
  'apiProviders.forget': { id: ApiEngineId };
  /** The model a bot on this engine runs when it names none; empty clears it. */
  'apiProviders.setModel': { id: ApiEngineId; model: string };
  /** List the provider's models with the saved key, sending no prompt. Resolves { id, health }. */
  'apiProviders.check': { id: ApiEngineId };
  /** Devin (owner, 2026-12-17). Resolves DevinView; no answer ever carries the token. */
  'devin.get': Record<string, never>;
  /** Main reads the clipboard once and keeps it if it is a Devin token (cog_…). */
  'devin.pasteKey': Record<string, never>;
  /** Delete the Devin token. Resolves DevinView. */
  'devin.forget': Record<string, never>;
  /** Ask Devin who the token is, starting no session. Resolves { health }. */
  'devin.check': Record<string, never>;
  /** Accounts and handover (owner, 2026-12-17). Resolves { accounts, ownOrder, settings }; no botId: the global order. */
  'accounts.list': { botId?: string };
  /** Resolves { account }. ownProfile: a second plan of the same CLI with its own config folder. */
  'accounts.add': { kind: AccountKind; engine: string; label: string; planName?: string; ownProfile?: boolean };
  /** At least one field. Resolves { account }; NOT_FOUND. */
  'accounts.update': {
    accountId: string;
    label?: string;
    planName?: string | null;
    limitPercent?: number;
    capUsd?: number | null;
    capTokens?: number | null;
  };
  'accounts.remove': { accountId: string };
  /** Every account once; with botId that bot's own order ([] puts it back on the global one). */
  'accounts.reorder': { accountIds: string[]; botId?: string };
  'accounts.setSettings': { askBeforeSwitch?: boolean; sameCompany?: boolean };
  /** Opens a terminal running the CLI's own login. Resolves { opened, problem }. */
  'accounts.signIn': { accountId: string };
  /** Asks each subscription account's CLI whether it is signed in (all without an id). Resolves { results }. */
  'accounts.checkSignIn': { accountId?: string };
  /** Resolves { account, switches, ask } for the chat. */
  'accounts.chat': { threadId: string };
  'accounts.answerSwitch': { threadId: string; switchNow: boolean };
  'accounts.openHandover': { threadId: string };
  /** Meeting series the bots recorded (P12-J3/J4). Resolves { series: MeetingSeriesView[] }. */
  'meetings.series': Record<string, never>;
  /** One series: decisions in force, open actions and its meetings. Resolves MeetingsView. */
  'meetings.get': { series: string };
  /** One meeting's summary. Resolves MeetingSummaryView; NOT_FOUND once forgotten. */
  'meetings.summary': { id: string };
  /** Forget one meeting with its decisions and actions. Resolves { forgotten: true }; NOT_FOUND. */
  'meetings.forget': { id: string };
  /** Forget a whole series. Resolves { forgotten: number }. */
  'meetings.forgetSeries': { series: string };
  /** A bot's own browser (P11-B9); botId null or absent is the shared one. Resolves BrowserView. */
  'browser.get': BrowserRef;
  /** The person takes control; that bot waits. Resolves BrowserView. */
  'browser.takeControl': BrowserRef;
  /** The person hands back; the bot resumes on the same page. Resolves BrowserView. */
  'browser.handBack': BrowserRef;
  /** Close that bot's pages; its sign-ins stay. Resolves BrowserView. */
  'browser.close': BrowserRef;
  /** Where that bot's view sits in the window, in CSS pixels, or hidden. Resolves { placed }. */
  'browser.place': BrowserRef & { visible: boolean; x: number; y: number; width: number; height: number };
  /** The person, holding control: back, forward, reload, paste, an address or a tab. Resolves BrowserActView. */
  'browser.act': BrowserRef & { action: BrowserAction; url?: string; tabId?: number };
  /** Close that bot's pages and forget its cookies and sign-ins. Resolves BrowserView. */
  'browser.clear': BrowserRef;
  /** The composer: the connected apps and whether this chat (null: a new one) may use each. Resolves { tools }. */
  'chatTools.get': { threadId: string | null };
  /** The ids this chat turns off. Resolves { tools }. */
  'chatTools.set': { threadId: string; off: string[] };
  /** The file viewer: an attachment, a path a reply named (main judges it), or main's own dialog. */
  'fileView.open': { attachmentId: string } | { threadId: string; path: string } | { pick: true } | { libraryId: string } | { root: string; path: string };
  /** Write the edited text back; main checks the file again. Resolves { ok, bytes } or { ok: false, problem }. */
  'fileView.save': { token: string; text: string };
  /** A bot's HTML visual: main serves it in a sandboxed frame. Resolves { url }. */
  'viz.frame': { html: string };
  /** Control of the PC (P11-B10). Resolves PcView. */
  'pc.get': Record<string, never>;
  /** The apps one bot may use. Resolves BotPcApps. */
  'pc.apps': { botId: string };
  /** Replace that list with program files. Resolves BotPcApps; NOT_FOUND for an unknown bot. */
  'pc.setApps': { botId: string; apps: string[] };
  /** Start control for a bot with apps allowed. Resolves PcView. */
  'pc.start': { botId: string };
  /** Stop one bot, or all when none is named. Resolves PcView. */
  'pc.stop': { botId?: string };
  /** God mode (2026-12-17): what is on now. Resolves GodModeView. */
  'godMode.get': Record<string, never>;
  /** Turn it on for a chat or a bot, after the warning, with the typed phrase. Resolves GodModeView. */
  'godMode.enable': {
    scope: GodModeScope;
    /** Left out: this PC. */
    target?: GodModeTarget;
    minutes: GodModeWindow;
    untilJobEnd: boolean;
    cap: number;
    currency: GodModeCurrency;
    phrase: string;
  };
  /** Turn one session off, or all when none is named. Resolves GodModeView. */
  'godMode.stop': { id?: string };
  /** The ask bar (P12-B1). Resolves AskBarView. */
  'askBar.get': Record<string, never>;
  /** Turn the hotkey on or off and choose its chord. Resolves AskBarView. */
  'askBar.set': { enabled: boolean; accelerator: string; point?: boolean; pointApps?: string[] };
  /** From the bar: what it read as it opened. Resolves { item: AskBarItem | null }. */
  'askBar.item': Record<string, never>;
  /** From the bar: hide it. Resolves { closed: true }. */
  'askBar.close': Record<string, never>;
  /** From the bar: hand the text to Majarra's window as a new chat's draft. Resolves { sent: true }. */
  'askBar.submit': { text: string; withItem?: boolean };
  /** P12-B4, from the bar: start a chat with the text and answer it in the bar. Resolves { threadId, runId }. */
  'askBar.ask': { text: string; withItem?: boolean; botId?: string; job?: boolean; factCheck?: boolean; attachments?: string[]; secretOk?: true };
  /** P12-O3b, from the bar: main's own dialog for files to send with the question. Resolves { files, refused }. */
  'askBar.attach': Record<string, never>;
  /** P12-B4, from the bar: show that chat in Majarra's window. Resolves { opened: true }. */
  'askBar.open': { threadId: string };
  /** P12-I5: a `majarra://` link that arrived before the window could listen. Resolves { link | null }. */
  'deepLink.take': Record<string, never>;
  /** Trophies and the season pass (2026-12-17): lights what was newly earned. Resolves TrophyStateView. */
  'trophies.get': Record<string, never>;
  /** The star-burst was shown for these trophies. Resolves { seen }. */
  'trophies.seen': { ids: TrophyId[] };
  /** Wear an owned reward, or take it off with null. Resolves { equipped }; NOT_FOUND if not owned. */
  'trophies.equip': { kind: 'theme'; item: SeasonRewardId | null } | { kind: 'skin' | 'badge'; botId: string; item: SeasonRewardId | null };
}

/** Mirrors packages/shared/src/trophies.ts (2026-12-17). Earned by results kept on this PC. */
export const TROPHY_SETS = ['caravan', 'pleiades', 'loom', 'well'] as const;
export type TrophySet = (typeof TROPHY_SETS)[number];
export type TrophyTier = 'bronze' | 'silver' | 'gold' | 'platinum';
export const TROPHY_IDS = [
  'caravan_first_job',
  'caravan_under_budget_10',
  'caravan_model_team',
  'caravan_two_accounts',
  'caravan_platinum',
  'pleiades_first_on_time',
  'pleiades_on_time_25',
  'pleiades_clean_month',
  'pleiades_platinum',
  'loom_first_skill',
  'loom_record_replay',
  'loom_skills_used_50',
  'loom_platinum',
  'well_cache_100k',
  'well_cache_1m',
  'well_cache_10m',
  'well_platinum',
] as const;
export type TrophyId = (typeof TROPHY_IDS)[number];
export const SEASON_CHALLENGE_IDS = [
  'job_done',
  'jobs_done_5',
  'job_under_budget',
  'job_steps_20',
  'skill_record_replay',
  'skill_kept',
  'skills_used_10',
  'memory_kept',
  'routine_made',
  'routines_on_time_5',
  'routine_event',
  'routine_skill',
  'room_two_models',
  'handoff',
  'delegate_done',
  'cache_100k',
  'two_engines',
  'three_bots',
  'meeting_notes',
  'approvals_10',
  'app_connected',
] as const;
export type SeasonChallengeId = (typeof SEASON_CHALLENGE_IDS)[number];
export const SEASON_REWARD_IDS = [
  'badge_comet',
  'skin_dunes',
  'theme_dawn',
  'badge_palm',
  'skin_sadu',
  'theme_oasis',
  'badge_lantern',
  'skin_moons',
  'theme_rose',
  'badge_falcon',
] as const;
export type SeasonRewardId = (typeof SEASON_REWARD_IDS)[number];
export type RewardKind = 'badge' | 'skin' | 'theme';
export const rewardKind = (id: SeasonRewardId): RewardKind =>
  id.startsWith('badge_') ? 'badge' : id.startsWith('skin_') ? 'skin' : 'theme';

export interface TrophyProgressView {
  done: number;
  goal: number;
}
export interface TrophyView {
  id: TrophyId;
  set: TrophySet;
  tier: TrophyTier;
  earnedAt: string | null;
  seen: boolean;
  progress?: TrophyProgressView;
}
export interface SeasonChallengeView {
  id: SeasonChallengeId;
  points: number;
  doneAt: string | null;
  progress: TrophyProgressView;
}
export interface SeasonView {
  number: number;
  startsOn: string;
  endsOn: string;
  points: number;
  challenges: SeasonChallengeView[];
  track: { points: number; reward: SeasonRewardId }[];
}
export interface EquippedView {
  theme: SeasonRewardId | null;
  skins: Record<string, SeasonRewardId>;
  badges: Record<string, SeasonRewardId>;
}
export interface TrophyStateView {
  trophies: TrophyView[];
  season: SeasonView;
  owned: SeasonRewardId[];
  equipped: EquippedView;
}

/** Mirrors packages/shared/src/ask-bar.ts (P12-B1). */
export const ASK_BAR_TEXT_MAX = 4000;

export interface AskBarView {
  enabled: boolean;
  accelerator: string;
  /** False while the bar is on but another app holds the chord. */
  registered: boolean;
  /** Why the last change was not made: "taken" when the new chord is held elsewhere. */
  problem: 'taken' | null;
  /** When the chord is held elsewhere: a free one main found, to offer instead. */
  offer: string | null;
  /** P12-F1: read what the person points at when the bar opens. Off until they turn it on. */
  point: boolean;
  /** The program files the bar may read from. */
  pointApps: string[];
}

/** P12-F1: what the bar read as it opened, for its chip. Main has gated and capped it. */
export interface AskBarItem {
  exe: string;
  title: string;
  kind: string;
  name: string;
  text: string;
}

/** Mirrors ASK_BAR_DRAFT_MAX in packages/shared/src/ask-bar.ts: the text and the quoted item. */
export const ASK_BAR_DRAFT_MAX = 8000;

/** Mirrors ASK_BAR_ACCELERATOR_MAX in packages/shared/src/ask-bar.ts. */
export const ASK_BAR_ACCELERATOR_MAX = 60;

/** Mirrors packages/shared/src/pc.ts (P11-B10). */
export const PC_APPS_MAX = 32;
export const PC_APP_INPUT_MAX = 260;

/** God mode (2026-12-17); mirrors packages/shared/src/god-mode.ts. */
export const GOD_MODE_WINDOWS = [15, 60, 240, 720, 4320] as const;
/** Past this only engines whose terms allow work with nobody there go on. */
export const GOD_MODE_ATTENDED_MINUTES = 240;
export type GodModeWindow = (typeof GOD_MODE_WINDOWS)[number];
export const GOD_MODE_CURRENCIES = ['SAR', 'USD', 'EUR', 'GBP', 'AED'] as const;
export type GodModeCurrency = (typeof GOD_MODE_CURRENCIES)[number];
export const GOD_MODE_CAP_MAX = 10_000;
export type GodModeScope = { kind: 'chat'; threadId: string } | { kind: 'bot'; botId: string };
export interface GodModeSession {
  /** Where it works; paused after a restart until the person presses Carry on; parked steps that wait. */
  target?: GodModeTarget;
  status?: 'on' | 'paused';
  waiting?: number;
  id: string;
  scope: GodModeScope;
  startedAt: string;
  /** When it turns itself off. */
  endsAt: string;
  untilJobEnd: boolean;
  cap: number;
  currency: GodModeCurrency;
  spent: number;
}
export interface GodModeView {
  sessions: GodModeSession[];
  /** A connected app that can pay is there. */
  paymentReady: boolean;
}

export interface PcView {
  /** False while the PC cannot be controlled on this computer yet. */
  ready: boolean;
  /** Bots that hold control now. */
  active: string[];
}

export interface BotPcApps {
  botId: string;
  apps: string[];
}

/** Mirrors packages/shared/src/browser.ts (P11-B9). */
export const BROWSER_CONTROLS = Object.freeze(['bot', 'person', 'stopped'] as const);
export type BrowserControl = (typeof BROWSER_CONTROLS)[number];
export const BROWSER_URL_MAX = 2048;
export const BROWSER_STEP_MAX = 200;
export const BROWSER_PLACE_MAX = 10_000;
export const BROWSER_TITLE_MAX = 300;
export const BROWSER_TABS_MAX = 8;
export const BROWSER_TAB_ID_MAX = 1_000_000;
export const BROWSER_ACTIONS = Object.freeze(['back', 'forward', 'reload', 'paste', 'go', 'newTab', 'switchTab', 'closeTab'] as const);
export type BrowserAction = (typeof BROWSER_ACTIONS)[number];
export const BROWSER_ACT_PROBLEMS = Object.freeze(['not-in-control', 'address', 'tab-limit', 'unknown-tab', 'closed'] as const);
export type BrowserActProblem = (typeof BROWSER_ACT_PROBLEMS)[number];

/** Whose browser: a bot's id, or null (or absent) for the shared one. */
export interface BrowserRef {
  botId?: string | null;
}

export interface BrowserTabView {
  id: number;
  url: string;
  title: string;
  active: boolean;
}

export interface BrowserView {
  open: boolean;
  url: string;
  control: BrowserControl;
  step: string | null;
  botId: string | null;
  title: string;
  tabs: BrowserTabView[];
  canGoBack: boolean;
  canGoForward: boolean;
}

export interface BrowserActView {
  done: boolean;
  problem: BrowserActProblem | null;
  view: BrowserView;
}

/** Mirrors packages/shared/src/phone.ts (P11-B2). */
export const PHONE_SERVER_DEFAULT = 'https://ntfy.sh';
export const PHONE_SERVER_MAX = 200;
export const PHONE_TOPIC_PATTERN = /^majarra-[A-Za-z0-9_-]{24}$/;

export interface PhoneSettingsView {
  enabled: boolean;
  server: string;
  /** The ntfy topic the phone subscribes to. Anyone who has it can read the pushes. */
  topic: string;
  showGoal: boolean;
}

/** Mirrors packages/shared/src/slack.ts (P12-I1). */
export const SLACK_OWNER_PATTERN = /^([UW][A-Z0-9]{2,20})?$/;
export const SLACK_STATES = Object.freeze(['off', 'connecting', 'on', 'failed'] as const);
export const SLACK_FAILURES = Object.freeze(['SLACK_AUTH', 'SLACK_NO_TOKENS', 'SLACK_NOT_SOCKET_MODE'] as const);

/** Mirrors packages/shared/src/gmail-client.ts (P6-B5). */
export const GOOGLE_CLIENT_ID_PATTERN = /^[0-9]{6,30}-[a-z0-9]{8,64}\.apps\.googleusercontent\.com$/;
export const GOOGLE_CLIENT_ID_MAX = 140;
export const GMAIL_CLIENT_STATUSES = Object.freeze(['none', 'connected', 'needs_sign_in'] as const);
/** The Google apps that sign in with the same client (P6-B5 Gmail, P6-B3 Calendar and Drive). */
export const GOOGLE_APPS = Object.freeze(['gmail', 'calendar', 'drive'] as const);
export type GoogleApp = (typeof GOOGLE_APPS)[number];
export interface GmailClientView {
  /** Empty when not set yet. */
  clientId: string;
  /** Whether the client secret is in the vault. Never the secret. */
  secretSaved: boolean;
  /** Gmail's sign-in. */
  status: (typeof GMAIL_CLIENT_STATUSES)[number];
  /** Google Calendar's sign-in (P6-B3). */
  calendar: (typeof GMAIL_CLIENT_STATUSES)[number];
  /** Google Drive's sign-in (P6-B3). */
  drive: (typeof GMAIL_CLIENT_STATUSES)[number];
}

/** Mirrors packages/shared/src/github-client.ts (P6-B3). */
export const GITHUB_MCP_URL = 'https://api.githubcopilot.com/mcp/';
/** Mirrors packages/core/src/mcp/google/gmail-own-client.ts: each Google app's fixed address (P6-B5, P6-B3). */
export const GOOGLE_MCP_URLS: Readonly<Record<'gmail' | 'calendar' | 'drive', string>> = Object.freeze({
  gmail: 'https://gmailmcp.googleapis.com/mcp/v1self',
  calendar: 'https://calendarmcp.googleapis.com/mcp/v1self',
  drive: 'https://drivemcp.googleapis.com/mcp/v1self',
});
export const GITHUB_DEVICE_PAGE = 'https://github.com/login/device';
export const GITHUB_CLIENT_ID_PATTERN = /^(?:(?:Ov|Iv)23[A-Za-z0-9]{16}|Iv1\.[a-f0-9]{16}|[a-f0-9]{20})$/;
export const GITHUB_CLIENT_ID_MAX = 40;
export const GITHUB_USER_CODE_PATTERN = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
export const GITHUB_CLIENT_STATUSES = Object.freeze(['none', 'waiting', 'connected', 'needs_sign_in'] as const);
export const GITHUB_PROBLEMS = Object.freeze([
  'CONNECT_DENIED',
  'CONNECT_TIMEOUT',
  'CONNECT_BUSY',
  'CONNECT_UNSUPPORTED',
  'CONNECT_FAILED',
  'GITHUB_DEVICE_FLOW_OFF',
  'GITHUB_BAD_CLIENT',
  'SECRET_STORE_UNAVAILABLE',
] as const);
export interface GithubClientView {
  /** Empty when not set yet. */
  clientId: string;
  status: (typeof GITHUB_CLIENT_STATUSES)[number];
  /** Only while waiting: the code to type on GitHub's page and when it stops working. */
  code: { userCode: string; expiresAt: number } | null;
  /** Why the last sign-in did not finish. */
  problem: (typeof GITHUB_PROBLEMS)[number] | null;
}

/** Mirrors packages/shared/src/slack-client.ts (P6-B3). */
export const SLACK_MCP_URL = 'https://mcp.slack.com/mcp';
/** Apps signed in and revoked from their own section, so the general list leaves them out. */
export const OWN_SECTION_URLS: ReadonlySet<string> = new Set([...Object.values(GOOGLE_MCP_URLS), GITHUB_MCP_URL, SLACK_MCP_URL]);
export const SLACK_REDIRECT_URI = 'http://localhost:47719/callback';
export const SLACK_CLIENT_ID_PATTERN = /^[0-9]{4,20}\.[0-9]{4,20}$/;
export const SLACK_CLIENT_ID_MAX = 41;
export const SLACK_CLIENT_STATUSES = Object.freeze(['none', 'connected', 'needs_sign_in'] as const);
export interface SlackClientView {
  /** Empty when not set yet. */
  clientId: string;
  status: (typeof SLACK_CLIENT_STATUSES)[number];
}

/** Mirrors API_ENGINES and packages/shared/src/api-providers.ts (P3-F1). */
export const API_ENGINE_IDS = Object.freeze(['anthropic', 'openai', 'gemini', 'deepseek', 'xai', 'mistral', 'groq', 'openrouter', 'ollama', 'lmstudio'] as const);
export type ApiEngineId = (typeof API_ENGINE_IDS)[number];
export const API_PROVIDER_HEALTH = Object.freeze(['ready', 'no_key', 'key_refused', 'not_running', 'unreachable'] as const);
export type ApiProviderHealth = (typeof API_PROVIDER_HEALTH)[number];

/** Mirrors packages/shared/src/accounts.ts (owner, 2026-12-17). */
export const ACCOUNT_KINDS = Object.freeze([
  'claude_plan',
  'codex_plan',
  'copilot',
  'devin',
  'api_key',
  'local',
  'google_plan',
  'grok_plan',
  'cursor_plan',
] as const);
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
export const ACCOUNT_LOCAL_ENGINES = Object.freeze(['ollama', 'lmstudio'] as const);
export const ACCOUNT_KEY_ENGINES = Object.freeze(['anthropic', 'openai', 'gemini', 'deepseek', 'xai', 'mistral', 'groq', 'openrouter'] as const);
export const ACCOUNT_PROFILE_KINDS: readonly AccountKind[] = Object.freeze(['claude_plan', 'codex_plan']);
export const ACCOUNTS_MAX = 20;
export const ACCOUNT_LIMIT_MIN = 50;
export const ACCOUNT_LIMIT_MAX = 100;
export const ACCOUNT_LIMIT_DEFAULT = 90;
export const ACCOUNT_LABEL_MAX = 40;
export const ACCOUNT_USAGE_SOURCES = Object.freeze(['reported', 'spend', 'tokens', 'none'] as const);
export const ACCOUNT_SIGN_IN_PROBLEMS = Object.freeze(['not_a_profile', 'no_terminal', 'failed'] as const);
/** Subscriptions signed in with the vendor's own CLI (SIGN_IN_KINDS in shared, owner 2026-12-19). */
export const ACCOUNT_SIGN_IN_KINDS: readonly AccountKind[] = Object.freeze(['claude_plan', 'codex_plan', 'copilot', 'google_plan', 'grok_plan', 'cursor_plan']);
export const ACCOUNT_SIGN_IN_STATES = Object.freeze(['signed_in', 'signed_out', 'not_installed', 'unknown'] as const);
export type AccountSignInState = (typeof ACCOUNT_SIGN_IN_STATES)[number];
export interface AccountView {
  accountId: string;
  kind: AccountKind;
  engine: string;
  company: string;
  label: string;
  planName: string | null;
  limitPercent: number;
  capUsd: number | null;
  capTokens: number | null;
  ownProfile: boolean;
  needsSignIn: boolean;
  usage: {
    percent: number | null;
    source: (typeof ACCOUNT_USAGE_SOURCES)[number];
    resetsAt: number | null;
    monthUsd: number;
    monthTokens: number;
  };
}
export interface AccountSettingsView {
  askBeforeSwitch: boolean;
  sameCompany: boolean;
}
export interface AccountSwitchView {
  switchId: string;
  fromLabel: string;
  toLabel: string;
  percent: number;
  handover: boolean;
  at: string;
}
export interface AccountChatView {
  account: { label: string; kind: AccountKind } | null;
  switches: AccountSwitchView[];
  ask: { fromLabel: string; toLabel: string; percent: number } | null;
}

/** Mirrors packages/shared/src/devin.ts (owner, 2026-12-17). */
export const DEVIN_HEALTH = Object.freeze(['ready', 'no_key', 'key_refused', 'no_org', 'unreachable'] as const);
export type DevinHealth = (typeof DEVIN_HEALTH)[number];
export interface DevinView {
  /** Whether a Devin token is in the vault. Never the token. */
  hasKey: boolean;
}

export interface ApiProviderView {
  id: ApiEngineId;
  /** A cloud API, or a model server on this PC (no key). */
  place: 'cloud' | 'local';
  /** Whether a key is in the vault. Never the key. */
  hasKey: boolean;
  /** The model a bot on this engine runs when it names none; empty until picked. */
  model: string;
}

export interface SlackView {
  enabled: boolean;
  /** The Slack member ID whose direct messages count as asks; empty when not set. */
  ownerId: string;
  botId: string | null;
  /** Whether each token is in the vault. Never the token. */
  appToken: boolean;
  botToken: boolean;
  state: (typeof SLACK_STATES)[number];
  failure: (typeof SLACK_FAILURES)[number] | null;
}

/** Mirrors packages/shared/src/local-mcp.ts: local (stdio) MCP servers. No field carries a value. */
export const LOCAL_MCP_NAME_MAX = 100;
export const LOCAL_MCP_COMMAND_MAX = 1000;
export const LOCAL_MCP_ARG_MAX = 2000;
export const LOCAL_MCP_ARGS_MAX = 64;
export const LOCAL_MCP_ENV_NAMES_MAX = 20;
export const LOCAL_MCP_CWD_MAX = 1000;
export const LOCAL_ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
export const LOCAL_MCP_ID_PATTERN = /^local-[0-9a-f]{12}$/;
export const LOCAL_MCP_STATUSES = Object.freeze(['off', 'needs_keys', 'not_started', 'ready', 'failed'] as const);
export const LOCAL_MCP_PROBLEMS = Object.freeze(['start_failed', 'stopped', 'timeout', 'not_mcp'] as const);

export interface LocalMcpView {
  id: string;
  name: string;
  command: string;
  args: string[];
  /** Null: the home folder. */
  cwd: string | null;
  /** Each variable and whether its value is in the vault. Never the value. */
  envNames: { name: string; saved: boolean }[];
  commandLine: string;
  enabled: boolean;
  status: (typeof LOCAL_MCP_STATUSES)[number];
  problem: (typeof LOCAL_MCP_PROBLEMS)[number] | null;
  toolCount: number | null;
  addedAt: string;
}

export interface LocalMcpPreview {
  confirmId: string;
  name: string;
  commandLine: string;
  folder: string;
  envNames: string[];
}

/** Mirrors packages/shared/src/meetings.ts (P12-J3/J4). Words came from meeting notes: shown as text only. */
export const MEETING_SERIES_MAX = 120;
export const MEETING_TITLE_MAX = 200;
export const MEETING_SUMMARY_MAX = 4000;
export const MEETING_ITEM_TEXT_MAX = 500;
export const MEETING_OWNER_MAX = 120;

export interface MeetingSeriesView {
  series: string;
  meetings: number;
  lastHeld: string;
}

export interface MeetingDecisionView {
  id: string;
  text: string;
  decidedOn: string;
  replaced?: string;
}

export interface MeetingActionView {
  id: string;
  text: string;
  owner?: string;
  due?: string;
  setOn: string;
}

export interface MeetingListedView {
  id: string;
  title: string;
  heldOn: string;
  decisions: number;
  actions: number;
}

export interface MeetingsView {
  series: string;
  decisions: MeetingDecisionView[];
  openActions: MeetingActionView[];
  meetings: MeetingListedView[];
}

export interface MeetingSummaryView {
  id: string;
  series: string;
  title: string;
  heldOn: string;
  summary: string;
}

/** Mirrors packages/shared/src/telegram.ts (P8-B6). */
export const TELEGRAM_STATES = Object.freeze(['off', 'connecting', 'on', 'failed'] as const);
export const TELEGRAM_FAILURES = Object.freeze(['TELEGRAM_NO_TOKEN', 'TELEGRAM_AUTH', 'TELEGRAM_CONFLICT'] as const);
export const TELEGRAM_PAIRED_MAX = 5;
export const TELEGRAM_PAIR_CODE_PATTERN = /^[A-HJ-NP-Z2-9]{8}$/;

export type TelegramRoute = { kind: 'chat' } | { kind: 'bot'; botId: string } | { kind: 'room'; roomId: string };

export interface TelegramView {
  enabled: boolean;
  /** Where Telegram messages go: a plain chat, one bot or a room. */
  route: TelegramRoute;
  /** Whether the bot token is in the vault. Never the token. */
  token: boolean;
  /** How many Telegram chats are paired. Never their ids. */
  paired: number;
  /** The one-time code to send to the bot, while one waits. */
  pairing: { code: string; expiresAt: string } | null;
  state: (typeof TELEGRAM_STATES)[number];
  failure: (typeof TELEGRAM_FAILURES)[number] | null;
}

/** Mirrors packages/shared/src/own-server.ts (P10-B5). */
export const OWN_SERVER_ENGINES = Object.freeze(['anthropic', 'openai', 'gemini', 'deepseek', 'xai', 'mistral', 'groq', 'openrouter', 'ollama', 'lmstudio'] as const);
export type OwnServerEngine = (typeof OWN_SERVER_ENGINES)[number];
export const OWN_SERVER_RUN_STATUSES = Object.freeze(['queued', 'running', 'done', 'error', 'cancelled'] as const);
export const OWN_SERVER_ROUTINES_MAX = 200;

export interface OwnServerRoutineView {
  id: string;
  name: string;
  engine: string;
  enabled: boolean;
  nextRunAt: string | null;
  lastStatus: (typeof OWN_SERVER_RUN_STATUSES)[number] | null;
  lastAt: string | null;
}

export interface OwnServerView {
  /** The paired server, or null. Never its device key. */
  server: { host: string; port: number; version: string; pairedAt: string } | null;
  /** Whether the server answered just now. */
  reachable: boolean;
  /** Providers with a key on this PC, which can be sent. Never the keys. */
  keysHere: OwnServerEngine[];
  /** Providers with a key on the server. */
  keysThere: OwnServerEngine[];
  routines: OwnServerRoutineView[];
}

/** Mirrors packages/shared/src/catalogue.ts (P11-B3). */
export const CATALOGUE_QUERY_MAX = 100;
export const CATALOGUE_PAGE_MAX = 100;
export const CATALOGUE_TIERS = Object.freeze(['vetted', 'community'] as const);
export const CATALOGUE_CATEGORY_NAMES = Object.freeze(['docs', 'projects', 'code', 'design', 'sites', 'data', 'payments', 'email', 'automation', 'other'] as const);
export type CatalogueTier = (typeof CATALOGUE_TIERS)[number];
export type CatalogueCategoryName = (typeof CATALOGUE_CATEGORY_NAMES)[number];

/** One connector the person can add. Community text is the publisher's: shown as text only. */
export interface CatalogueEntryView {
  id: string;
  title: string;
  description: string;
  /** The server's https address; Connect signs in there, in the person's browser. */
  url: string;
  tier: CatalogueTier;
  category: CatalogueCategoryName;
  websiteUrl: string | null;
  /** The address is on the publisher's own domain. */
  ownDomain: boolean;
}

export interface CatalogueStatusView {
  /** Community entries kept on the device. */
  count: number;
  syncedAt: string | null;
  fullAt: string | null;
}

/** Mirrors packages/shared/src/connection.ts (P6-B2). */
export const CONNECTION_NAME_MAX = 100;
export const CONNECTION_STATUSES = Object.freeze(['connected', 'needs_sign_in'] as const);
export const CONNECTION_ERROR_CODES = Object.freeze(['CONNECT_DENIED', 'CONNECT_TIMEOUT', 'CONNECT_BUSY', 'CONNECT_UNSUPPORTED', 'CONNECT_FAILED'] as const);
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number];

/** Same shape as ConnectionView in @majarra/shared: no token, no secret. */
export interface ConnectionView {
  id: string;
  name: string;
  serverUrl: string;
  status: ConnectionStatus;
  scope: string | null;
  /** When the access token ends (ms since the epoch); null when the server gave no end. */
  expiresAt: number | null;
  connectedAt: string;
}

/** Mirrors packages/shared/src/job.ts (P11-B1, P11-B2, P11-F1). */
export const JOB_GOAL_MAX = 4000;
export const JOB_ITEMS_MAX = 60;
export const JOB_ITEM_TITLE_MAX = 300;
export const BLOCK_QUESTION_MAX = 500;
export const BLOCK_PREPARED_MAX = 2000;
export const JOB_ANSWER_MAX = 2000;
export const JOB_BUDGET_MAX_USD = 1000;
export const JOB_DETAIL_MAX = 500;
/** Names of checks the app registers (`tests`, `build`…), never a command line. */
export const JOB_CHECK_NAME = /^[a-z][a-z0-9-]{0,39}$/;
/** Same as WAIT_HOURS_MAX in @majarra/shared (P12-D1). */
export const JOB_WAIT_HOURS_MAX = 168;
/** Same as MAIL_MATCH_MAX in @majarra/shared (P12-D1). */
export const JOB_MAIL_MATCH_MAX = 200;
export const JOB_STATUSES = Object.freeze(['planning', 'running', 'blocked', 'done', 'failed', 'cancelled'] as const);
export const JOB_ITEM_STATUSES = Object.freeze(['open', 'done', 'failed'] as const);
/** Mirrors JOB_HELPERS_MAX, JOB_HELPER_TITLE_MAX and JOB_HELPER_STATUSES in shared (P11-B11). */
export const JOB_HELPERS_MAX = 200;
export const JOB_HELPER_TITLE_MAX = 80;
export const JOB_HELPER_STATUSES = Object.freeze(['running', 'done', 'error', 'cancelled', 'budget'] as const);
export type JobHelperStatus = (typeof JOB_HELPER_STATUSES)[number];
/** Why a job waits on the person. All but the first four are the runner's own. */
export const JOB_BLOCK_KINDS = Object.freeze(['login', 'payment', 'captcha', 'decision', 'cap', 'stuck', 'run_check', 'connect', 'purchase', 'clarify', 'secret', 'parked', 'god_over'] as const);
/** An app a step needs, as steps name it (APP_KEY in shared, P11-B8). */
export const JOB_APP_KEY = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const JOB_STEP_APPS_MAX = 8;
export const JOB_CONNECT_APPS_MAX = 20;
/** Mirrors CLARIFY_QUESTIONS_MAX and CLARIFY_QUESTION_MAX in shared (P12-B11). */
export const JOB_CLARIFY_QUESTIONS_MAX = 3;
export const JOB_CLARIFY_QUESTION_MAX = 200;
/** Why job.start was refused (JOB_ERROR_CODES in shared). */
export const JOB_ERROR_CODES = Object.freeze(['JOB_OPEN'] as const);
/** How often one step is tried before the goal asks for help. */
export type JobTries = number | 'no_limit';
export type JobStatus = (typeof JOB_STATUSES)[number];
export type JobItemStatus = (typeof JOB_ITEM_STATUSES)[number];
export type JobBlockKind = (typeof JOB_BLOCK_KINDS)[number];

/** What proves an item done: a file in the workspace, a page that loads, or a registered check. */
export type JobEvidence =
  | { kind: 'file'; path: string }
  | { kind: 'url'; url: string }
  | { kind: 'check'; name: string }
  | { kind: 'site'; url: string; contains?: string }
  /** P12-D1: a mail from a sender and/or with text in its subject arrives. */
  | { kind: 'mail'; from?: string; subject?: string; hours?: number }
  /** P12-D1: an item arrives on a named queue. */
  | { kind: 'queue'; queue: string; hours?: number }
  /** P12-O1: a Word, PowerPoint or PDF file that opens, holding `contains` when given. */
  | { kind: 'document'; path: string; contains?: string };

/** Same shape as JobBlock in @majarra/shared: the one question a job waits on. */
export interface JobBlock {
  kind: JobBlockKind;
  question: string;
  /** The work the bot already did for the person: a draft, a filled form described, a chosen option. */
  prepared?: string;
  /** The item it stopped at, when there is one. */
  position?: number;
  /** A `connect` block's missing apps (P11-B8). */
  apps?: string[];
  /** A `clarify` block's questions, asked once before the plan (P12-B11). Bot text: shown as is. */
  questions?: string[];
}

/** Same shape as JobItemView in @majarra/shared. Titles, failures and proofs are bot text: shown as is. */
export interface JobItemView {
  position: number;
  title: string;
  /** Null for a task its subtasks prove (agents, 2026-12-19). */
  evidence: JobEvidence | null;
  status: JobItemStatus;
  attempts: number;
  lastFailure: string | null;
  proof: string | null;
  /** The apps the step needs (P11-B8). */
  needs: string[];
  /** The step books or buys something (P11-B8). */
  pays: boolean;
  /** P12-D1: the step's work is done and it is waiting for its mail or queue item. */
  waiting?: true;
  /** Agents (2026-12-19): the task this step is a subtask of, by position. */
  parent?: number;
  /** Agents (2026-12-19): planned for the bot itself or for helpers. */
  by?: JobItemBy;
  /** God mode: the steps this one waits for, by position. */
  after?: number[];
  /** God mode: parked until the person does their part. */
  parked?: { kind: ParkedKind; text: string };
}

/** What a parked step needs. 'step': a command or action the judge parked. */
export const PARKED_KINDS = Object.freeze(['login', 'captcha', 'payment', 'secret', 'connect', 'decision', 'stuck', 'step'] as const);
export type ParkedKind = (typeof PARKED_KINDS)[number];
/** Agents (2026-12-19): who a step is planned for. */
export const JOB_ITEM_BY = Object.freeze(['self', 'helpers'] as const);
export type JobItemBy = (typeof JOB_ITEM_BY)[number];

/** Agents (2026-12-19): mirrors shared HelperLimits: helpers one call may start, and at once. */
export interface HelperLimitsView {
  perTask: number;
  parallel: number;
}
export const HELPERS_PER_TASK_MAX = 50;
export const HELPERS_PARALLEL_MAX = 8;

/** Same shape as JobUsageView in @majarra/shared (P11-F4). */
export interface JobUsageView {
  inputTokens: number;
  outputTokens: number;
  /** Milliseconds the job's runs spent working. */
  workMs: number;
  runs: number;
}

/** P11-B11: one part a job's run handed to a helper. */
export interface JobHelperView {
  title: string;
  status: JobHelperStatus;
  /** The helper's own chat. */
  threadId: string;
  costUsd: number;
  /** Agents (2026-12-19): the step whose turn started it, by position. */
  step?: number;
  /** Agents (2026-12-19): 1 for the job's bot's helper, 2 for a helper's own helper. */
  depth?: number;
}

/** Same shape as JobView in @majarra/shared (job.start, job.get and the job.updated push). */
export interface JobView {
  id: string;
  threadId: string;
  goal: string;
  status: JobStatus;
  budgetUsd: number | null;
  block: JobBlock | null;
  items: JobItemView[];
  spentUsd: number;
  /** P11-F4: part of spentUsd is an estimate. */
  spentEstimated: boolean;
  /** P11-F4: tokens and working time across the job's runs. */
  usage: JobUsageView;
  /** P11-B11: the helpers the job's runs started, oldest first; their spend and usage are in the totals. */
  helpers: JobHelperView[];
  /** Agents (2026-12-19): started with Goal mode on. */
  persist?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Mirrors packages/shared/src/routine.ts (P5-B1, P12-S5): per bot or room, and in all. */
export const MAX_ROUTINES_PER_TARGET = 50;
export const MAX_ROUTINES = 400;
/** How many upcoming times parseSchedule and previewSchedule tell. */
export const SCHEDULE_PREVIEW_RUNS = 3;
export const ROUTINE_NAME_MAX = 60;
export const ROUTINE_PROMPT_MAX = 8000;
export const ROUTINE_CAP_MAX_USD = 1000;
export const ROUTINE_INTERVAL_MIN_MINUTES = 5;
export const ROUTINE_INTERVAL_MAX_MINUTES = 31 * 24 * 60;
export const SCHEDULE_TEXT_MAX = 200;
export const ROUTINE_CATCH_UP = Object.freeze(['skip', 'run_once'] as const);
export const ROUTINE_THREAD_MODES = Object.freeze(['same', 'new'] as const);
export const WORK_WEEKS = Object.freeze(['sun_thu', 'mon_fri'] as const);
export const ROUTINE_TRIGGERS = Object.freeze(['schedule', 'catch_up', 'manual', 'event'] as const);
/** P12-S6: where an event that starts a routine comes from (shared EVENT_SOURCES). */
export const EVENT_SOURCES = Object.freeze(['webhook', 'github', 'slack', 'teams', 'linear', 'sentry', 'pagerduty', 'gmail'] as const);
export type EventSource = (typeof EVENT_SOURCES)[number];
/** A plain event name: lower case letters, digits and dashes, starting with a letter. */
export const EVENT_NAME = /^[a-z][a-z0-9-]{0,39}$/;
export const ROUTINE_RUN_STATUSES = Object.freeze(['running', 'done', 'error', 'cancelled', 'refused', 'skipped', 'missed'] as const);
export type WorkWeek = (typeof WORK_WEEKS)[number];
export type RoutineRunStatus = (typeof ROUTINE_RUN_STATUSES)[number];
export type RoutineTrigger = (typeof ROUTINE_TRIGGERS)[number];

/** cron (5 fields, in the routine's zone), interval (real minutes), one instant (ISO), or an event (P12-S6). */
export type RoutineSchedule =
  | { kind: 'cron'; expr: string }
  | { kind: 'interval'; minutes: number }
  | { kind: 'once'; at: string }
  | { kind: 'event'; source: EventSource; name: string };

/** The optional fields of routine.create and routine.update. */
export interface RoutineOptions {
  timezone?: string;
  enabled?: boolean;
  capDaily?: number | null;
  catchUp?: (typeof ROUTINE_CATCH_UP)[number];
  threadMode?: (typeof ROUTINE_THREAD_MODES)[number];
  /** Default true. False: only a failed or refused run shows a notice. */
  notify?: boolean;
}

/** Same shape as Routine in @majarra/shared. Names and prompts are user data. */
export interface RoutineSummary {
  id: string;
  name: string;
  botId: string | null;
  roomId: string | null;
  prompt: string;
  schedule: RoutineSchedule;
  timezone: string;
  enabled: boolean;
  capDaily: number | null;
  catchUp: (typeof ROUTINE_CATCH_UP)[number];
  threadMode: (typeof ROUTINE_THREAD_MODES)[number];
  notify: boolean;
  threadId: string | null;
  lastRunAt: string | null;
  lastStatus: RoutineRunStatus | null;
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Same shape as RoutineFiredPayload in @majarra/shared: one routine.fired push (AC10). */
export interface RoutineFired {
  routineId: string;
  name: string;
  trigger: RoutineTrigger;
  status: RoutineRunStatus;
  threadId: string | null;
  runId: string | null;
  code?: string;
  at: string;
}

const isNullableId = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v !== '');

/** Check one routine.fired payload from main; anything off-shape is dropped (null). */
export function readRoutineFired(raw: unknown): RoutineFired | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { routineId, name, trigger, status, threadId, runId, code, at } = raw as Record<string, unknown>;
  if (typeof routineId !== 'string' || routineId === '' || typeof name !== 'string' || name === '' || typeof at !== 'string') return null;
  if (!ROUTINE_TRIGGERS.includes(trigger as RoutineTrigger) || !ROUTINE_RUN_STATUSES.includes(status as RoutineRunStatus)) return null;
  if (!isNullableId(threadId) || !isNullableId(runId)) return null;
  if (code !== undefined && (typeof code !== 'string' || !/^[A-Z_]{1,64}$/.test(code))) return null;
  return {
    routineId,
    name,
    trigger: trigger as RoutineTrigger,
    status: status as RoutineRunStatus,
    threadId,
    runId,
    ...(code !== undefined && { code: code as string }),
    at,
  };
}

/** Listen for checked routine.fired pushes (the in-app notification). A no-op on a preload without the channel. */
export function onRoutineFired(bridge: MajarraBridge, listener: (fired: RoutineFired) => void): () => void {
  if (!bridge.onRoutineFired) return () => undefined;
  return bridge.onRoutineFired((payload) => {
    const fired = readRoutineFired(payload);
    if (fired) listener(fired);
  });
}

/** Check one audit entry from main (audit.list, audit.appended). Off-shape: null. */
export function readAuditEntry(raw: unknown): AuditEntry | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { id, at, kind, threadId, runId, botId, roomId, summary } = raw as Record<string, unknown>;
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1) return null;
  if (typeof at !== 'string' || at.length > 64 || !AUDIT_KINDS.includes(kind as AuditKind)) return null;
  if (!isNullableId(threadId) || !isNullableId(runId) || !isNullableId(botId) || !isNullableId(roomId)) return null;
  if (typeof summary !== 'string' || summary.length > AUDIT_SUMMARY_MAX) return null;
  return { id, at, kind: kind as AuditKind, threadId, runId, botId, roomId, summary };
}

/** Listen for checked audit.appended pushes (P4-F1). A no-op on a preload without the channel. */
export function onAuditAppended(bridge: MajarraBridge, listener: (entry: AuditEntry) => void): () => void {
  if (!bridge.onAuditAppended) return () => undefined;
  return bridge.onAuditAppended((payload) => {
    const entry = readAuditEntry(payload);
    if (entry) listener(entry);
  });
}

/** Mirrors ONBOARDING_STEPS in packages/shared/src/settings.ts (P5-F2), in order. */
export const ONBOARDING_STEPS = Object.freeze(['meet', 'engine', 'team', 'message'] as const);
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];
/** Same shape as OnboardingState in @majarra/shared. */
export interface OnboardingState {
  done: boolean;
  step: OnboardingStep;
}

/** Mirrors packages/shared/src/audit.ts (P4-B3). */
export const AUDIT_LIST_MAX = 200;
export const AUDIT_SUMMARY_MAX = 500;
export const AUDIT_KINDS = Object.freeze([
  'tool_call',
  'approval_decision',
  'run_stop',
  'secret_put',
  'secret_delete',
  'bot_change',
  'room_change',
  'routine_change',
  'routine_run',
  'job_change',
  'god_mode',
] as const);
export type AuditKind = (typeof AUDIT_KINDS)[number];

/** Same shape as AuditEvent in @majarra/shared. The summary is redacted by main: never a secret. */
export interface AuditEntry {
  id: number;
  at: string;
  kind: AuditKind;
  threadId: string | null;
  runId: string | null;
  botId: string | null;
  roomId: string | null;
  summary: string;
}

/** Mirrors packages/shared/src/room.ts (P2-B2). */
export const ROOM_NAME_MAX = 60;
export const MAX_ROOM_MEMBERS = 8;
/** Mirrors ROOM_CAP_MAX_USD in packages/shared/src/budget.ts (P2-B7). */
export const ROOM_CAP_MAX_USD = 1000;

export const ROOM_PICKS = ['lead', 'best'] as const;
export type RoomPick = (typeof ROOM_PICKS)[number];

/** Same shape as Room in @majarra/shared. Names are user data: shown as is, never translated. */
export interface RoomSummary {
  id: string;
  name: string;
  /** Live members in room order. */
  memberIds: string[];
  /** Who answers an untagged message; null only when no member is left. */
  leadBotId: string | null;
  /** The room's daily spending cap in USD (P2-B7); null: none. */
  capDaily: number | null;
  /** Who answers when nobody is named: the room's owner, or the member whose job fits. Absent on an older main: the owner. */
  pick?: RoomPick;
  createdAt: string;
  updatedAt: string;
}

/** Mirrors packages/shared/src/bot.ts (P2-B1). */
export const MAX_BOTS = 8;
export const BOT_NAME_MAX = 40;
export const BOT_ROLE_PROMPT_MAX = 4000;
/** P12-B12: a bot's short description of itself (BOT_ABOUT_MAX in shared). */
export const BOT_ABOUT_MAX = 300;
export const BOT_AVATARS = Object.freeze(['sky', 'oasis', 'rose', 'gold', 'ember', 'violet', 'silver', 'sulphur'] as const);
export const APPROVAL_LEVELS = Object.freeze(['ask_always', 'ask_risky', 'just_do_it'] as const);
export const BOT_TONES = Object.freeze(['brief'] as const);
export type BotAvatar = (typeof BOT_AVATARS)[number];
export type ApprovalLevel = (typeof APPROVAL_LEVELS)[number];
/** What a chat can pick when it starts: Ask every time, Ask for risky steps, Full access. */
export const CHAT_MODES = Object.freeze(['ask_always', 'ask_risky', 'full_access'] as const);
export type ChatMode = (typeof CHAT_MODES)[number];
export type BotTone = (typeof BOT_TONES)[number];
/** Engines a bot can be set to, in picker order (AVAILABLE_BOT_ENGINES in shared, D26). */
export const BOT_ENGINE_CHOICES = Object.freeze(['claude', 'codex', 'copilot', 'opencode', 'devin', 'antigravity', 'grok', 'cursor', ...API_ENGINE_IDS] as const);
export type BotEngineChoice = (typeof BOT_ENGINE_CHOICES)[number];
/**
 * P3-B6: engines the picker offers only once main finds them installed (engine.installed), or
 * when the bot already uses one. Majarra never installs them.
 */
export const INSTALLED_ONLY_ENGINES: readonly BotEngineChoice[] = Object.freeze(['copilot', 'opencode', 'antigravity', 'grok', 'cursor']);

/** The optional fields of bot.create and bot.update. */
export interface BotFields {
  rolePrompt?: string;
  /** P12-B12: how the bot describes itself. */
  description?: string;
  /** An engine a bot can be set to (AVAILABLE_BOT_ENGINES in shared). */
  engine?: BotEngineChoice;
  model?: string | null;
  /** P3-B7: backups tried in order when the engine fails before answering. */
  fallbacks?: BotFallbackView[];
  /** P3-B7: an API engine's model for short messages and a nearly spent budget; null: none. */
  lightModel?: string | null;
  /** P3-B12: when its plan is out of room, a backup with room takes the turn at once. */
  skipFullPlan?: boolean;
  approvalLevel?: ApprovalLevel;
  budgetDaily?: number | null;
  tone?: BotTone | null;
}

/** P3-B7: one backup: an engine and its model, or null for that engine's default (BotFallback in shared). */
export interface BotFallbackView {
  engine: BotEngineChoice;
  model: string | null;
}
/** Mirrors BOT_FALLBACKS_MAX in shared. */
export const BOT_FALLBACKS_MAX = 2;
const BOT_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:\-[\]/]{0,99}$/;

/** A bot's backups as main sent them: at most two, each an engine and a model id or null; else null. */
export function readBotFallbacks(raw: unknown): BotFallbackView[] | null {
  if (!Array.isArray(raw) || raw.length > BOT_FALLBACKS_MAX) return null;
  const out: BotFallbackView[] = [];
  for (const f of raw) {
    if (!isRecord(f) || Object.keys(f).length !== 2) return null;
    const { engine, model } = f;
    if (!oneOf(BOT_ENGINE_CHOICES, engine)) return null;
    if (model !== null && !(typeof model === 'string' && BOT_MODEL_ID.test(model))) return null;
    out.push({ engine, model });
  }
  return out;
}

/** Same shape as Bot in @majarra/shared. Names are user data: shown as is, never translated. */
export interface BotSummary {
  id: string;
  name: string;
  avatar: BotAvatar;
  rolePrompt: string;
  /** P12-B12: how the bot describes itself; empty when it has none. */
  description: string;
  engine: BotEngineChoice;
  model: string | null;
  /** P3-B7: backups in the order they are tried; empty when none. */
  fallbacks: BotFallbackView[];
  /** P3-B7: the light model for short messages (API engines only); null when none. */
  lightModel: string | null;
  /** P3-B12: when its plan is out of room, a backup with room takes the turn at once. */
  skipFullPlan: boolean;
  approvalLevel: ApprovalLevel;
  budgetDaily: number | null;
  tone: BotTone | null;
  createdAt: string;
  updatedAt: string;
}

/** Same shape as PendingApproval in @majarra/shared: the approval_request fields a card shows. */
export interface PendingApproval {
  approvalId: string;
  runId: string;
  toolCallId: string;
  tool: string;
  summary: string;
  risk: 'low' | 'medium' | 'high';
  /** Only when the whole family was asked for: the chat it waits in, and the role's name. */
  threadId?: string;
  roleLabel?: string;
}

export interface MajarraBridge {
  readonly channels: readonly BridgeChannel[];
  invoke<C extends BridgeChannel>(channel: C, payload: BridgeRequests[C]): Promise<unknown>;
  /**
   * Subscribe to the allowlisted run.event push channel (RUN_EVENT_CHANNEL in shared).
   * Payloads are { threadId, event } and are checked by chat/api.ts readRunEvent before use.
   * Returns the unsubscribe function. Optional so an older preload still loads the shell.
   */
  onRunEvent?(listener: (payload: unknown) => void): () => void;
  /**
   * Subscribe to the thread.updated push channel (THREAD_UPDATED_CHANNEL in shared): a thread's
   * row changed in main, today a generated title. Payloads are { threadId, title }, checked with
   * readThreadUpdated before use. Optional so an older preload still loads the shell.
   */
  onThreadUpdated?(listener: (payload: unknown) => void): () => void;
  /**
   * Subscribe to the usage.updated push channel (USAGE_UPDATED_CHANNEL in shared): today's totals
   * after each ledger rollup (P1-B5), in the usage.today shape, checked with readUsageToday.
   * Optional so an older preload still loads the shell.
   */
  onUsageUpdated?(listener: (payload: unknown) => void): () => void;
  /**
   * Subscribe to the routine.fired push channel (ROUTINE_FIRED_CHANNEL in shared, P5-B1): a
   * routine fired or its run settled, checked with readRoutineFired. Optional so an older
   * preload still loads the shell.
   */
  onRoutineFired?(listener: (payload: unknown) => void): () => void;
  /**
   * Subscribe to the audit.appended push channel (AUDIT_APPENDED_CHANNEL in shared, P4-F1): one
   * audit log entry just written, checked with readAuditEntry. Optional so an older preload
   * still loads the shell.
   */
  onAuditAppended?(listener: (payload: unknown) => void): () => void;
  /**
   * Subscribe to the job.updated push channel (JOB_UPDATED_CHANNEL in shared, P11-F1): a job's
   * whole view after every change, checked with readJobView (jobs/api.ts). Optional so an older
   * preload still loads the shell.
   */
  onJobUpdated?(listener: (payload: unknown) => void): () => void;
  /**
   * Subscribe to the askBar.draft push channel (ASK_BAR_DRAFT_CHANNEL in shared, P12-B1): text
   * typed in the ask bar, for a new chat's draft, checked with readAskBarDraft. Optional so an
   * older preload still loads the shell.
   */
  onAskBarDraft?(listener: (payload: unknown) => void): () => void;
  /**
   * Subscribe to the deepLink.open push channel (DEEP_LINK_CHANNEL in shared, P12-I5): a
   * `majarra://` link the OS handed Majarra, checked with readDeepLink. It only opens a chat or a
   * draft; nothing is sent. Optional so an older preload still loads the shell.
   */
  onDeepLink?(listener: (payload: unknown) => void): () => void;
  /**
   * Subscribe to the updates.changed push channel (UPDATES_CHANGED_CHANNEL in shared, P5-B3): the
   * whole update status on every change, checked with readUpdateStatus. Optional so an older
   * preload still loads the shell.
   */
  onUpdatesChanged?(listener: (payload: unknown) => void): () => void;
  /**
   * The pushes of packages 1 to 6 (2026-12-24). Each is checked by the screen that reads it, and
   * optional so an older preload still loads the shell. board.changed: { boardId, rev, by, threadId,
   * tileId }. files.changed: a sheet's new book, or that the library changed. team.updated: a team's
   * whole live view. thread.changed: { threadId, what }, read that part again. side.event: a side
   * question's answer as it comes. run.toolOutput: a running command's output, never stored.
   */
  onBoardChanged?(listener: (payload: unknown) => void): () => void;
  onFilesChanged?(listener: (payload: unknown) => void): () => void;
  onTeamUpdated?(listener: (payload: unknown) => void): () => void;
  onThreadChanged?(listener: (payload: unknown) => void): () => void;
  onSideEvent?(listener: (payload: unknown) => void): () => void;
  onToolOutput?(listener: (payload: unknown) => void): () => void;
  /**
   * Optional preload hook to open an https vendor page in the default browser, resolving to the
   * usual { ok } envelope. Today's preload (P1-B6) has none: main's window-open handler sends
   * allowlisted target=_blank links to shell.openExternal instead, so the link works either way.
   */
  openExternal?(url: string): Promise<unknown>;
  /**
   * Preload hook that writes text to the system clipboard through main (PR #34). Resolves true
   * once written; false for empty text, text over a million characters, or any failure. Never throws.
   * navigator.clipboard is no substitute: the Electron session denies every permission.
   * Optional so an older preload still loads the shell; without it the card says to copy by hand.
   */
  copyText?(text: string): Promise<boolean>;
}

/** Same shape as ThreadSummary in @majarra/shared. Timestamps are ISO 8601 UTC. */
export interface ThreadSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** Set when the thread belongs to a bot (P2-B1). */
  botId?: string;
  /** Set when the thread belongs to a room (P2-B2): messages go to @mentioned members, else the lead. */
  roomId?: string;
  /** Set on a helper's chat (P8-B5): the chat whose bot handed it its part. */
  parentThreadId?: string;
  /** The chat's own mode; absent: the bot's level, or a plain chat's default. */
  mode?: ChatMode;
  /** The chat's own model; absent: the bot's or the default. */
  model?: string;
  /** The chat's own engine and thinking level; absent: the bot's. */
  engine?: string;
  effort?: TeamEffort;
  pinnedAt?: string;
  archivedAt?: string;
  planMode?: true;
  /** The team this chat works with. */
  teamId?: string;
  /** The chat and message this one was made from. */
  forkedFrom?: { threadId: string; messageId: string };
}

/** Same limit as THREAD_TITLE_MAX in @majarra/shared (thread-updated.ts). */
const THREAD_TITLE_MAX = 200;

export interface ThreadUpdate {
  threadId: string;
  title: string;
}

/** Check one thread.updated payload from main; anything off-shape is dropped (null). */
export function readThreadUpdated(raw: unknown): ThreadUpdate | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { threadId, title } = raw as Record<string, unknown>;
  if (typeof threadId !== 'string' || threadId === '') return null;
  if (typeof title !== 'string' || title === '' || title.length > THREAD_TITLE_MAX) return null;
  return { threadId, title };
}

/** Listen for checked thread.updated pushes. A no-op on a preload without the channel. */
export function onThreadUpdated(bridge: MajarraBridge, listener: (update: ThreadUpdate) => void): () => void {
  if (!bridge.onThreadUpdated) return () => undefined;
  return bridge.onThreadUpdated((payload) => {
    const update = readThreadUpdated(payload);
    if (update) listener(update);
  });
}

/** Today's usage as the header shows it; same fields as TodayUsage in galaxy/model. */
export interface UsageTodayView {
  tokens: number;
  costUsd: number;
  capUsd: number | null;
  costEstimated?: boolean;
  uncostedRuns?: number;
  planUnits?: readonly EnginePlanUnitsView[];
  /** P5-B5: uncosted runs at list price, never part of costUsd. */
  listPriceUsd?: number;
  listPricedRuns?: number;
}

/** P3-B11: a list of plan units per engine, or null when any entry is off-shape. */
export function readEnginePlanUnits(raw: unknown): EnginePlanUnitsView[] | null {
  if (!Array.isArray(raw) || raw.length > 64) return null;
  const out: EnginePlanUnitsView[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) return null;
    const { engine, unit, amount } = item as Record<string, unknown>;
    if (typeof engine !== 'string' || engine === '' || engine.length > 64) return null;
    if (typeof unit !== 'string' || !(PLAN_UNIT_NAMES as readonly string[]).includes(unit)) return null;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) return null;
    out.push({ engine, unit: unit as PlanUnitName, amount });
  }
  return out;
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isUsd = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * Check a usage.today answer or a usage.updated payload (P1-B5): { tokens, costUsd,
 * backgroundCostUsd, capUsd }, as usageTodaySchema in shared. Anything off-shape is null.
 */
export function readUsageToday(raw: unknown): UsageTodayView | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { tokens, costUsd, backgroundCostUsd, capUsd, costEstimated, uncostedRuns, planUnits, listPriceUsd, listPricedRuns } = raw as Record<
    string,
    unknown
  >;
  if (!isCount(tokens) || !isUsd(costUsd) || !isUsd(backgroundCostUsd)) return null;
  if (capUsd !== null && !isUsd(capUsd)) return null;
  // P3-B11 fields are optional (older mains), but checked when present.
  if (costEstimated !== undefined && typeof costEstimated !== 'boolean') return null;
  if (uncostedRuns !== undefined && !isCount(uncostedRuns)) return null;
  // P5-B5: both or neither.
  if ((listPriceUsd === undefined) !== (listPricedRuns === undefined)) return null;
  if (listPriceUsd !== undefined && (!isUsd(listPriceUsd) || !isCount(listPricedRuns))) return null;
  const units = planUnits === undefined ? undefined : readEnginePlanUnits(planUnits);
  if (units === null) return null;
  return {
    tokens,
    costUsd,
    capUsd,
    ...(costEstimated !== undefined && { costEstimated }),
    ...(uncostedRuns !== undefined && { uncostedRuns }),
    ...(units !== undefined && { planUnits: units }),
    ...(listPriceUsd !== undefined && { listPriceUsd, listPricedRuns: listPricedRuns as number }),
  };
}

/** Today's totals from main, or null when it has none (older main, an error, a bad shape). Never throws. */
export async function fetchUsageToday(bridge: MajarraBridge): Promise<UsageTodayView | null> {
  try {
    const answer: unknown = await bridge.invoke('usage.today', {});
    if (typeof answer !== 'object' || answer === null || (answer as { ok?: unknown }).ok !== true) return null;
    return readUsageToday((answer as { data?: unknown }).data);
  } catch {
    return null;
  }
}

/** Listen for checked usage.updated pushes. A no-op on a preload without the channel. */
export function onUsageUpdated(bridge: MajarraBridge, listener: (today: UsageTodayView) => void): () => void {
  if (!bridge.onUsageUpdated) return () => undefined;
  return bridge.onUsageUpdated((payload) => {
    const today = readUsageToday(payload);
    if (today) listener(today);
  });
}

/** Main-side codes (ipc-router.ts) plus two the renderer adds for broken or missing answers. */
export type ThreadListErrorCode = string;

export type ThreadListResult = { ok: true; threads: ThreadSummary[] } | { ok: false; code: ThreadListErrorCode };

export function getBridge(win: { majarra?: unknown } = window as { majarra?: unknown }): MajarraBridge | null {
  const candidate = win.majarra as Partial<MajarraBridge> | undefined;
  return candidate && typeof candidate.invoke === 'function' ? (candidate as MajarraBridge) : null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function isThreadSummary(v: unknown): v is ThreadSummary {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    typeof v.createdAt === 'string' &&
    typeof v.updatedAt === 'string' &&
    (v.parentThreadId === undefined || typeof v.parentThreadId === 'string')
  );
}

/**
 * Read thread.list. Never throws: the answer is checked, since main is trusted for content
 * but not for shape, and a rejected call never shows its error text in the UI. With `archived`
 * the archived chats, the last one put away on top; else the newest on top.
 */
export async function listThreads(bridge: MajarraBridge, which: { archived?: boolean } = {}): Promise<ThreadListResult> {
  let answer: unknown;
  try {
    answer = await bridge.invoke('thread.list', which);
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  if (!Array.isArray(answer.data) || !answer.data.every(isThreadSummary)) return { ok: false, code: 'BAD_RESPONSE' };
  const at = (t: ThreadSummary) => (which.archived && t.archivedAt) || t.updatedAt;
  const threads = [...(answer.data as ThreadSummary[])].sort((a, b) => at(b).localeCompare(at(a)));
  return { ok: true, threads };
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === 'string' && (list as readonly string[]).includes(v);
const isNullableUsd = (v: unknown): v is number | null => v === null || isUsd(v);

/** P12-B10: longest description a bot may be drafted from (BOT_DESCRIPTION_MAX in shared). */
export const BOT_DESCRIPTION_MAX = 2000;

/** P12-B10: a bot drafted from the person's words (botDraftSchema in shared). 'words': no model helped. */
export interface BotSuggestion {
  name: string;
  avatar: BotAvatar;
  rolePrompt: string;
  description: string;
  engine: BotEngineChoice;
  approvalLevel: ApprovalLevel;
  budgetDaily: number | null;
  tone: BotTone | null;
  source: 'model' | 'words';
}

/** Check a bot.draft answer. Off-shape: null. */
export function readBotSuggestion(raw: unknown): BotSuggestion | null {
  if (!isRecord(raw)) return null;
  const { name, avatar, rolePrompt, description, engine, approvalLevel, budgetDaily, tone, source } = raw;
  if (Object.keys(raw).length !== 9) return null;
  if (typeof name !== 'string' || name === '' || name.length > BOT_NAME_MAX) return null;
  if (!oneOf(BOT_AVATARS, avatar) || !oneOf(APPROVAL_LEVELS, approvalLevel)) return null;
  if (typeof rolePrompt !== 'string' || rolePrompt.length > BOT_ROLE_PROMPT_MAX) return null;
  if (typeof description !== 'string' || description.length > BOT_ABOUT_MAX) return null;
  if (!oneOf(BOT_ENGINE_CHOICES, engine) || (source !== 'model' && source !== 'words')) return null;
  if (!isNullableUsd(budgetDaily) || (tone !== null && !oneOf(BOT_TONES, tone))) return null;
  return { name, avatar, rolePrompt, description, engine, approvalLevel, budgetDaily, tone, source };
}

/** P12-B13: the longest pack text and pack title (BOT_PACK_TEXT_MAX / BOT_PACK_TITLE_MAX in shared). */
export const BOT_PACK_TEXT_MAX = 100_000;
export const BOT_PACK_TITLE_MAX = 80;
/** checked: signed with a key this app trusts. community: anyone's. */
export type BotPackTier = 'checked' | 'community';

/** One bot in a pack, as the preview shows it. */
export interface BotPackBot {
  name: string;
  avatar: BotAvatar;
  description: string;
  rolePrompt: string;
  tone: BotTone | null;
  engine: BotEngineChoice;
  model: string | null;
  apps: string[];
  approvalLevel: ApprovalLevel;
}

/** P12-B13: what importing a pack would do (botPackPreviewSchema in shared). */
export interface BotPackPreview {
  title: string;
  tier: BotPackTier;
  bots: BotPackBot[];
  apps: string[];
  /** How many more live bots there is room for now. */
  room: number;
}

function readPackBot(raw: unknown): BotPackBot | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 9) return null;
  const { name, avatar, description, rolePrompt, tone, engine, model, apps, approvalLevel } = raw;
  if (typeof name !== 'string' || name === '' || name.length > BOT_NAME_MAX) return null;
  if (!oneOf(BOT_AVATARS, avatar) || !oneOf(APPROVAL_LEVELS, approvalLevel)) return null;
  if (typeof rolePrompt !== 'string' || rolePrompt.length > BOT_ROLE_PROMPT_MAX) return null;
  if (typeof description !== 'string' || description.length > BOT_ABOUT_MAX) return null;
  if (!oneOf(BOT_ENGINE_CHOICES, engine)) return null;
  if (model !== null && typeof model !== 'string') return null;
  if (tone !== null && !oneOf(BOT_TONES, tone)) return null;
  if (!Array.isArray(apps) || !apps.every((a) => typeof a === 'string' && JOB_APP_KEY.test(a))) return null;
  return { name, avatar, description, rolePrompt, tone, engine, model, apps: [...apps] as string[], approvalLevel };
}

/** Check a bot.packPreview answer. Off-shape: null. */
export function readBotPackPreview(raw: unknown): BotPackPreview | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 5) return null;
  const { title, tier, bots, apps, room } = raw;
  if (typeof title !== 'string' || title === '' || title.length > BOT_PACK_TITLE_MAX) return null;
  if (tier !== 'checked' && tier !== 'community') return null;
  if (!Array.isArray(bots) || bots.length === 0 || bots.length > MAX_BOTS) return null;
  const read = bots.map(readPackBot);
  if (read.some((b) => b === null)) return null;
  if (!Array.isArray(apps) || !apps.every((a) => typeof a === 'string' && JOB_APP_KEY.test(a))) return null;
  if (typeof room !== 'number' || !Number.isInteger(room) || room < 0 || room > MAX_BOTS) return null;
  return { title, tier, bots: read as BotPackBot[], apps: [...apps] as string[], room };
}

/** Check a bot.packExport answer: { text }. Off-shape: null. */
export function readPackText(raw: unknown): string | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1) return null;
  const { text } = raw;
  return typeof text === 'string' && text !== '' && text.length <= BOT_PACK_TEXT_MAX ? text : null;
}

/** P12-B14: a built-in template: a pack the app ships, with what the list shows of it. */
export interface BotTemplate {
  id: string;
  title: string;
  apps: string[];
  bots: number;
  text: string;
}

const TEMPLATE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Check a bot.templates answer: { templates }. Off-shape: null. */
export function readBotTemplates(raw: unknown): BotTemplate[] | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1 || !Array.isArray(raw.templates) || raw.templates.length > 20) return null;
  const out: BotTemplate[] = [];
  for (const t of raw.templates as unknown[]) {
    if (!isRecord(t) || Object.keys(t).length !== 5) return null;
    const { id, title, apps, bots, text } = t;
    if (typeof id !== 'string' || !TEMPLATE_ID.test(id)) return null;
    if (typeof title !== 'string' || title === '' || title.length > BOT_PACK_TITLE_MAX) return null;
    if (!Array.isArray(apps) || !apps.every((a) => typeof a === 'string' && JOB_APP_KEY.test(a))) return null;
    if (typeof bots !== 'number' || !Number.isInteger(bots) || bots < 1 || bots > MAX_BOTS) return null;
    if (typeof text !== 'string' || text === '' || text.length > BOT_PACK_TEXT_MAX) return null;
    out.push({ id, title, apps: [...apps] as string[], bots, text });
  }
  return out;
}

/** Check a bot.packImport answer: { bots }. Off-shape: null. */
export function readImportedBots(raw: unknown): BotSummary[] | null {
  if (!isRecord(raw) || Object.keys(raw).length !== 1 || !Array.isArray(raw.bots)) return null;
  if (raw.bots.length === 0 || raw.bots.length > MAX_BOTS) return null;
  const bots = raw.bots.map(readBot);
  return bots.some((b) => b === null) ? null : (bots as BotSummary[]);
}

/** Check one bot from main (bot.get, bot.create, bot.update, an entry of bot.list). Off-shape: null. */
export function readBot(raw: unknown): BotSummary | null {
  if (!isRecord(raw)) return null;
  const { id, name, avatar, rolePrompt, description, engine, model, approvalLevel, budgetDaily, tone, createdAt, updatedAt } = raw;
  // An older main sends no backups: none.
  const fallbacks = raw.fallbacks === undefined ? [] : readBotFallbacks(raw.fallbacks);
  if (fallbacks === null) return null;
  // An older main sends no light model: none.
  const lightModel = raw.lightModel === undefined ? null : raw.lightModel;
  if (lightModel !== null && !(typeof lightModel === 'string' && BOT_MODEL_ID.test(lightModel))) return null;
  // An older main sends no plan spread: off.
  const skipFullPlan = raw.skipFullPlan === undefined ? false : raw.skipFullPlan;
  if (typeof skipFullPlan !== 'boolean') return null;
  if (typeof id !== 'string' || id === '') return null;
  if (typeof name !== 'string' || name === '' || name.length > BOT_NAME_MAX) return null;
  if (!oneOf(BOT_AVATARS, avatar) || !oneOf(APPROVAL_LEVELS, approvalLevel)) return null;
  if (typeof rolePrompt !== 'string' || rolePrompt.length > BOT_ROLE_PROMPT_MAX) return null;
  if (typeof description !== 'string' || description.length > BOT_ABOUT_MAX) return null;
  if (!oneOf(BOT_ENGINE_CHOICES, engine)) return null;
  if (model !== null && typeof model !== 'string') return null;
  if (!isNullableUsd(budgetDaily) || (tone !== null && !oneOf(BOT_TONES, tone))) return null;
  if (typeof createdAt !== 'string' || typeof updatedAt !== 'string') return null;
  return { id, name, avatar, rolePrompt, description, engine, model, fallbacks, lightModel, skipFullPlan, approvalLevel, budgetDaily, tone, createdAt, updatedAt };
}

export type BotListResult = { ok: true; bots: BotSummary[] } | { ok: false; code: string };

/** Read bot.list (P2-B1). Never throws; codes as listThreads (main's, or UNAVAILABLE / BAD_RESPONSE). */
export async function listBots(bridge: MajarraBridge): Promise<BotListResult> {
  let answer: unknown;
  try {
    answer = await bridge.invoke('bot.list', {});
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  if (!isRecord(answer.data) || !Array.isArray(answer.data.bots)) return { ok: false, code: 'BAD_RESPONSE' };
  const bots = answer.data.bots.map(readBot);
  if (bots.some((b) => b === null)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, bots: bots as BotSummary[] };
}

/** Check one room from main (room.get, room.create, room.update, an entry of room.list). Off-shape: null. */
export function readRoom(raw: unknown): RoomSummary | null {
  if (!isRecord(raw)) return null;
  const { id, name, memberIds, leadBotId, capDaily, pick, createdAt, updatedAt } = raw;
  if (typeof id !== 'string' || id === '') return null;
  if (typeof name !== 'string' || name === '' || name.length > ROOM_NAME_MAX) return null;
  if (!Array.isArray(memberIds) || memberIds.length > MAX_ROOM_MEMBERS) return null;
  if (!memberIds.every((m): m is string => typeof m === 'string' && m !== '')) return null;
  if (leadBotId !== null && !(typeof leadBotId === 'string' && memberIds.includes(leadBotId))) return null;
  if (!(capDaily === null || (isUsd(capDaily) && capDaily <= ROOM_CAP_MAX_USD))) return null;
  if (pick !== undefined && !oneOf(ROOM_PICKS, pick)) return null;
  if (typeof createdAt !== 'string' || typeof updatedAt !== 'string') return null;
  return { id, name, memberIds: [...memberIds], leadBotId, capDaily, ...(pick !== undefined && { pick }), createdAt, updatedAt };
}

export type RoomListResult = { ok: true; rooms: RoomSummary[] } | { ok: false; code: string };

/** Read room.list (P2-B2). Never throws; codes as listBots. */
export async function listRooms(bridge: MajarraBridge): Promise<RoomListResult> {
  let answer: unknown;
  try {
    answer = await bridge.invoke('room.list', {});
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  if (!isRecord(answer.data) || !Array.isArray(answer.data.rooms)) return { ok: false, code: 'BAD_RESPONSE' };
  const rooms = answer.data.rooms.map(readRoom);
  if (rooms.some((r) => r === null)) return { ok: false, code: 'BAD_RESPONSE' };
  return { ok: true, rooms: rooms as RoomSummary[] };
}

/** Mirrors packages/shared/src/yes-rules.ts (P12-L1). */
export const ACTION_CLASSES = ['send', 'publish', 'delete', 'write', 'spend', 'password'] as const;
export type ActionClass = (typeof ACTION_CLASSES)[number];
export const LOCKED_ACTION_CLASSES: readonly ActionClass[] = ['spend', 'password'];
export const YES_RULE_CHOICES = ['ask', 'bot_level', 'no_ask'] as const;
export type YesRuleChoice = (typeof YES_RULE_CHOICES)[number];
export interface YesRulesView {
  send: YesRuleChoice;
  publish: YesRuleChoice;
  delete: YesRuleChoice;
  write: YesRuleChoice;
  spend: 'ask';
  password: 'ask';
}

/**
 * P12-O3b: a document a bot delivered, as shared/documents.ts deliveredDocumentSchema. Its name
 * only, never its path.
 */
export const DOCUMENT_FORMATS = ['docx', 'pptx', 'pdf'] as const;
export type DocumentFormatView = (typeof DOCUMENT_FORMATS)[number];
export const DOCUMENT_TITLE_MAX = 200;
export const DOCUMENT_TEXT_MAX = 5000;
export const DOCUMENT_BULLETS_MAX = 50;
export const SLIDE_BULLETS_MAX = 12;
export const SLIDE_LINE_MAX = 300;

export interface DeliveredDocumentView {
  id: string;
  name: string;
  format: DocumentFormatView;
  title: string;
  at: string;
  kept: boolean;
}

export type DocumentBlockView =
  | { kind: 'heading'; text: string; level?: 1 | 2 }
  | { kind: 'paragraph'; text: string }
  | { kind: 'bullets'; items: string[] }
  | { kind: 'table'; header: string[]; rows: string[][] }
  | { kind: 'image'; path: string; alt: string };

export interface SlideView {
  title: string;
  bullets?: string[];
  image?: { path: string; alt: string };
}

export interface DocumentWordsView {
  title: string;
  blocks?: DocumentBlockView[];
  slides?: SlideView[];
}
