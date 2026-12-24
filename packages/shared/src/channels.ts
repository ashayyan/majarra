/**
 * Channel names only, with no zod import, so the sandboxed preload stays small.
 * ipc.ts checks at compile time that its schemas cover exactly these names.
 */
export const IPC_CHANNEL_NAMES = Object.freeze([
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
  // God mode (2026-12-24)
  'godMode.confirm',
  'godMode.report',
  'godMode.history',
  'godMode.answer',
  'godMode.openPage',
  'godMode.restore',
  'settings.addNeverRule',
  // Orchestra
  'thread.setTeam',
  'team.check',
  'team.live',
  'team.continue',
  'team.keep',
  // Boards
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
  // Sheets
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
  // Library and folders
  'library.list',
  'library.act',
  'folder.roots',
  'folder.add',
  'folder.remove',
  'folder.list',
  'folder.act',
  'documents.preview',
  // Chat essentials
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
  // What models can do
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

export type IpcChannelName = (typeof IPC_CHANNEL_NAMES)[number];

export function isIpcChannelName(value: unknown): value is IpcChannelName {
  return typeof value === 'string' && (IPC_CHANNEL_NAMES as readonly string[]).includes(value);
}

/**
 * Copy text to the system clipboard. Not on the invoke allowlist: only the preload's
 * copyText() uses it, and main handles it on its own with a sender check (#21/#31 MAJOR).
 */
export const CLIPBOARD_WRITE_CHANNEL = 'clipboard.writeText';

/** Longest text copyText() accepts (install, sign-in and update commands are far shorter). */
export const MAX_CLIPBOARD_TEXT = 1_000_000;

/** Main pushes each run's engine events here (main to renderer). The renderer never invokes it. */
export const RUN_EVENT_CHANNEL = 'run.event';

/**
 * Main pushes a thread's changed row here, e.g. a generated title (P1.5-B6). The preload exposes
 * it as onThreadUpdated.
 */
export const THREAD_UPDATED_CHANNEL = 'thread.updated';

/**
 * Main pushes today's usage totals here after each rollup of the ledger (P1-B5), so the header
 * can refresh. The preload exposes it as onUsageUpdated.
 */
export const USAGE_UPDATED_CHANNEL = 'usage.updated';

/**
 * Main pushes each routine firing here (P5-B1, AC10): started, refused, skipped or missed, and
 * again when its run settles. The preload exposes it as onRoutineFired.
 */
export const ROUTINE_FIRED_CHANNEL = 'routine.fired';

/**
 * Main pushes each audit log entry here as it is written (P4-F1), redacted like audit.list
 * answers it, so the logbook shows actions as they happen. The preload exposes it as onAuditAppended.
 */
export const AUDIT_APPENDED_CHANNEL = 'audit.appended';

/**
 * Main pushes a job's whole view here on every change of its state (P11-F1): plan made, item
 * checked, blocked, answered, finished. The preload exposes it as onJobUpdated.
 */
export const JOB_UPDATED_CHANNEL = 'job.updated';

/**
 * Main pushes text typed in the ask bar (P12-B1) to Majarra's own window, which opens a new chat
 * with it as the draft. Never sent to the bar itself. The preload exposes it as onAskBarDraft.
 */
export const ASK_BAR_DRAFT_CHANNEL = 'askBar.draft';

/**
 * Main pushes a `majarra://` link (P12-I5) that the OS handed it to Majarra's own window, already
 * checked by parseDeepLink. The window only opens what it names; it never sends or starts a run.
 */
export const DEEP_LINK_CHANNEL = 'deepLink.open';

/**
 * Main pushes the update status here whenever it changes (P5-B3, automatic updates): checking,
 * downloading, ready to restart. The preload exposes it as onUpdatesChanged.
 */
export const UPDATES_CHANGED_CHANNEL = 'updates.changed';

/** Main pushes here on every change of a board, by the person or a bot. The preload exposes it as onBoardChanged. */
export const BOARD_CHANGED_CHANNEL = 'board.changed';

/** Main pushes an open book's new state here, or word that the library changed. The preload exposes it as onFilesChanged. */
export const FILES_CHANGED_CHANNEL = 'files.changed';

/** Main pushes a chat's working team here, at most four times a second for one chat. The preload exposes it as onTeamUpdated. */
export const TEAM_UPDATED_CHANNEL = 'team.updated';

/** Main says here which part of a chat to read again: its place in the list, its plan or its context. The preload exposes it as onThreadChanged. */
export const THREAD_CHANGED_CHANNEL = 'thread.changed';

/** Main pushes a side question's answer here as it is written. The preload exposes it as onSideEvent. */
export const SIDE_EVENT_CHANNEL = 'side.event';

/** Main pushes a running command's output here, masked and never stored. The preload exposes it as onToolOutput. */
export const TOOL_OUTPUT_CHANNEL = 'run.toolOutput';

/** Channels main pushes on. The renderer never invokes them. */
export const IPC_PUSH_CHANNEL_NAMES = Object.freeze([
  RUN_EVENT_CHANNEL,
  THREAD_UPDATED_CHANNEL,
  USAGE_UPDATED_CHANNEL,
  ROUTINE_FIRED_CHANNEL,
  AUDIT_APPENDED_CHANNEL,
  JOB_UPDATED_CHANNEL,
  ASK_BAR_DRAFT_CHANNEL,
  DEEP_LINK_CHANNEL,
  UPDATES_CHANGED_CHANNEL,
  BOARD_CHANGED_CHANNEL,
  FILES_CHANGED_CHANNEL,
  TEAM_UPDATED_CHANNEL,
  THREAD_CHANGED_CHANNEL,
  SIDE_EVENT_CHANNEL,
  TOOL_OUTPUT_CHANNEL,
] as const);

export type IpcPushChannelName = (typeof IPC_PUSH_CHANNEL_NAMES)[number];

export function isIpcPushChannelName(value: unknown): value is IpcPushChannelName {
  return typeof value === 'string' && (IPC_PUSH_CHANNEL_NAMES as readonly string[]).includes(value);
}
