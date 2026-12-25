import type { BoardResponses } from './board.js';
import type { ChatEssentialsResponses } from './chat-essentials.js';
import type { GodModeResponses } from './god-mode.js';
import type { LibraryResponses } from './library.js';
import type { TeamEffort } from './model-team.js';
import type { ModelToolsResponses } from './model-tools.js';
import type { SheetResponses } from './sheets.js';
import type { OrchestraResponses, ReplyWhy } from './team-live.js';
import type { ApiEngineId, Bot, BotDeleteResponse, BotDraft, BotListResponse, ChatMode } from './bot.js';
import type { BotPackExportResponse, BotPackImportResponse, BotPackPreview, BotTemplatesResponse } from './bot-pack.js';
import type { Room, RoomDeleteResponse, RoomListResponse, RoomOwner } from './room.js';
import type { BotFilesAddResponse, BotFilesListResponse, BotFilesRepickResponse } from './bot-files.js';
import type { RecordingStartResponse, RecordingStopResponse } from './recording.js';
import type { BotSessionsListResponse, BotSessionsSignOutResponse } from './bot-sessions.js';
import type { PipelineStartResponse } from './pipeline.js';
import type { ModelTeamResponses } from './model-team.js';
import type { MachineResponses } from './machine.js';
import type { AuditExportResponse, AuditListResponse } from './audit.js';
import type {
  ParseScheduleResponse,
  PreviewScheduleResponse,
  Routine,
  RoutineDeleteResponse,
  RoutineForecast,
  RoutineListResponse,
  RoutineRunNowResponse,
} from './routine.js';
import type { EngineDetectResult, EngineErrorCode, EngineInstalledResponse } from './engine.js';
import type { JobAnswerResponse, JobCancelResponse, JobView } from './job.js';
import type { HelperLimits } from './agents.js';
import type { ConnectionListResponse, ConnectionRevokeAllResponse, ConnectionRevokeResponse, ConnectionView } from './connection.js';
import type { CatalogueRefreshResponse, CatalogueSearchResponse } from './catalogue.js';
import type { AskBarItem, AskBarState } from './ask-bar.js';
import type { PhoneSettings, PhoneTestResponse } from './phone.js';
import type { SlackView } from './slack.js';
import type { TelegramView } from './telegram.js';
import type { OwnServerView } from './own-server.js';
import type { GmailClientView } from './gmail-client.js';
import type { GithubClientView } from './github-client.js';
import type { SlackClientView } from './slack-client.js';
import type { LocalMcpListResponse, LocalMcpPreview, LocalMcpRemoveResponse, LocalMcpView } from './local-mcp.js';
import type { ApiProviderHealth, ApiProvidersView } from './api-providers.js';
import type { DevinHealthState, DevinView } from './devin.js';
import type { AccountSettings, AccountView, AccountsChatResponse, AccountsListResponse, AccountsSignInResponse, AccountsCheckSignInResponse } from './accounts.js';
import type { TrophiesEquipResponse, TrophiesSeenResponse, TrophyState } from './trophies.js';
import type { MeetingsGetResponse, MeetingsSeriesResponse, MeetingsSummaryResponse } from './meetings.js';
import type { BrowserActResponse, BrowserPlaceResponse, BrowserState } from './browser.js';
import type { BotPcAppsView, PcState } from './pc.js';
import type { DeepLinkPayload } from './deep-link.js';
import type { ApprovalListPendingResponse } from './approval.js';
import type {
  SecretDeleteResponse,
  SecretHasResponse,
  SecretListResponse,
  SecretPutResponse,
} from './secret.js';
import type { BackgroundSettingsView, BotToBotSetting, NotificationSettings, OnboardingState, TokenSavings } from './settings.js';
import type { AutoReviewSetting, YesRules } from './yes-rules.js';
import type { AddAskRuleResponse, AllowRulesResponse, AlwaysOfferResponse, RemoveAllowRuleResponse } from './always-allow.js';
import type { PrivateCheckResponse } from './public-check.js';
import type {
  SkillArchiveResponse,
  SkillCuratorResponse,
  SkillDraftResponse,
  SkillGetResponse,
  SkillKeepActiveResponse,
  SkillRemoveResponse,
  SkillSaveResponse,
  SkillsListResponse,
  SkillUnarchiveResponse,
  SkillUndoResponse,
  SkillImportPickResponse,
  SkillInstallPickResponse,
  SkillImportApplyResponse,
} from './skills.js';
import type {
  MemoryAddResponse,
  MemoryForgetResponse,
  MemoryImportApplyResponse,
  MemoryImportPickResponse,
  MemoryListResponse,
  MemoryPinResponse,
  MemoryUpdateResponse,
} from './memory.js';
import type { OffersCloseResponse, OffersListResponse } from './offers.js';
import type { BriefGetResponse, BriefNowResponse, BriefSetResponse } from './brief.js';
import type { UpdateOpenPageResponse, UpdateRestartResponse, UpdateStatus } from './updates.js';
import type { LearnDiscardResponse, LearnKeepResponse, LearnState } from './learn.js';
import type { QueueAddResponse, QueueListResponse, QueueRemoveResponse, QueueSendNextResponse, QueueSteerResponse } from './queue.js';
import type {
  WorktreeApplyResponse,
  WorktreeAskResponse,
  WorktreeDecideResponse,
  WorktreeOpenPrResponse,
  WorktreeCommitResponse,
  WorktreeCreateResponse,
  WorktreeDiffResponse,
  WorktreeDiscardResponse,
  WorktreeGetResponse,
} from './worktree.js';
import type {
  TerminalKillResponse,
  TerminalOpenResponse,
  TerminalReadResponse,
  TerminalResizeResponse,
  TerminalWriteResponse,
} from './terminal.js';
import type { AttachPickResponse } from './attachments.js';
import type { ChatToolsResponse, FileViewOpenResponse, FileViewSaveResponse, VizFrameResponse } from './composer.js';
import type { DocumentsGetResponse, DocumentsKeepResponse, DocumentsListResponse } from './documents.js';
import type { ToolDetail, ToolSummary } from './tool.js';
import type {
  UsageBotsResponse,
  UsageDailyResponse,
  UsageRunsResponse,
  UsageTodayResponse,
  UsageWeekResponse,
  UsageEnginesResponse,
  UsagePlansResponse,
  UsageSeriesResponse,
  UsageThreadsResponse,
  UsagePlanValueResponse,
  UsageSetPlanPriceResponse,
  UsageRefreshPricesResponse,
} from './usage.js';
import type { SiteWarningsResponse } from './site-warnings.js';
import type { VoiceStatus, VoiceTranscript } from './voice.js';

/** Response shapes for the thread.* IPC channels. Timestamps are ISO 8601 UTC. */
export interface ThreadSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** Set when the thread belongs to a bot (P2-B1); absent for a plain chat. */
  botId?: string;
  /** Set when the thread belongs to a room (P2-B2); absent otherwise. */
  roomId?: string;
  /** The chat's own mode, picked when it started; absent keeps the bot's level. */
  mode?: ChatMode;
  /** The chat's own model, picked when it started; absent keeps the bot's or the default. */
  model?: string;
  /** Set on a helper's chat (P8-B5): the chat whose bot handed it this part; absent otherwise. */
  parentThreadId?: string;
  /** The chat's own engine and thinking level; absent keeps the bot's. */
  engine?: string;
  effort?: TeamEffort;
  pinnedAt?: string;
  archivedAt?: string;
  planMode?: true;
  /** The team this chat works with. */
  teamId?: string;
  /** The chat and message this one was made from (Try again, Fork from here, edit). */
  forkedFrom?: { threadId: string; messageId: string };
}

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface ThreadMessage {
  id: string;
  threadId: string;
  role: MessageRole;
  text: string;
  createdAt: string;
  /** A reply's tool calls, oldest first (P1.5-F2): name, target and status only; tool.get has the input. */
  tools?: ToolSummary[];
  /** The bot that wrote an assistant message (P2-B2: who answered in a room); absent otherwise. */
  botId?: string;
  /**
   * P7-B1 steering: one of the person's messages written while a bot worked and handed to that
   * run, which read it at its next step without stopping. Absent on every other message.
   */
  steering?: true;
  /** A task another bot gave the bot of this chat: stored as the person's message, and not theirs. Absent on every other. */
  fromBot?: true;
  /** Why this reply came from another model or bot than the chat's own; absent otherwise. */
  why?: ReplyWhy;
}

export interface ThreadDetail extends ThreadSummary {
  messages: ThreadMessage[];
  /** Older messages exist before this page (P1.5-F2). Always false for a whole thread. */
  hasMore: boolean;
  /** Newer messages exist after this page: only on a page opened with `around`. */
  newer?: true;
  /**
   * The thread's newest run ended in an error: its code from the run row (never the engine's
   * words) and whether it left text behind. Absent otherwise, and on an older page.
   */
  lastRunError?: { code: EngineErrorCode; kept: boolean };
}


export interface AppPingResponse {
  pong: true;
  nonce: string | null;
  version: string;
}

/** What approval.decide recorded. */
export interface ApprovalDecideResponse {
  approvalId: string;
  decision: 'approved' | 'denied';
  /** P12-L2: present when Always allow was asked for; false when no rule could be saved. */
  saved?: boolean;
}

/** What run.reportPaint did: false when the run is unknown or its first paint was already stored. */
export interface ReportPaintResponse {
  recorded: boolean;
}

/** What engine.prewarm did: false when the engine has no warm process for the thread (none could be started). */
export interface PrewarmResponse {
  warmed: boolean;
}

/** What run.stopAll did: how many runs were live and are now cancelled (P1-B7). */
export interface StopAllResponse {
  stopped: number;
}

/** What run.cancel did: false when the thread had no running turn (P1-B7). */
export interface CancelRunResponse {
  cancelled: boolean;
}

/** What thread.fork made (P7-B1): the new chat and the person's message stored in it. */
export interface ThreadForkResponse {
  thread: ThreadSummary;
  /** null when the request had no text: nothing was sent. */
  message: ThreadMessage | null;
}

/** What each channel's handler resolves to, so main and renderer agree on response shapes. */
export interface IpcResponses
  extends ModelTeamResponses, MachineResponses, OrchestraResponses, BoardResponses, SheetResponses, LibraryResponses, ChatEssentialsResponses, ModelToolsResponses, GodModeResponses {
  'settings.addNeverRule': AddAskRuleResponse;
  'app.ping': AppPingResponse;
  'engine.detect': EngineDetectResult;
  'engine.installed': EngineInstalledResponse;
  'thread.list': ThreadSummary[];
  'thread.create': ThreadSummary;
  'thread.get': ThreadDetail | null;
  'thread.send': ThreadMessage;
  'thread.fork': ThreadForkResponse;
  'thread.setModel': ThreadSummary;
  'thread.setMode': ThreadSummary;
  'approval.decide': ApprovalDecideResponse;
  'settings.getYesRules': YesRules;
  'settings.setYesRules': YesRules;
  'settings.getAutoReview': AutoReviewSetting;
  'settings.setAutoReview': AutoReviewSetting;
  'approval.alwaysOffer': AlwaysOfferResponse;
  'settings.listAllowRules': AllowRulesResponse;
  'settings.removeAllowRule': RemoveAllowRuleResponse;
  'settings.addAskRule': AddAskRuleResponse;
  'approval.privateCheck': PrivateCheckResponse;
  'skills.list': SkillsListResponse;
  'skills.get': SkillGetResponse;
  'skills.draft': SkillDraftResponse;
  'skills.save': SkillSaveResponse;
  'skills.remove': SkillRemoveResponse;
  'skills.curator': SkillCuratorResponse;
  'skills.archive': SkillArchiveResponse;
  'skills.unarchive': SkillUnarchiveResponse;
  'skills.keepActive': SkillKeepActiveResponse;
  'skills.undo': SkillUndoResponse;
  'skills.importPick': SkillImportPickResponse;
  'skills.importApply': SkillImportApplyResponse;
  'skills.installPick': SkillInstallPickResponse;
  'settings.getOnboarding': OnboardingState;
  'settings.setOnboarding': OnboardingState;
  'settings.getBotToBot': BotToBotSetting;
  'settings.setBotToBot': BotToBotSetting;
  'settings.getTokenSavings': TokenSavings;
  'settings.setTokenSavings': TokenSavings;
  'settings.getNotifications': NotificationSettings;
  'settings.setNotifications': NotificationSettings;
  'settings.getBackground': BackgroundSettingsView;
  'settings.setBackground': BackgroundSettingsView;
  'run.reportPaint': ReportPaintResponse;
  'engine.prewarm': PrewarmResponse;
  'approval.listPending': ApprovalListPendingResponse;
  'run.stopAll': StopAllResponse;
  'run.cancel': CancelRunResponse;
  'tool.get': ToolDetail | null;
  'secret.put': SecretPutResponse;
  'secret.delete': SecretDeleteResponse;
  'secret.list': SecretListResponse;
  'secret.has': SecretHasResponse;
  'usage.today': UsageTodayResponse;
  'usage.runs': UsageRunsResponse;
  'usage.daily': UsageDailyResponse;
  'usage.bots': UsageBotsResponse;
  'usage.week': UsageWeekResponse;
  'usage.engines': UsageEnginesResponse;
  'usage.plans': UsagePlansResponse;
  'usage.series': UsageSeriesResponse;
  'usage.threads': UsageThreadsResponse;
  'usage.planValue': UsagePlanValueResponse;
  'usage.setPlanPrice': UsageSetPlanPriceResponse;
  'usage.refreshPrices': UsageRefreshPricesResponse;
  'voice.status': VoiceStatus;
  'voice.set': VoiceStatus;
  'voice.download': VoiceStatus;
  'voice.cancelDownload': VoiceStatus;
  'voice.remove': VoiceStatus;
  'voice.transcribe': VoiceTranscript;
  'memory.list': MemoryListResponse;
  'memory.add': MemoryAddResponse;
  'memory.update': MemoryUpdateResponse;
  'memory.pin': MemoryPinResponse;
  'memory.forget': MemoryForgetResponse;
  'memory.importPick': MemoryImportPickResponse;
  'memory.importApply': MemoryImportApplyResponse;
  'offers.list': OffersListResponse;
  'offers.close': OffersCloseResponse;
  'brief.get': BriefGetResponse;
  'brief.set': BriefSetResponse;
  'brief.now': BriefNowResponse;
  'updates.status': UpdateStatus;
  'updates.setCheck': UpdateStatus;
  'updates.checkNow': UpdateStatus;
  'updates.openPage': UpdateOpenPageResponse;
  'updates.restart': UpdateRestartResponse;
  'updates.later': UpdateStatus;
  'learn.list': LearnState;
  'learn.keep': LearnKeepResponse;
  'learn.discard': LearnDiscardResponse;
  'learn.setReview': LearnState;
  'thread.queue.add': QueueAddResponse;
  'thread.queue.list': QueueListResponse;
  'thread.queue.remove': QueueRemoveResponse;
  'thread.queue.sendNext': QueueSendNextResponse;
  'thread.queue.steer': QueueSteerResponse;
  'worktree.get': WorktreeGetResponse;
  'worktree.create': WorktreeCreateResponse;
  'worktree.diff': WorktreeDiffResponse;
  'worktree.commit': WorktreeCommitResponse;
  'worktree.apply': WorktreeApplyResponse;
  'worktree.discard': WorktreeDiscardResponse;
  'worktree.ask': WorktreeAskResponse;
  'worktree.decide': WorktreeDecideResponse;
  'worktree.openPr': WorktreeOpenPrResponse;
  'terminal.open': TerminalOpenResponse;
  'terminal.write': TerminalWriteResponse;
  'terminal.resize': TerminalResizeResponse;
  'terminal.read': TerminalReadResponse;
  'terminal.kill': TerminalKillResponse;
  'attach.pick': AttachPickResponse;
  'attach.url': AttachPickResponse;
  'attach.drop': AttachPickResponse;
  'documents.list': DocumentsListResponse;
  'documents.get': DocumentsGetResponse;
  'documents.keep': DocumentsKeepResponse;
  'documents.discard': { discarded: true };
  'botSessions.list': BotSessionsListResponse;
  'botSessions.signOut': BotSessionsSignOutResponse;
  'botSessions.signOutAll': BotSessionsSignOutResponse;
  'botFiles.list': BotFilesListResponse;
  'botFiles.add': BotFilesAddResponse;
  'botFiles.repick': BotFilesRepickResponse;
  'botFiles.remove': BotFilesListResponse;
  'recording.start': RecordingStartResponse;
  'recording.stop': RecordingStopResponse;
  'pipeline.start': PipelineStartResponse;
  'bot.list': BotListResponse;
  'bot.get': Bot | null;
  'bot.create': Bot;
  'bot.update': Bot;
  'bot.delete': BotDeleteResponse;
  'bot.draft': BotDraft;
  'bot.packExport': BotPackExportResponse;
  'bot.packPreview': BotPackPreview;
  'bot.packImport': BotPackImportResponse;
  'bot.templates': BotTemplatesResponse;
  'room.list': RoomListResponse;
  'room.get': Room | null;
  'room.create': Room;
  'room.update': Room;
  'room.delete': RoomDeleteResponse;
  'room.owner': RoomOwner;
  'room.setOwner': RoomOwner;
  'audit.list': AuditListResponse;
  'audit.export': AuditExportResponse;
  'routine.list': RoutineListResponse;
  'routine.get': Routine | null;
  'routine.create': Routine;
  'routine.update': Routine;
  'routine.delete': RoutineDeleteResponse;
  'routine.runNow': RoutineRunNowResponse;
  'routine.parseSchedule': ParseScheduleResponse;
  'routine.previewSchedule': PreviewScheduleResponse;
  'routine.forecast': RoutineForecast;
  'job.start': JobView;
  'job.get': JobView | null;
  'job.answer': JobAnswerResponse;
  'job.cancel': JobCancelResponse;
  'job.siteWarnings': SiteWarningsResponse;
  'thread.helpers': HelperLimits;
  'thread.setHelpers': HelperLimits;
  'connection.list': ConnectionListResponse;
  'connection.connect': ConnectionView;
  'connection.revoke': ConnectionRevokeResponse;
  'connection.revokeAll': ConnectionRevokeAllResponse;
  'catalogue.search': CatalogueSearchResponse;
  'catalogue.refresh': CatalogueRefreshResponse;
  'phone.get': PhoneSettings;
  'phone.set': PhoneSettings;
  'phone.test': PhoneTestResponse;
  'slack.get': SlackView;
  'slack.set': SlackView;
  'slack.pasteToken': SlackView;
  'slack.forget': SlackView;
  'telegram.get': TelegramView;
  'telegram.set': TelegramView;
  'telegram.pasteToken': TelegramView;
  'telegram.pair': TelegramView;
  'telegram.unpair': TelegramView;
  'telegram.forget': TelegramView;
  'ownServer.get': OwnServerView;
  'ownServer.pastePairing': OwnServerView;
  'ownServer.sendKey': OwnServerView;
  'ownServer.removeKey': OwnServerView;
  'ownServer.pushRoutine': OwnServerView;
  'ownServer.removeRoutine': OwnServerView;
  'ownServer.runRoutine': OwnServerView;
  'ownServer.forget': OwnServerView;
  'gmailClient.get': GmailClientView;
  'gmailClient.setClientId': GmailClientView;
  'gmailClient.pasteSecret': GmailClientView;
  'gmailClient.connect': GmailClientView;
  'gmailClient.revoke': GmailClientView;
  'gmailClient.forget': GmailClientView;
  'githubClient.get': GithubClientView;
  'githubClient.setClientId': GithubClientView;
  'githubClient.connect': GithubClientView;
  'githubClient.cancel': GithubClientView;
  'githubClient.revoke': GithubClientView;
  'slackClient.get': SlackClientView;
  'slackClient.setClientId': SlackClientView;
  'slackClient.connect': SlackClientView;
  'slackClient.revoke': SlackClientView;
  'localMcp.list': LocalMcpListResponse;
  'localMcp.preview': LocalMcpPreview;
  'localMcp.add': LocalMcpView;
  'localMcp.setEnabled': LocalMcpView;
  'localMcp.remove': LocalMcpRemoveResponse;
  'localMcp.pasteEnv': LocalMcpView;
  'localMcp.check': LocalMcpView;
  'apiProviders.get': ApiProvidersView;
  'apiProviders.pasteKey': ApiProvidersView;
  'apiProviders.forget': ApiProvidersView;
  'apiProviders.setModel': ApiProvidersView;
  'apiProviders.check': { id: ApiEngineId; health: ApiProviderHealth };
  'devin.get': DevinView;
  'devin.pasteKey': DevinView;
  'devin.forget': DevinView;
  'devin.check': { health: DevinHealthState };
  'accounts.list': AccountsListResponse;
  'accounts.add': { account: AccountView };
  'accounts.update': { account: AccountView };
  'accounts.remove': { removed: boolean };
  'accounts.reorder': { ok: true };
  'accounts.setSettings': AccountSettings;
  'accounts.signIn': AccountsSignInResponse;
  'accounts.checkSignIn': AccountsCheckSignInResponse;
  'accounts.chat': AccountsChatResponse;
  'accounts.answerSwitch': { switched: boolean };
  'accounts.openHandover': { opened: boolean };
  'meetings.series': MeetingsSeriesResponse;
  'meetings.get': MeetingsGetResponse;
  'meetings.summary': MeetingsSummaryResponse;
  'meetings.forget': { forgotten: true };
  'meetings.forgetSeries': { forgotten: number };
  'browser.get': BrowserState;
  'browser.takeControl': BrowserState;
  'browser.handBack': BrowserState;
  'browser.close': BrowserState;
  'browser.place': BrowserPlaceResponse;
  'browser.act': BrowserActResponse;
  'browser.clear': BrowserState;
  'chatTools.get': ChatToolsResponse;
  'chatTools.set': ChatToolsResponse;
  'fileView.open': FileViewOpenResponse;
  'fileView.save': FileViewSaveResponse;
  'viz.frame': VizFrameResponse;
  'pc.get': PcState;
  'pc.apps': BotPcAppsView;
  'pc.setApps': BotPcAppsView;
  'pc.start': PcState;
  'pc.stop': PcState;
  'askBar.get': AskBarState;
  'askBar.set': AskBarState;
  'askBar.item': { item: AskBarItem | null };
  'askBar.close': { closed: true };
  'askBar.submit': { sent: true };
  'askBar.ask': { threadId: string; runId: string } | { threadId: string; jobId: string };
  'askBar.attach': AttachPickResponse;
  'askBar.open': { opened: true };
  'deepLink.take': { link: DeepLinkPayload | null };
  'trophies.get': TrophyState;
  'trophies.seen': TrophiesSeenResponse;
  'trophies.equip': TrophiesEquipResponse;
}
