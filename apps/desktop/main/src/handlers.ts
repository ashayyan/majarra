import type { ChatToolsForIpc, FileViewService } from './composer.js';
import { randomUUID } from 'node:crypto';
import { joinAskBarContexts, type AskBarStarted } from './ask-bar.js';
import type { BotFileService } from './bot-files.js';
import type { TerminalService } from './terminals.js';
import {
  ACP_BOT_ENGINES,
  isMajarrasOwnSecret,
  ApprovalNotFoundError,
  draftBot,
  draftSkillFromInstructions,
  SkillCurator,
  SkillError,
  type Skill,
  type SkillStore,
  BotPackError,
  botTemplates,
  exportPack,
  importInputs,
  previewPack,
  readPack,
  BotBudgetReachedError,
  SpendingCapReachedError,
  MemoryFullError,
  MemoryNotFoundError,
  readMemoryExport,
  readClaudeCodeFolder,
  readSkillPick,
  type ClaudeImportReading,
  SecretStoreError,
  ThreadBusyError,
  ThreadChoiceError,
  ThreadForkError,
  PlanError,
  QueueError,
  ThreadNotFoundError,
  type MemoryFact,
  type MemoryStore,
  BotStoreError,
  RoomEmptyError,
  QueueUnavailableError,
  RoomStoreError,
  RoutineStoreError,
  ScheduleParseError,
  checkSchedule,
  describeSchedule,
  parseScheduleText,
  systemTimeZone,
  upcomingRuns,
  type AuditLog,
  type BotStore,
  type RoutineForecaster,
  type RoutineScheduler,
  type RoutineStore,
  type RoomStore,
  type Orchestrator,
  type SecretStore,
  type ThreadStore,
  type UsageLedger,
  type PlanHeadroom,
  type PlanValue,
  JobBusyError,
  type Job,
  type JobRunner,
  ConnectionStoreError,
  McpError,
  type ConnectionInfo,
  type AllowRuleStore,
  type Brief,
  type Recording,
  type BriefSettings,
  AttachmentNotFoundError,
  DocumentNotFoundError,
  type DocumentTools,
  type MeetingStore,
  TrophyError,
  type TrophyStore,
  type EnginePicture,
  type UntrustedContext,
  draftSkillFromRecording,
  VoiceError,
  type VoiceService,
  ModelTeamError,
  DelegateError,
} from '@majarra/core';
import {
  type SkillSummary,
  auditEventSchema,
  roomOwnerSchema,
  botBudgetSchema,
  botDraftSchema,
  botPackPreviewSchema,
  MAX_BOTS,
  spendingCapSchema,
  botSchema,
  roomSchema,
  routineSchema,
  routineForecastSchema,
  SCHEDULE_PREVIEW_RUNS,
  BOT_ENGINES,
  engineDetectSchema,
  engineInstalledResponseSchema,
  type BotEngine,
  isSecretLabel,
  memoryFactSchema,
  pendingApprovalSchema,
  usageBotSchema,
  usageEngineSchema,
  usagePlanSchema,
  type UsagePlan,
  usageDaySchema,
  usageSeriesDaySchema,
  usageThreadSchema,
  usageRunSchema,
  usageTodaySchema,
  usageWeekSchema,
  type UsageBot,
  type UsageEngine,
  jobViewSchema,
  JOB_DETAIL_MAX,
  type JobView,
  AUDIT_EXPORT_MAX,
  type AuditEvent,
  type Bot,
  type ModelTeam,
  type TeamEstimate,
  type TeamDraft,
  type TeamRun,
  type Room,
  type Routine,
  type Schedule,
  type EngineDetectResult,
  type MemoryFactView,
  type PendingApproval,
  type UsageDay,
  type UsageSeriesDay,
  type UsageThread,
  type UsageRefreshPricesResponse,
  usageResponseSchemas,
  type UsageRun,
  type UsageToday,
  connectionViewSchema,
  type ConnectionView,
  catalogueEntryViewSchema,
  type CatalogueEntryView,
  type BrowserAction,
  type BrowserActProblem,
  type BrowserState,
  type PcState,
  type AskBarItem,
  type AskBarState,
  type PhoneSettings,
  type DeepLinkPayload,
  type SiteWarning,
  OFFERS_OPEN_MAX,
  type BriefView,
  type AttachPickResponse,
  type AttachDropEntry,
  type IpcRequest,
  type BackgroundSettings,
  type BackgroundSettingsView,
  type HelperLimits,
  type ThreadSummary,
} from '@majarra/shared';
import {
  BotRuleError,
  BudgetReachedError,
  CapReachedError,
  BusyError,
  CatalogueRuleError,
  ChatRuleError,
  ConnectionRuleError,
  GmailClientRuleError,
  JobRuleError,
  NotFoundError,
  NotImplementedError,
  PhoneRuleError,
  RoomRuleError,
  RoutineRuleError,
  SecretUnavailableError,
  TeamRuleError,
  VoiceRuleError,
  type IpcHandlers,
} from './ipc-router.js';
import { machineHandlers, type MachinesForIpc } from './machines.js';
import { boardHandlers } from './board-handlers.js';
import type { BoardsForIpc } from './boards.js';
import { chatHandlers } from './chat-handlers.js';
import { godModeHandlers, type GodModeForIpc } from './god-handlers.js';
import { modelHandlers, type ModelToolsForIpc } from './model-handlers.js';
import type { ChatEssentials } from './chat-essentials.js';
import { createStopAll, stopParts, type StopAll } from './kill-switch.js';
import { orchestraHandlers } from './orchestra-handlers.js';
import type { OrchestraForIpc } from './orchestra.js';
import { sheetHandlers } from './sheet-handlers.js';
import type { SheetService } from './sheets.js';
import type { LibraryService } from './library.js';
import type { PersonWords } from './research.js';
import { auditCopyJson, auditCopyName, type AuditSaver } from './audit-export.js';
import type { OnboardingSettings } from './onboarding.js';
import type { AutoReviewSettings, YesRulesSettings } from './yes-rules.js';
import type { BotToBotSettings } from './bot-to-bot.js';
import type { TokenSavingsSettings } from './token-savings.js';
import type { NotificationSettingsStore } from './notification-settings.js';
import type { Updates } from './updates.js';
import type { LearnService } from './learning.js';
import type { WorktreeService } from './worktrees.js';
import type { BotSessions } from './bot-sessions.js';
import type { SlackForIpc } from './slack.js';
import type { TelegramForIpc } from './telegram.js';
import type { OwnServerForIpc } from './own-server.js';
import type { GmailClientForIpc } from './gmail-client.js';
import { githubFailure, type GithubClientForIpc } from './github-client.js';
import type { SlackClientForIpc } from './slack-connector.js';
import type { LocalMcpForIpc } from './local-mcp.js';
import type { ApiProvidersForIpc } from './api-providers.js';
import type { DevinAccountForIpc } from './devin-account.js';
import { AccountNotFound, type AccountsForIpc } from './accounts.js';

export {
  BotRuleError,
  BudgetReachedError,
  BusyError,
  CapReachedError,
  CatalogueRuleError,
  ConnectionRuleError,
  JobRuleError,
  NotFoundError,
  NotImplementedError,
  PhoneRuleError,
  RoomRuleError,
  RoutineRuleError,
  SecretUnavailableError,
};

/** What the bot.* handlers may use (P2-B1). */
export type BotsForIpc = Pick<BotStore, 'list' | 'get' | 'create' | 'update' | 'delete'>;

/** What the room.* handlers may use (P2-B2). */
export type RoomsForIpc = Pick<RoomStore, 'list' | 'get' | 'create' | 'update' | 'delete' | 'owner' | 'setOwner' | 'routing'>;

/** What the routine.* handlers may use (P5-B1). */
export type RoutinesForIpc = Pick<RoutineStore, 'list' | 'get' | 'create' | 'update' | 'delete'>;

/** What routine.forecast asks for (P5-B2). */
export type ForecasterForIpc = Pick<RoutineForecaster, 'forecast'>;

/** What the routine.* handlers ask of the scheduler (P5-B1): fire now, and look again after a change. */
export type SchedulerForIpc = Pick<RoutineScheduler, 'runNow' | 'tick'>;

/** What the job.* handlers may use (P11-F1): start, answer and stop a job, and read a thread's newest. */
export interface JobsForIpc {
  start: JobRunner['start'];
  answer: JobRunner['answer'];
  cancel: JobRunner['cancel'];
  /** The kill switch stops every unfinished job too, so none starts another turn. */
  cancelAll: JobRunner['cancelAll'];
  latestFor(threadId: string): Job | null;
}

/** Agents (2026-12-19): what thread.helpers / thread.setHelpers may use (core's Delegator). */
export interface HelpersForIpc {
  limits(threadId: string): HelperLimits;
  setLimits(threadId: string, limits: HelperLimits | null): HelperLimits;
  check(threadId: string): string | null;
}

/** What the audit log handlers may use (P4-B3): append and read; nothing edits or deletes. */
export type AuditForIpc = Pick<AuditLog, 'record' | 'list' | 'range'>;

/** What the secret.* handlers may use. No get: values never leave main over IPC (P0-B5). */
export type SecretsForIpc = Pick<SecretStore, 'put' | 'has' | 'delete' | 'list'>;

export interface HandlerContext {
  appVersion: string;
  /** Local thread storage. Without it, thread.* answer NOT_IMPLEMENTED. */
  threads?: ThreadStore;
  /** When given, thread.send also starts a run whose events stream out on run.event. */
  orchestrator?: Orchestrator;
  /** Probes the user's engine CLI (P1-B3). Without it, engine.detect answers NOT_IMPLEMENTED. */
  detectEngine?: () => Promise<EngineDetectResult>;
  /**
   * P3-B6: bot engine ids whose CLI is on PATH and is offered only once installed (OpenCode). PATH
   * lookups only. Without it, engine.installed answers no engines.
   */
  installedEngines?: () => readonly string[];
  /** First-run onboarding state (P5-F2). Without it, settings.*Onboarding answer NOT_IMPLEMENTED. */
  onboarding?: OnboardingSettings;
  /** Which actions need a yes (P12-L1). Without it, settings.*YesRules answer NOT_IMPLEMENTED. */
  yesRules?: YesRulesSettings;
  /** Auto review on or off (P12-L3). Without it, settings.*AutoReview answer NOT_IMPLEMENTED. */
  autoReview?: AutoReviewSettings;
  /** Always allow rules (P12-L2). Without it, settings.*AllowRule(s) answer NOT_IMPLEMENTED. */
  allowRules?: AllowRuleStore;
  /** Bots bringing each other in (P12-H5). Without it, settings.*BotToBot answer NOT_IMPLEMENTED. */
  botToBot?: BotToBotSettings;
  /** P9-F1: ways to save tokens. Without it, settings.*TokenSavings answer NOT_IMPLEMENTED. */
  tokenSavings?: TokenSavingsSettings;
  /**
   * P12-B3: voice input on the PC (setting, model downloads, speech to text). Without it, voice.*
   * answer NOT_IMPLEMENTED and the mic stays hidden.
   */
  voice?: VoiceService;
  /** P12-F3: notification preferences. Without it, settings.*Notifications answer NOT_IMPLEMENTED. */
  notifications?: Pick<NotificationSettingsStore, 'get' | 'set'>;
  /**
   * P5-B6: keep working when the window is closed and start with the computer (main's background
   * mode: saving also adds or removes the tray icon and the startup entry). Without it,
   * settings.*Background answer NOT_IMPLEMENTED.
   */
  background?: { get(): BackgroundSettingsView; set(next: BackgroundSettings): BackgroundSettingsView };
  /** P5-B3: updates (auto on the Windows installer, notify elsewhere). Without it, updates.* answer NOT_IMPLEMENTED. */
  updates?: Pick<Updates, 'status' | 'setCheck' | 'checkNow' | 'openPage' | 'restart' | 'later'>;
  /** P8-B2: the learning loop's proposals and switch. Without it, learn.* answer NOT_IMPLEMENTED. */
  learn?: LearnService;
  /** P7-B4: a chat's own git worktree and its diff. Without it, worktree.* answer NOT_IMPLEMENTED. */
  worktrees?: WorktreeService;
  /**
   * P7-B6: the person's own terminal in a coding chat's worktree. Without it, terminal.* answer
   * NOT_IMPLEMENTED; run.stopAll ends every terminal.
   */
  terminals?: TerminalService;
  /** Sign-ins the bots' browser keeps (P12-M1). Without it, botSessions.* answer NOT_IMPLEMENTED. */
  botSessions?: BotSessions;
  /**
   * Model teams: saved teams of roles, estimates from the person's own runs, packs. Core's
   * ModelTeams fits it. Without it, team.* answer NOT_IMPLEMENTED.
   */
  teams?: TeamService;
  /** A chat's team at work (orchestra.ts). Without it thread.setTeam, team.run, .check, .live, .continue and .keep answer NOT_IMPLEMENTED. */
  orchestra?: OrchestraForIpc;
  /** Chat essentials (chat-essentials.ts). Without it its channels answer NOT_IMPLEMENTED. */
  chat?: ChatEssentials;
  /** Whether an engine is connected on this PC, asked when the person picks one for a chat. Without it every engine is. */
  engineReady?: (engine: string) => Promise<boolean>;
  /** Everything the kill switch stops (kill-switch.ts). Without it run.stopAll stops the parts given here. */
  stopAll?: StopAll;
  /**
   * Documents a bot delivered (P12-O3b), reviewed and edited before keeping; core DocumentTools fits
   * it. Edits change the file only and never reach the bot. Throws DocumentNotFoundError for an id it
   * no longer knows. Without it, documents.* answer NOT_IMPLEMENTED.
   */
  documents?: Pick<DocumentTools, 'delivered' | 'words' | 'keep' | 'discard'>;
  /**
   * Files a bot remembers (P12-M1b): main's dialog picks them, only names cross IPC, and the files
   * are read again as outside text with the first message of each new chat with that bot. Throws
   * BotStoreError BOT_NOT_FOUND for a bot or file it does not know. Without it, botFiles.* answer
   * NOT_IMPLEMENTED and new chats go without files.
   */
  botFiles?: Pick<BotFileService, 'list' | 'add' | 'repick' | 'remove' | 'forNewChat'>;
  /** P12-S1, P12-S2: record the person's steps in Majarra's browser; stop hands back a draft skill. */
  recording?: { start(): void; stop(): Promise<Recording> };
  /**
   * Saved skills (P8-B3, P12-S3). Without it, skills.* answer NOT_IMPLEMENTED. The curator
   * (P8-B4) suggests archiving skills unused for 30 days; absent, it looks at shared skills only.
   */
  skills?: {
    store: SkillStore;
    botExists: (botId: string) => boolean;
    curator?: SkillCurator;
    /** P8-B7: main's own folder dialog for a Claude Code folder; null when closed. */
    pickClaudeFolder?: () => Promise<string | null>;
    /** Skills pop-up: main's own dialog for one SKILL.md file or a folder; null when closed. */
    pickSkillSource?: (from: 'file' | 'folder') => Promise<string | null>;
  };
  /**
   * E2E builds only (P1.5-Q1): awaited before a first paint is recorded, to seed a slow paint
   * path and prove the CI speed budget fails. main.ts passes it only when __MAJARRA_E2E__.
   */
  beforePaintReport?: (() => Promise<void>) | undefined;
  /** The secret store (P0-B5). Without it, secret.* answer NOT_IMPLEMENTED. */
  secrets?: SecretsForIpc;
  /** The usage ledger (P1-B5). Without it, usage.* answer NOT_IMPLEMENTED. */
  usage?: Pick<UsageLedger, 'today' | 'runs' | 'daily' | 'bots' | 'week' | 'engines' | 'series' | 'threads'>;
  /** P3-B12: each subscription plan's last known room. Without it, usage.plans answers NOT_IMPLEMENTED. */
  plans?: Pick<PlanHeadroom, 'list'>;
  /**
   * Plan value: this month's usage at the API list prices, the plan's own price, and Refresh
   * prices (main fetches only when the person presses it). Without it the three answer NOT_IMPLEMENTED.
   */
  planValue?: {
    month: PlanValue['month'];
    setPlan: PlanValue['setPlan'];
    refresh: () => Promise<UsageRefreshPricesResponse>;
  };
  /** The memory store (P2-B3). Without it, memory.* answer NOT_IMPLEMENTED. */
  memory?: Pick<MemoryStore, 'list' | 'add' | 'supersede' | 'forget' | 'pinnedUsage' | 'setPinned'>;
  /**
   * P12-M2: main's own open dialog for an export from another assistant. Answers the file's name and
   * text, or null when the person closed the dialog. Without it memory.importPick answers
   * NOT_IMPLEMENTED.
   */
  pickMemoryExport?: () => Promise<{ readonly name: string; readonly text: string; readonly tooLarge?: true } | null>;
  /**
   * P12-O3: files to attach to a message. `pick` opens main's own dialog and keeps the files'
   * text; `read` hands that text back as outside text for the message that carries it (throwing
   * AttachmentNotFoundError for an id no longer kept), and `forget` drops it once the message is
   * sent. Without it attach.pick answers NOT_IMPLEMENTED and a message with attachments is refused.
   */
  attachments?: {
    /** Composer audit: `{ folder: true }` asks for one folder instead of files. */
    pick: (request?: { folder?: true }) => Promise<AttachPickResponse>;
    /** Composer audit: a public https page or a GitHub repository, read by main. Without it attach.url is NOT_IMPLEMENTED. */
    url?: (url: string) => Promise<AttachPickResponse>;
    /** Composer audit: what the person dropped or pasted on the box, as bytes. Without it attach.drop is NOT_IMPLEMENTED. */
    drop?: (entries: readonly AttachDropEntry[]) => Promise<AttachPickResponse>;
    /** `withPictures`: `pictures` goes along with the message, so its images are not said to be out of sight. */
    read: (ids: readonly string[], withPictures?: boolean) => UntrustedContext;
    /** The attached images, for a model that sees them. They are nowhere once `forget` is called. */
    pictures: (ids: readonly string[]) => readonly EnginePicture[];
    forget: (ids: readonly string[]) => void;
  };
  /** Boards (2026-12-24). Without them, board.* and viz.save answer NOT_IMPLEMENTED. */
  boards?: BoardsForIpc;
  /** Spreadsheets, and the library with its folders (2026-12-24). Without them their channels answer NOT_IMPLEMENTED. */
  sheets?: SheetService;
  library?: LibraryService;
  /** What models can do beyond words (2026-12-24). Without it their channels answer NOT_IMPLEMENTED. */
  modelTools?: ModelToolsForIpc;
  /** Added to a message sent with research on. Without it such a message is refused. */
  researchNote?: string;
  /** What the person typed in each chat, for the links web research may open. */
  personWords?: Pick<PersonWords, 'note'>;
  /**
   * P12-G1: what is coming that Majarra offers to take (core Foresight). Without it the offers
   * list is empty: offers need a connected calendar or mail, and they never act.
   */
  offers?: { list(): readonly { key: string; source: 'calendar' | 'mail'; title: string; at: string | null }[]; close(key: string): boolean };
  /** P12-G4: the morning brief's settings, today's brief, and making one now. */
  brief?: {
    settings: { get(): BriefSettings; set(settings: BriefSettings): BriefSettings };
    today(): Brief | null;
    makeNow(): Promise<Brief>;
  };
  /** Bots (P2-B1). Without it, bot.* answer NOT_IMPLEMENTED. */
  bots?: BotsForIpc;
  /**
   * P12-B10: the small model's one-shot (BackgroundQueue.ask), for drafting a bot from words.
   * Without it a draft is built from the words alone.
   */
  askSmallModel?: (request: { prompt: string; instructions: string; maxOutputChars: number }) => Promise<string | null>;
  /**
   * P12-B13: the vault's values (secrets and connection tokens), so a bot pack that holds one is
   * refused on export and import. Without it only token shapes are caught.
   */
  knownSecrets?: () => Iterable<string>;
  /** P12-B13: Majarra's Ed25519 public keys (PEM): a pack they signed shows as checked. */
  checkedPackKeys?: readonly string[];
  /** Rooms (P2-B2). Without it, room.* answer NOT_IMPLEMENTED. */
  rooms?: RoomsForIpc;
  /**
   * Audit log (P4-B3): secret saves and deletes and bot and room changes are recorded here
   * (labels and names only, redacted). Without it nothing is recorded and audit.list answers
   * NOT_IMPLEMENTED.
   */
  audit?: AuditForIpc;
  /**
   * P4-F1 "Save a copy": main's own save dialog and file write. Without it (or without the audit
   * log) audit.export answers NOT_IMPLEMENTED.
   */
  saveAuditCopy?: AuditSaver;
  /** Clock for the copy's file name and savedAt. Default: the system's. */
  now?: () => Date;
  /** Routines (P5-B1). Without it, routine.* (but parseSchedule) answer NOT_IMPLEMENTED. */
  routines?: RoutinesForIpc;
  /** The routine scheduler (P5-B1): runNow fires through it; changes re-arm it. Without it, runNow answers NOT_IMPLEMENTED. */
  scheduler?: SchedulerForIpc;
  /** P5-B2: the fair-use forecast. Without it, routine.forecast answers NOT_IMPLEMENTED. */
  forecaster?: ForecasterForIpc;
  /** Clock and zone for routine.parseSchedule ("tomorrow at 10") and previewSchedule. Default: the system's. */
  scheduleClock?: { now: () => Date; timeZone: () => string };
  /** Goal mode (P11-F1). Without it, job.* answer NOT_IMPLEMENTED. */
  jobs?: JobsForIpc;
  /** Agents (2026-12-19): a chat's helper limits. Without it, thread.helpers / setHelpers answer NOT_IMPLEMENTED. */
  helpers?: HelpersForIpc;
  /** Connector sign-ins (P6-B2). Without it, connection.* answer NOT_IMPLEMENTED. */
  connections?: ConnectionsForIpc;
  /** The connector catalogue (P11-B3). Without it, catalogue.* answer NOT_IMPLEMENTED. */
  catalogue?: CatalogueForIpc;
  /** Job news on the phone (P11-B2). Without it, phone.* answer NOT_IMPLEMENTED. */
  phone?: PhoneForIpc;
  /** Bots in Slack (P12-I1). Without it, slack.* answer NOT_IMPLEMENTED. */
  slack?: SlackForIpc;
  /** Messaging gateway v1: Telegram (P8-B6). Without it, telegram.* answer NOT_IMPLEMENTED. */
  telegram?: TelegramForIpc;
  /** Majarra on the person's own server (P10-B5). Without it, ownServer.* answer NOT_IMPLEMENTED. */
  ownServer?: OwnServerForIpc;
  /** Gmail with the person's own Google client (P6-B5). Without it, gmailClient.* answer NOT_IMPLEMENTED. */
  gmailClient?: GmailClientForIpc;
  /** GitHub with the person's own OAuth app (P6-B3). Without it, githubClient.* answer NOT_IMPLEMENTED. */
  githubClient?: GithubClientForIpc;
  /** Slack's MCP server with the person's own Slack app (P6-B3). Without it, slackClient.* answer NOT_IMPLEMENTED. */
  slackClient?: SlackClientForIpc;
  /** Local (stdio) MCP servers, added only by the person. Without it, localMcp.* answer NOT_IMPLEMENTED. */
  localMcp?: LocalMcpForIpc;
  /** Model APIs (P3-F1). Without it, apiProviders.* answer NOT_IMPLEMENTED. */
  apiProviders?: ApiProvidersForIpc;
  /** Devin's token (owner, 2026-12-17). Without it, devin.* answer NOT_IMPLEMENTED. */
  devin?: DevinAccountForIpc;
  /** Accounts and handover (owner, 2026-12-17). Without it, accounts.* answer NOT_IMPLEMENTED. */
  accounts?: AccountsForIpc;
  /** Meetings the bots recorded (P12-J3/J4), read and forgotten by the person. Without it, meetings.* answer NOT_IMPLEMENTED. */
  meetings?: MeetingsForIpc;
  /** Trophies and the season pass (2026-12-17). Without it, trophies.* answer NOT_IMPLEMENTED. */
  trophies?: TrophiesForIpc;
  /** Majarra's own browser (P11-B9). Without it, browser.* answer NOT_IMPLEMENTED. */
  browser?: BrowserForIpc;
  /** The composer (2026-12-19). Without it, chatTools.*, fileView.* and viz.frame answer NOT_IMPLEMENTED. */
  composer?: ComposerForIpc;
  /** Control of the PC (P11-B10). Without it, pc.* answer NOT_IMPLEMENTED. */
  pc?: PcForIpc;
  /** Machines (2026-12-19): where a bot or a chat works. */
  machines?: MachinesForIpc;
  /** God mode (2026-12-17). Without it, godMode.* answer NOT_IMPLEMENTED. */
  godMode?: GodModeForIpc;
  /** The ask bar (P12-B1). Without it, askBar.* answer NOT_IMPLEMENTED. */
  askBar?: AskBarForIpc;
  /** Deep links (P12-I5): hands over a link that arrived before the window listened. */
  deepLinks?: { take(): DeepLinkPayload | null };
  /** Sites in a job's goal that often stop automated browsers (P12-D3). */
  siteWarnings?: { warningsFor(goal: string): SiteWarning[] };
}

/**
 * Run a secret store call for IPC. Missing OS encryption becomes SECRET_STORE_UNAVAILABLE; any
 * other failure becomes a bare Error with no message from below and no cause, so main's error
 * sink can never be handed a put value (a cipher's own error text is not trusted).
 */
function secretCall<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    throw redactSecretError(error);
  }
}

async function secretCallAsync<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw redactSecretError(error);
  }
}

/** The original error is dropped on purpose, cause included: its text is not trusted. */
function redactSecretError(error: unknown): Error {
  if (error instanceof SecretStoreError && error.code === 'SECRET_STORE_UNAVAILABLE') {
    return new SecretUnavailableError();
  }
  return new Error(`Secret store failed: ${error instanceof SecretStoreError ? error.code : 'UNEXPECTED'}`);
}

/** What main's team.* handlers need; core ModelTeams fits it. */
export interface TeamService {
  list(): ModelTeam[];
  save(input: TeamDraft): ModelTeam;
  delete(id: string): boolean;
  estimate(roles: TeamDraft['roles']): TeamEstimate;
  runs(teamId: string): TeamRun[];
  exportPack(teamId: string): string;
  importPack(text: string, botId: string): ModelTeam;
}

type TeamChannel = 'team.list' | 'team.save' | 'team.delete' | 'team.estimate' | 'team.runs' | 'team.exportPack' | 'team.importPack';

/** A gone team or bot reads as NOT_FOUND; the other refusals carry their code only. */
function teamError(error: unknown): unknown {
  if (!(error instanceof ModelTeamError)) return error;
  return error.code === 'NOT_FOUND' || error.code === 'BOT_GONE' ? new NotFoundError() : new TeamRuleError(error.code);
}

function teamCall<T>(call: () => T): T {
  try {
    return call();
  } catch (error) {
    throw teamError(error);
  }
}

export function teamHandlers(teams: TeamService | undefined, notYet: (channel: string) => () => Promise<never>): Pick<IpcHandlers, TeamChannel> {
  if (!teams) {
    const channels: TeamChannel[] = ['team.list', 'team.save', 'team.delete', 'team.estimate', 'team.runs', 'team.exportPack', 'team.importPack'];
    return Object.fromEntries(channels.map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, TeamChannel>;
  }
  return {
    'team.list': async () => ({ teams: teams.list() }),
    'team.save': async (input) => teamCall(() => teams.save(input)),
    'team.delete': async ({ id }) => ({ deleted: teams.delete(id) }),
    'team.estimate': async ({ roles }) => teams.estimate(roles),
    'team.runs': async ({ teamId }) => ({ runs: teams.runs(teamId) }),
    'team.exportPack': async ({ teamId }) => ({ text: teamCall(() => teams.exportPack(teamId)) }),
    'team.importPack': async ({ text, botId }) => teamCall(() => teams.importPack(text, botId)),
  };
}

function secretHandlers(
  secrets: SecretsForIpc | undefined,
  audit: AuditForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'secret.put' | 'secret.delete' | 'secret.list' | 'secret.has'> {
  if (!secrets) {
    return {
      'secret.put': notYet('secret.put'),
      'secret.delete': notYet('secret.delete'),
      'secret.list': notYet('secret.list'),
      'secret.has': notYet('secret.has'),
    };
  }
  return {
    'secret.put': async ({ label, value }) => {
      await secretCallAsync(() => secrets.put(label, value));
      // The label only: the value never reaches the audit log.
      audit?.record({ kind: 'secret_put', summary: label });
      return { ok: true };
    },
    'secret.delete': async ({ label }) => {
      const deleted = secretCall(() => secrets.delete(label));
      if (deleted) audit?.record({ kind: 'secret_delete', summary: label });
      return { deleted };
    },
    // Labels only, and only ones that match the pattern, so nothing else can pose as a label.
    // Majarra's own keys are not ones the person saved here: each is seen and removed in its own part of Settings.
    'secret.list': async () => ({ labels: secretCall(() => secrets.list()).filter((l) => isSecretLabel(l) && !isMajarrasOwnSecret(l)) }),
    'secret.has': async ({ label }) => ({ exists: secretCall(() => secrets.has(label)) }),
  };
}

/**
 * Usage ledger reads (P1-B5). Only schema fields cross to the renderer: each answer is rebuilt
 * field by field and checked, and a row of the wrong shape is dropped.
 */
function usageHandlers(
  usage: HandlerContext['usage'],
  notYet: (channel: string) => () => Promise<never>,
): Pick<
  IpcHandlers,
  'usage.today' | 'usage.runs' | 'usage.daily' | 'usage.bots' | 'usage.week' | 'usage.engines' | 'usage.series' | 'usage.threads'
> {
  if (!usage) {
    return {
      'usage.today': notYet('usage.today'),
      'usage.runs': notYet('usage.runs'),
      'usage.daily': notYet('usage.daily'),
      'usage.bots': notYet('usage.bots'),
      'usage.week': notYet('usage.week'),
      'usage.engines': notYet('usage.engines'),
      'usage.series': notYet('usage.series'),
      'usage.threads': notYet('usage.threads'),
    };
  }
  return {
    'usage.today': async () => {
      return usageTodaySchema.parse(pickUsageToday(usage.today()));
    },
    'usage.runs': async ({ threadId }) => ({ runs: usage.runs(threadId).flatMap((r) => safeUsageRun(r)) }),
    'usage.daily': async ({ days }) => ({ days: usage.daily(days).flatMap((d) => safeUsageDay(d)) }),
    // P12-O4: per-bot totals and the weekly meter, field by field.
    'usage.bots': async ({ days }) => ({ bots: usage.bots(days).flatMap((b) => safeUsageBot(b)) }),
    'usage.week': async () => {
      const w = usage.week();
      return usageWeekSchema.parse({
        from: w.from,
        to: w.to,
        costUsd: w.costUsd,
        tokens: w.tokens,
        runs: w.runs,
        costEstimated: w.costEstimated,
        uncostedRuns: w.uncostedRuns,
        previousCostUsd: w.previousCostUsd,
        previousTokens: w.previousTokens,
        capUsd: w.capUsd,
      });
    },
    // P3-F1: per engine and model, for the model picker's per-run cost.
    'usage.engines': async ({ days }) => ({ engines: usage.engines(days).flatMap((e) => safeUsageEngine(e)) }),
    // P5-F1: the dashboard's series, field by field.
    'usage.series': async ({ days }) => ({ days: usage.series(days).flatMap((d) => safeUsageSeriesDay(d)) }),
    // P9-F1: cache share per thread, field by field; a long title is cut, never the row dropped.
    'usage.threads': async ({ days }) => ({ threads: usage.threads(days).flatMap((t) => safeUsageThread(t)) }),
  };
}

/** P3-B12: what each subscription tool last said of its plan; each row rebuilt field by field. */
function plansHandler(
  plans: HandlerContext['plans'],
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'usage.plans'> {
  if (!plans) return { 'usage.plans': notYet('usage.plans') };
  return { 'usage.plans': async () => ({ plans: plans.list().flatMap((p) => safeUsagePlan(p)) }) };
}

/**
 * Plan value: the month's figures are checked against the schema on the way out, so a row of the
 * wrong shape never reaches the renderer; a refresh answers what changed or why it failed.
 */
function planValueHandlers(
  planValue: HandlerContext['planValue'],
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'usage.planValue' | 'usage.setPlanPrice' | 'usage.refreshPrices'> {
  if (!planValue) {
    return {
      'usage.planValue': notYet('usage.planValue'),
      'usage.setPlanPrice': notYet('usage.setPlanPrice'),
      'usage.refreshPrices': notYet('usage.refreshPrices'),
    };
  }
  return {
    'usage.planValue': async () => usageResponseSchemas['usage.planValue'].parse(planValue.month()),
    'usage.setPlanPrice': async ({ engine, planName, monthlyUsd }) => {
      planValue.setPlan(engine, planName, monthlyUsd);
      return { ok: true };
    },
    'usage.refreshPrices': async () => usageResponseSchemas['usage.refreshPrices'].parse(await planValue.refresh()),
  };
}

function safeUsagePlan(p: UsagePlan): UsagePlan[] {
  const parsed = usagePlanSchema.safeParse({
    engine: p.engine,
    usedPercent: p.usedPercent,
    windowMins: p.windowMins,
    resetsAt: p.resetsAt,
    reportedAt: p.reportedAt,
    limitedAt: p.limitedAt,
    limitedUntil: p.limitedUntil,
    full: p.full,
  });
  return parsed.success ? [parsed.data] : [];
}

function safeUsageEngine(e: UsageEngine): UsageEngine[] {
  const parsed = usageEngineSchema.safeParse({
    engine: e.engine,
    model: e.model,
    runs: e.runs,
    costedRuns: e.costedRuns,
    costUsd: e.costUsd,
    costEstimated: e.costEstimated,
  });
  return parsed.success ? [parsed.data] : [];
}

function safeUsageBot(b: UsageBot): UsageBot[] {
  const parsed = usageBotSchema.safeParse({
    botId: b.botId,
    runs: b.runs,
    tokens: b.tokens,
    inputTokens: b.inputTokens,
    outputTokens: b.outputTokens,
    cacheReadTokens: b.cacheReadTokens,
    cacheWriteTokens: b.cacheWriteTokens,
    costUsd: b.costUsd,
    backgroundCostUsd: b.backgroundCostUsd,
    costEstimated: b.costEstimated,
    uncostedRuns: b.uncostedRuns,
  });
  return parsed.success ? [parsed.data] : [];
}

/** Today's totals, field by field (P3-B11 adds how far the cost can be trusted and plan units). */
export function pickUsageToday(t: UsageToday): UsageToday {
  return {
    tokens: t.tokens,
    costUsd: t.costUsd,
    backgroundCostUsd: t.backgroundCostUsd,
    capUsd: t.capUsd,
    ...(t.costEstimated !== undefined && { costEstimated: t.costEstimated }),
    ...(t.uncostedRuns !== undefined && { uncostedRuns: t.uncostedRuns }),
    ...(t.planUnits !== undefined && {
      planUnits: t.planUnits.map((u) => ({ engine: u.engine, unit: u.unit, amount: u.amount })),
    }),
    // P5-B5: the list price of uncosted runs comes with its run count, or not at all.
    ...(t.listPriceUsd !== undefined &&
      t.listPricedRuns !== undefined && { listPriceUsd: t.listPriceUsd, listPricedRuns: t.listPricedRuns }),
  };
}

function safeUsageRun(r: UsageRun): UsageRun[] {
  const parsed = usageRunSchema.safeParse({
    runId: r.runId,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    status: r.status,
    engine: r.engine,
    model: r.model,
    purpose: r.purpose,
    botId: r.botId ?? null,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    cacheReadTokens: r.cacheReadTokens,
    cacheWriteTokens: r.cacheWriteTokens,
    tokens: r.tokens,
    costUsd: r.costUsd,
    costSource: r.costSource,
    otelCostUsd: r.otelCostUsd,
    reconciliation: r.reconciliation,
    ...(r.costStatus !== undefined && { costStatus: r.costStatus }),
    ...(r.planUnits !== undefined && { planUnits: r.planUnits.map((u) => ({ unit: u.unit, amount: u.amount })) }),
    ...(r.listPriceUsd !== undefined && { listPriceUsd: r.listPriceUsd }),
  });
  return parsed.success ? [parsed.data] : [];
}

function safeUsageThread(t: UsageThread): UsageThread[] {
  const parsed = usageThreadSchema.safeParse({
    threadId: t.threadId,
    title: typeof t.title === 'string' ? t.title.slice(0, USAGE_THREAD_TITLE_MAX) : t.title,
    runs: t.runs,
    tokens: t.tokens,
    inputTokens: t.inputTokens,
    cacheReadTokens: t.cacheReadTokens,
    cacheWriteTokens: t.cacheWriteTokens,
    cacheShare: t.cacheShare,
  });
  return parsed.success ? [parsed.data] : [];
}

/** Longest thread title usage.threads carries (usageThreadSchema). */
const USAGE_THREAD_TITLE_MAX = 200;

function safeUsageSeriesDay(d: UsageSeriesDay): UsageSeriesDay[] {
  const parsed = usageSeriesDaySchema.safeParse({
    day: d.day,
    tokens: d.tokens,
    inputTokens: d.inputTokens,
    outputTokens: d.outputTokens,
    cacheReadTokens: d.cacheReadTokens,
    cacheWriteTokens: d.cacheWriteTokens,
    costUsd: d.costUsd,
    costEstimated: d.costEstimated,
    uncostedRuns: d.uncostedRuns,
    runs: d.runs,
    failedRuns: d.failedRuns,
    cacheShare: d.cacheShare,
  });
  return parsed.success ? [parsed.data] : [];
}

function safeUsageDay(d: UsageDay): UsageDay[] {
  const parsed = usageDaySchema.safeParse({
    day: d.day,
    tokens: d.tokens,
    inputTokens: d.inputTokens,
    outputTokens: d.outputTokens,
    cacheReadTokens: d.cacheReadTokens,
    cacheWriteTokens: d.cacheWriteTokens,
    costUsd: d.costUsd,
    backgroundCostUsd: d.backgroundCostUsd,
    runs: d.runs,
    ...(d.costEstimated !== undefined && { costEstimated: d.costEstimated }),
    ...(d.uncostedRuns !== undefined && { uncostedRuns: d.uncostedRuns }),
  });
  return parsed.success ? [parsed.data] : [];
}

/**
 * Memory facts (P2-B3). The renderer only adds user-entered facts; an edit supersedes. An unknown
 * fact or bot is NOT_FOUND. Each fact is rebuilt field by field and checked; a bad one is dropped.
 */
function memoryHandlers(
  memory: HandlerContext['memory'],
  notYet: (channel: string) => () => Promise<never>,
  pickExport: HandlerContext['pickMemoryExport'],
  audit: AuditForIpc | undefined,
): Pick<IpcHandlers, 'memory.list' | 'memory.add' | 'memory.update' | 'memory.pin' | 'memory.forget' | 'memory.importPick' | 'memory.importApply'> {
  if (!memory) {
    return {
      'memory.list': notYet('memory.list'),
      'memory.add': notYet('memory.add'),
      'memory.update': notYet('memory.update'),
      'memory.pin': notYet('memory.pin'),
      'memory.forget': notYet('memory.forget'),
      'memory.importPick': notYet('memory.importPick'),
      'memory.importApply': notYet('memory.importApply'),
    };
  }
  // P12-M2: the newest few previews, kept in main by id, so the renderer only ever names which
  // candidates to keep, never the text: an import can't be used to slip in a fact unseen.
  const previews = new Map<string, readonly string[]>();
  const PREVIEWS_KEPT = 3;
  const one = (fact: MemoryFact): MemoryFactView => {
    const [safe] = safeMemoryFact(fact);
    if (!safe) throw new Error('Memory fact has the wrong shape');
    return safe;
  };
  return {
    'memory.list': async (ref) => {
      const usage = memory.pinnedUsage(ref);
      return { facts: memory.list(ref).flatMap((f) => safeMemoryFact(f)), pinned: { used: usage.used, max: usage.max } };
    },
    // P8-B1: what the person types is always read while it fits under the cap; then it is archived.
    'memory.add': async (input) => ({ fact: one(memoryCall(() => memory.add({ ...input, pinned: 'if_room' }))) }),
    'memory.update': async ({ id, text }) => ({ fact: one(memoryCall(() => memory.supersede(id, text))) }),
    'memory.pin': async ({ id, pinned }) => {
      try {
        return { fact: one(memoryCall(() => memory.setPinned(id, pinned))), full: false };
      } catch (error) {
        if (error instanceof MemoryFullError) return { fact: null, full: true };
        throw error;
      }
    },
    'memory.forget': async ({ id }) => ({ forgotten: memory.forget(id) }),
    'memory.importPick': pickExport
      ? async () => {
          const file = await pickExport();
          if (!file) return { preview: null };
          const reading = readMemoryExport(file.name, file.text);
          const id = randomUUID();
          previews.set(id, reading.items);
          while (previews.size > PREVIEWS_KEPT) previews.delete(previews.keys().next().value as string);
          return {
            preview: {
              id,
              origin: reading.origin,
              items: [...reading.items],
              instructions: reading.instructions,
              tooLong: reading.tooLong,
              secrets: reading.secrets,
              more: reading.more,
              ...(file.tooLarge && { tooLarge: true as const }),
            },
          };
        }
      : notYet('memory.importPick'),
    'memory.importApply': async (input) => {
      const items = previews.get(input.previewId);
      if (!items) throw new NotFoundError();
      const ref = input.scope === 'bot' ? { scope: 'bot' as const, botId: input.botId } : { scope: 'user' as const };
      let added = 0;
      for (const pick of new Set(input.picks)) {
        const text = items[pick];
        if (text === undefined) continue;
        memoryCall(() => memory.add({ ...ref, text }));
        added += 1;
      }
      previews.delete(input.previewId);
      // The count only: what the facts say stays out of the log.
      if (added > 0) audit?.record({ kind: 'bot_change', summary: `memory: imported ${added} facts`, ...(input.scope === 'bot' && { botId: input.botId }) });
      return { added };
    },
  };
}

function memoryCall<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof MemoryNotFoundError) throw new NotFoundError();
    throw error;
  }
}

function safeMemoryFact(f: MemoryFact): MemoryFactView[] {
  const parsed = memoryFactSchema.safeParse({
    id: f.id,
    scope: f.scope,
    botId: f.botId,
    text: f.text,
    source: f.source,
    runId: f.runId,
    createdAt: f.createdAt,
    supersededBy: f.supersededBy,
    pinned: f.pinned,
    outside: f.outside,
  });
  return parsed.success ? [parsed.data] : [];
}

/** Only bot fields cross to the renderer, rebuilt one by one; a row of the wrong shape is dropped. */
function safeBot(b: Bot): Bot[] {
  const parsed = botSchema.safeParse({
    id: b.id,
    name: b.name,
    avatar: b.avatar,
    rolePrompt: b.rolePrompt,
    description: b.description,
    engine: b.engine,
    model: b.model,
    fallbacks: b.fallbacks,
    lightModel: b.lightModel,
    skipFullPlan: b.skipFullPlan,
    approvalLevel: b.approvalLevel,
    budgetDaily: b.budgetDaily,
    tone: b.tone,
    createdAt: b.createdAt,
    updatedAt: b.updatedAt,
  });
  return parsed.success ? [parsed.data] : [];
}

function oneBot(b: Bot): Bot {
  const [bot] = safeBot(b);
  if (!bot) throw new Error('Bot row has the wrong shape');
  return bot;
}

/** Store refusals become IPC codes; BOT_INVALID cannot pass the IPC schema, so it stays INTERNAL. */
function botCall<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof BotStoreError) {
      if (error.code === 'BOT_NOT_FOUND') throw new NotFoundError();
      if (error.code === 'BOT_LIMIT' || error.code === 'BOT_NAME_TAKEN') throw new BotRuleError(error.code);
    }
    throw error;
  }
}

/**
 * Bot CRUD (P2-B1). After an update or delete, the orchestrator drops the bot's threads' kept
 * config, so their next turn runs with the new role prompt and model (a new engine process).
 */
function botHandlers(
  bots: BotsForIpc | undefined,
  orchestrator: Orchestrator | undefined,
  audit: AuditForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
  askSmallModel: Parameters<typeof draftBot>[2],
  installedEngines?: () => readonly string[],
): Pick<IpcHandlers, 'bot.list' | 'bot.get' | 'bot.create' | 'bot.update' | 'bot.delete' | 'bot.draft'> {
  if (!bots) {
    return {
      'bot.list': notYet('bot.list'),
      'bot.get': notYet('bot.get'),
      'bot.create': notYet('bot.create'),
      'bot.update': notYet('bot.update'),
      'bot.delete': notYet('bot.delete'),
      'bot.draft': notYet('bot.draft'),
    };
  }
  return {
    'bot.list': async () => ({ bots: bots.list().flatMap((b) => safeBot(b)) }),
    'bot.get': async ({ botId }) => {
      const bot = bots.get(botId);
      return bot ? oneBot(bot) : null;
    },
    'bot.create': async (input) => {
      const bot = oneBot(botCall(() => bots.create(input)));
      audit?.record({ kind: 'bot_change', botId: bot.id, summary: `created: ${bot.name}` });
      return bot;
    },
    'bot.update': async ({ botId, ...patch }) => {
      const bot = botCall(() => bots.update(botId, patch));
      orchestrator?.forgetBot(botId);
      audit?.record({ kind: 'bot_change', botId, summary: `updated: ${bot.name} (${Object.keys(patch).sort().join(', ')})` });
      return oneBot(bot);
    },
    'bot.delete': async ({ botId }) => {
      const { archived } = botCall(() => bots.delete(botId));
      orchestrator?.forgetBot(botId);
      audit?.record({ kind: 'bot_change', botId, summary: archived ? 'archived' : 'deleted' });
      return { deleted: true, archived };
    },
    // P12-B10: a draft for the editor; it creates nothing, so nothing is audited.
    'bot.draft': async ({ description }) => {
      // A tool that must be installed (Copilot, OpenCode) is drafted only once main finds it.
      let found: readonly string[];
      try {
        found = installedEngines?.() ?? [];
      } catch {
        found = [];
      }
      const engines = BOT_ENGINES.filter((e) => !Object.hasOwn(ACP_BOT_ENGINES, e) || found.includes(e));
      const draft = await draftBot(description, { takenNames: bots.list().map((b) => b.name), engines }, askSmallModel);
      return botDraftSchema.parse(draft);
    },
  };
}

/** A pack refusal becomes its IPC code. */
function packCall<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof BotPackError) throw new BotRuleError(error.code);
    throw error;
  }
}

/**
 * Bot packs (P12-B13). Export reads the chosen bots and refuses one whose text holds a secret.
 * Preview creates nothing. Import creates every bot of the pack at Ask every time, or none: it is
 * refused when they do not all fit, and bots already made are taken back if a later one fails.
 */
function botPackHandlers(
  bots: BotsForIpc | undefined,
  audit: AuditForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
  known: () => Iterable<string>,
  keys: readonly string[],
): Pick<IpcHandlers, 'bot.packExport' | 'bot.packPreview' | 'bot.packImport' | 'bot.templates'> {
  if (!bots) {
    return {
      'bot.packExport': notYet('bot.packExport'),
      'bot.packPreview': notYet('bot.packPreview'),
      'bot.packImport': notYet('bot.packImport'),
      'bot.templates': notYet('bot.templates'),
    };
  }
  // P12-B14: the templates the app ships count as checked packs.
  const templates = botTemplates();
  const builtin = templates.map((t) => t.pack);
  const secrets = (): string[] => {
    try {
      return [...known()];
    } catch {
      return [];
    }
  };
  return {
    'bot.packExport': async ({ botIds, title }) => {
      const chosen = [...new Set(botIds)].map((id) => {
        const bot = bots.get(id);
        if (!bot) throw new NotFoundError();
        return oneBot(bot);
      });
      return { text: packCall(() => exportPack(chosen, title, { known: secrets() })) };
    },
    'bot.packPreview': async ({ text }) => {
      const { pack, tier } = packCall(() => readPack(text, { keys, known: secrets(), builtin }));
      return botPackPreviewSchema.parse(previewPack(pack, tier, bots.list().length));
    },
    'bot.packImport': async ({ text }) => {
      const { pack, tier } = packCall(() => readPack(text, { keys, known: secrets(), builtin }));
      const live = bots.list();
      if (live.length + pack.bots.length > MAX_BOTS) throw new BotRuleError('BOT_LIMIT');
      const created: Bot[] = [];
      try {
        for (const input of importInputs(pack, live.map((b) => b.name))) created.push(oneBot(botCall(() => bots.create(input))));
      } catch (error) {
        for (const bot of created) {
          try {
            bots.delete(bot.id);
          } catch {
            // Taking back is best effort; the person sees the bot and can remove it.
          }
        }
        throw error;
      }
      for (const bot of created) audit?.record({ kind: 'bot_change', botId: bot.id, summary: `imported: ${bot.name} (${tier} pack)` });
      return { bots: created };
    },
    'bot.templates': async () => ({
      templates: templates.map((t) => {
        const { apps } = previewPack(t.pack, 'checked', 0);
        return { id: t.id, title: t.pack.title, apps, bots: t.pack.bots.length, text: JSON.stringify(t.pack, null, 2) };
      }),
    }),
  };
}

/** Only room fields cross to the renderer, rebuilt one by one; a row of the wrong shape is dropped. */
function safeRoom(r: Room): Room[] {
  const parsed = roomSchema.safeParse({
    id: r.id,
    name: r.name,
    memberIds: [...r.memberIds],
    leadBotId: r.leadBotId,
    capDaily: r.capDaily,
    pick: r.pick,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  });
  return parsed.success ? [parsed.data] : [];
}

function oneRoom(r: Room): Room {
  const [room] = safeRoom(r);
  if (!room) throw new Error('Room row has the wrong shape');
  return room;
}

/** Room and thread store refusals become IPC codes; ROOM_INVALID cannot pass the IPC schema, so it stays INTERNAL. */
function roomCall<T>(fn: () => T): T {
  try {
    return botCall(fn);
  } catch (error) {
    if (error instanceof RoomStoreError) {
      if (error.code === 'ROOM_NOT_FOUND' || error.code === 'BOT_NOT_FOUND' || error.code === 'THREAD_NOT_IN_ROOM') throw new NotFoundError();
      if (error.code === 'ROOM_LEAD_NOT_MEMBER') throw new RoomRuleError(error.code);
    }
    throw error;
  }
}

/** Room CRUD (P2-B2). Routing reads the store on every message, so nothing needs forgetting. */
function roomHandlers(
  rooms: RoomsForIpc | undefined,
  audit: AuditForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'room.list' | 'room.get' | 'room.create' | 'room.update' | 'room.delete' | 'room.owner' | 'room.setOwner'> {
  if (!rooms) {
    return {
      'room.list': notYet('room.list'),
      'room.get': notYet('room.get'),
      'room.create': notYet('room.create'),
      'room.update': notYet('room.update'),
      'room.delete': notYet('room.delete'),
      'room.owner': notYet('room.owner'),
      'room.setOwner': notYet('room.setOwner'),
    };
  }
  return {
    'room.list': async () => ({ rooms: rooms.list().flatMap((r) => safeRoom(r)) }),
    'room.get': async ({ roomId }) => {
      const room = rooms.get(roomId);
      return room ? oneRoom(room) : null;
    },
    'room.create': async (input) => {
      const room = oneRoom(roomCall(() => rooms.create(input)));
      audit?.record({ kind: 'room_change', roomId: room.id, summary: `created: ${room.name}` });
      return room;
    },
    'room.update': async ({ roomId, ...patch }) => {
      const room = oneRoom(roomCall(() => rooms.update(roomId, patch)));
      audit?.record({ kind: 'room_change', roomId, summary: `updated: ${room.name} (${Object.keys(patch).sort().join(', ')})` });
      return room;
    },
    'room.delete': async ({ roomId }) => {
      const { archived } = roomCall(() => rooms.delete(roomId));
      audit?.record({ kind: 'room_change', roomId, summary: archived ? 'archived' : 'deleted' });
      return { deleted: true, archived };
    },
    // P12-H3: who owns a room chat's work. Only schema fields cross to the renderer.
    'room.owner': async ({ threadId }) => roomOwnerSchema.parse(roomCall(() => rooms.owner(threadId))),
    'room.setOwner': async ({ threadId, botId }) => {
      const before = roomCall(() => rooms.owner(threadId)).ownerBotId;
      const owner = roomOwnerSchema.parse(roomCall(() => rooms.setOwner(threadId, botId)));
      const roomId = rooms.routing(threadId)?.roomId;
      if (roomId && before !== owner.ownerBotId) audit?.record({ kind: 'room_change', roomId, summary: 'chat owner changed' });
      return owner;
    },
  };
}

/** Only schema fields cross to the renderer (P4-B3), rebuilt one by one; a bad entry is dropped. */
function safeAuditEvent(e: AuditEvent): AuditEvent[] {
  const parsed = auditEventSchema.safeParse({
    id: e.id,
    at: e.at,
    kind: e.kind,
    threadId: e.threadId,
    runId: e.runId,
    botId: e.botId,
    roomId: e.roomId,
    summary: e.summary,
  });
  return parsed.success ? [parsed.data] : [];
}

/**
 * Audit log reads (P4-B3): read-only pages, newest first, filtered by kind and bot (P4-F1). And
 * P4-F1's export: the filtered window the logbook shows, written by main through its own save
 * dialog. Entries were redacted when written; each is schema-checked again before it leaves.
 */
function auditHandlers(
  audit: AuditForIpc | undefined,
  saveCopy: AuditSaver | undefined,
  now: () => Date,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'audit.list' | 'audit.export'> {
  if (!audit) return { 'audit.list': notYet('audit.list'), 'audit.export': notYet('audit.export') };
  return {
    'audit.list': async ({ limit, before, kinds, botId }) => {
      const page = audit.list({ limit, before, kinds, botId });
      return { events: page.events.flatMap((e) => safeAuditEvent(e)), hasMore: page.hasMore };
    },
    'audit.export': saveCopy
      ? async ({ from, through, kinds, botId }) => {
          const events = audit.range({ from, through, kinds, botId, max: AUDIT_EXPORT_MAX }).flatMap((e) => safeAuditEvent(e));
          const at = now();
          const saved = await saveCopy({
            suggestedName: auditCopyName(at),
            json: auditCopyJson(events, { kinds, botId }, at),
          });
          return { saved, count: saved ? events.length : 0 };
        }
      : notYet('audit.export'),
  };
}

/** Only routine fields cross to the renderer, rebuilt one by one; a row of the wrong shape is dropped. */
function safeRoutine(r: Routine): Routine[] {
  const parsed = routineSchema.safeParse({
    id: r.id,
    name: r.name,
    botId: r.botId,
    roomId: r.roomId,
    prompt: r.prompt,
    schedule: r.schedule,
    timezone: r.timezone,
    enabled: r.enabled,
    capDaily: r.capDaily,
    catchUp: r.catchUp,
    threadMode: r.threadMode,
    notify: r.notify,
    threadId: r.threadId,
    lastRunAt: r.lastRunAt,
    lastStatus: r.lastStatus,
    nextRunAt: r.nextRunAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  });
  return parsed.success ? [parsed.data] : [];
}

function oneRoutine(r: Routine): Routine {
  const [routine] = safeRoutine(r);
  if (!routine) throw new Error('Routine row has the wrong shape');
  return routine;
}

/** Store and scheduler refusals become IPC codes; ROUTINE_INVALID cannot pass the IPC schema, so it stays INTERNAL. */
export function routineCall<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof RoutineStoreError) {
      if (error.code === 'ROUTINE_NOT_FOUND' || error.code === 'BOT_NOT_FOUND' || error.code === 'ROOM_NOT_FOUND') {
        throw new NotFoundError();
      }
      if (error.code === 'ROUTINE_LIMIT' || error.code === 'SCHEDULE_OUT_OF_RANGE') throw new RoutineRuleError(error.code);
    }
    if (error instanceof ScheduleParseError) throw new RoutineRuleError(error.code);
    throw sendError(error);
  }
}

/** What changing a chat's own engine, model or team can refuse. */
function choiceError(error: unknown): unknown {
  if (!(error instanceof ThreadChoiceError)) return error;
  return error.code === 'CHAT_NOT_ALLOWED' ? new ChatRuleError(error.code) : new TeamRuleError('ENGINE_NOT_ALLOWED');
}

/** What a chat's team can refuse: the team itself, the chat, a bot that is gone, or the send. */
function orchestraError(error: unknown): unknown {
  if (error instanceof ModelTeamError) return teamError(error);
  if (error instanceof BotStoreError && error.code === 'BOT_NOT_FOUND') return new NotFoundError();
  return error instanceof ThreadChoiceError ? choiceError(error) : sendError(error);
}

/**
 * What thread.send's refusals become over IPC, shared with routine.runNow: busy, a bot at its
 * budget, a room or routine at its cap (only schema-checked figures cross), an empty room.
 */
export function sendError(error: unknown): unknown {
  if (error instanceof ThreadNotFoundError) return new NotFoundError();
  if (error instanceof ThreadBusyError) return new BusyError();
  if (error instanceof BotBudgetReachedError) {
    const figures = botBudgetSchema.safeParse(error.figures);
    if (figures.success) return new BudgetReachedError(figures.data);
  }
  if (error instanceof SpendingCapReachedError) {
    const figures = spendingCapSchema.safeParse(error.figures);
    if (figures.success) return new CapReachedError(figures.data);
  }
  if (error instanceof RoomEmptyError) return new RoomRuleError('ROOM_EMPTY');
  if (error instanceof PlanError) return new ChatRuleError(error.code);
  return error;
}

/**
 * Routines (P5-B1): CRUD, run now, one-sentence schedule parsing and a schedule's preview (P5-F4). Changes are audited (name
 * only, never the prompt) and the scheduler looks again at once, so a new time is waited for.
 */
function routineHandlers(
  ctx: HandlerContext,
  notYet: (channel: string) => () => Promise<never>,
): Pick<
  IpcHandlers,
  | 'routine.list'
  | 'routine.get'
  | 'routine.create'
  | 'routine.update'
  | 'routine.delete'
  | 'routine.runNow'
  | 'routine.parseSchedule'
  | 'routine.previewSchedule'
  | 'routine.forecast'
> {
  const clock = ctx.scheduleClock ?? { now: () => new Date(), timeZone: systemTimeZone };
  /** The schedule, its echo and its next times from now, by the scheduler's own rules. */
  const reading = (schedule: Schedule, echo: string, now: number, timezone: string) => ({
    schedule,
    echo,
    nextRuns: upcomingRuns(schedule, { now, timezone }, SCHEDULE_PREVIEW_RUNS).map((at) => new Date(at).toISOString()),
  });
  const parseSchedule: IpcHandlers['routine.parseSchedule'] = async ({ text, timezone, workWeek }) => {
    const now = clock.now().getTime();
    const zone = timezone ?? clock.timeZone();
    const parsed = routineCall(() => parseScheduleText(text, { now, timezone: zone, ...(workWeek !== undefined && { workWeek }) }));
    return reading(parsed.schedule, parsed.echo, now, zone);
  };
  const previewSchedule: IpcHandlers['routine.previewSchedule'] = async ({ schedule: draft, timezone }) => {
    const zone = timezone ?? clock.timeZone();
    const schedule = routineCall(() => checkSchedule(draft));
    return reading(schedule, describeSchedule(schedule, zone), clock.now().getTime(), zone);
  };
  const forecaster = ctx.forecaster;
  // P5-B2: only the checked figures cross; a forecast of the wrong shape is an internal error.
  const forecast: IpcHandlers['routine.forecast'] = forecaster
    ? async ({ routineId }) => {
        const answer = forecaster.forecast(routineId);
        if (answer === null) throw new NotFoundError();
        return routineForecastSchema.parse(answer);
      }
    : notYet('routine.forecast');
  const routines = ctx.routines;
  if (!routines) {
    return {
      'routine.forecast': forecast,
      'routine.list': notYet('routine.list'),
      'routine.get': notYet('routine.get'),
      'routine.create': notYet('routine.create'),
      'routine.update': notYet('routine.update'),
      'routine.delete': notYet('routine.delete'),
      'routine.runNow': notYet('routine.runNow'),
      'routine.parseSchedule': parseSchedule,
      'routine.previewSchedule': previewSchedule,
    };
  }
  const audit = ctx.audit;
  const scheduler = ctx.scheduler;
  const rearm = (): void => {
    try {
      scheduler?.tick();
    } catch {
      // The scheduler looks again within a minute anyway.
    }
  };
  const target = (r: Routine) => ({ botId: r.botId, roomId: r.roomId });
  return {
    'routine.list': async () => ({ routines: routines.list().flatMap((r) => safeRoutine(r)) }),
    'routine.get': async ({ routineId }) => {
      const routine = routines.get(routineId);
      return routine ? oneRoutine(routine) : null;
    },
    'routine.create': async (input) => {
      const routine = oneRoutine(routineCall(() => routines.create(input)));
      audit?.record({ kind: 'routine_change', ...target(routine), summary: `created: ${routine.name}` });
      rearm();
      return routine;
    },
    'routine.update': async ({ routineId, ...patch }) => {
      const routine = oneRoutine(routineCall(() => routines.update(routineId, patch)));
      audit?.record({
        kind: 'routine_change',
        ...target(routine),
        summary: `updated: ${routine.name} (${Object.keys(patch).sort().join(', ')})`,
      });
      rearm();
      return routine;
    },
    'routine.delete': async ({ routineId }) => {
      const routine = routines.get(routineId);
      routineCall(() => routines.delete(routineId));
      audit?.record({ kind: 'routine_change', ...(routine && target(routine)), summary: `deleted: ${routine?.name ?? routineId}` });
      rearm();
      return { deleted: true };
    },
    'routine.runNow': scheduler
      ? async ({ routineId }) => routineCall(() => scheduler.runNow(routineId))
      : notYet('routine.runNow'),
    'routine.parseSchedule': parseSchedule,
    'routine.previewSchedule': previewSchedule,
    'routine.forecast': forecast,
  };
}

/**
 * A job as the renderer sees it (P11-F1), rebuilt field by field and checked; failure and proof
 * texts are cut to JOB_DETAIL_MAX. Null when the row has the wrong shape.
 */
export function toJobView(job: Job): JobView | null {
  const clip = (text: string | null): string | null => (text === null ? null : text.slice(0, JOB_DETAIL_MAX));
  const parsed = jobViewSchema.safeParse({
    id: job.id,
    threadId: job.threadId,
    goal: job.goal,
    status: job.status,
    budgetUsd: job.budgetUsd,
    block: job.block,
    items: job.items.map((i) => ({
      position: i.position,
      title: i.title,
      evidence: i.evidence,
      status: i.status,
      attempts: i.attempts,
      lastFailure: clip(i.lastFailure),
      proof: clip(i.proof),
      needs: [...i.needs],
      pays: i.pays,
      ...(i.waitSince !== null && i.status === 'open' && { waiting: true as const }),
      ...(i.parent !== null && { parent: i.parent }),
      ...(i.by !== null && { by: i.by }),
      ...(i.after !== undefined && { after: [...i.after] }),
      ...(i.parked !== undefined && { parked: { kind: i.parked.kind, text: i.parked.text.slice(0, 300) } }),
    })),
    spentUsd: job.spentUsd,
    spentEstimated: job.spentEstimated,
    usage: { ...job.usage },
    helpers: job.helpers.map((h) => ({
      title: h.title,
      status: h.status,
      threadId: h.threadId,
      costUsd: h.costUsd,
      ...(h.step !== null && { step: h.step }),
      depth: h.depth,
    })),
    ...(job.persist && { persist: true }),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  });
  return parsed.success ? parsed.data : null;
}

function oneJob(job: Job): JobView {
  const view = toJobView(job);
  if (!view) throw new Error('Job row has the wrong shape');
  return view;
}

/** Goal mode (P11-F1): start a job on a thread, read the thread's newest, answer it, stop it. */
function jobHandlers(
  jobs: JobsForIpc | undefined,
  inPlanMode: (threadId: string) => boolean,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'job.start' | 'job.get' | 'job.answer' | 'job.cancel'> {
  if (!jobs) {
    return {
      'job.start': notYet('job.start'),
      'job.get': notYet('job.get'),
      'job.answer': notYet('job.answer'),
      'job.cancel': notYet('job.cancel'),
    };
  }
  return {
    'job.start': async ({ threadId, goal, budgetUsd, persist, tries }) => {
      try {
        if (inPlanMode(threadId)) throw new ChatRuleError('PLAN_MODE_ON');
        return oneJob(jobs.start({ threadId, goal, budgetUsd: budgetUsd ?? null, ...(persist === true && { persist }), ...(tries !== undefined && { tries }) }));
      } catch (error) {
        if (error instanceof JobBusyError) throw new JobRuleError('JOB_OPEN');
        if (error instanceof ThreadNotFoundError) throw new NotFoundError();
        throw error;
      }
    },
    'job.get': async ({ threadId }) => {
      const job = jobs.latestFor(threadId);
      return job ? toJobView(job) : null;
    },
    'job.answer': async ({ jobId, text, budgetUsd, approve, position }) => ({
      answered: jobs.answer(jobId, text, {
        ...(budgetUsd !== undefined && { budgetUsd }),
        ...(approve !== undefined && { approve }),
        ...(position !== undefined && { position }),
      }),
    }),
    'job.cancel': async ({ jobId }) => ({ cancelled: jobs.cancel(jobId) }),
  };
}

/**
 * Agents (2026-12-19): a chat's helper limits. A missing chat, a room's chat or a helper's chat
 * (whose limits are its top chat's) cannot be set.
 */
function helpersHandlers(
  helpers: HelpersForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'thread.helpers' | 'thread.setHelpers'> {
  if (!helpers) return { 'thread.helpers': notYet('thread.helpers'), 'thread.setHelpers': notYet('thread.setHelpers') };
  return {
    'thread.helpers': async ({ threadId }) => {
      if (helpers.check(threadId) === 'NO_THREAD') throw new NotFoundError();
      return { ...helpers.limits(threadId) };
    },
    'thread.setHelpers': async ({ threadId, limits }) => {
      try {
        return { ...helpers.setLimits(threadId, limits) };
      } catch (error) {
        if (error instanceof DelegateError) throw new NotFoundError();
        throw error;
      }
    },
  };
}

/**
 * What the connection.* handlers may use (P6-B2). `connect` runs the whole sign-in in the
 * person's browser and keeps the tokens in the encrypted store; nothing it returns holds one.
 */
export interface ConnectionsForIpc {
  list(): readonly ConnectionInfo[];
  connect(input: { serverUrl: string; name: string }): Promise<ConnectionInfo>;
  revoke(id: string): boolean;
  revokeAll(): number;
}

/** A connection as the renderer sees it, rebuilt field by field and checked: nothing else can cross. */
export function toConnectionView(info: ConnectionInfo): ConnectionView | null {
  const parsed = connectionViewSchema.safeParse({
    id: info.id,
    name: info.name,
    serverUrl: info.serverUrl,
    status: info.status,
    scope: info.scope,
    expiresAt: info.expiresAt,
    connectedAt: info.connectedAt,
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Why a sign-in did not finish, as a code the renderer can show. The error's own text never
 * crosses: it may quote a server's answer.
 */
export function connectionFailure(error: unknown): Error {
  if (error instanceof ConnectionStoreError) {
    return error.code === 'UNAVAILABLE' ? new SecretUnavailableError() : new Error(`Connection store failed: ${error.code}`);
  }
  if (error instanceof McpError) {
    switch (error.code) {
      case 'AUTH_REQUIRED':
      case 'ABORTED':
        return new ConnectionRuleError('CONNECT_DENIED');
      case 'TIMEOUT':
        return new ConnectionRuleError('CONNECT_TIMEOUT');
      case 'PROTOCOL':
        return new ConnectionRuleError('CONNECT_UNSUPPORTED');
      default:
        return new ConnectionRuleError('CONNECT_FAILED');
    }
  }
  if (error instanceof ConnectionRuleError || error instanceof SecretUnavailableError || error instanceof GmailClientRuleError) return error;
  return new ConnectionRuleError('CONNECT_FAILED');
}

function connectionHandlers(
  connections: ConnectionsForIpc | undefined,
  audit: AuditForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'connection.list' | 'connection.connect' | 'connection.revoke' | 'connection.revokeAll'> {
  if (!connections) {
    return {
      'connection.list': notYet('connection.list'),
      'connection.connect': notYet('connection.connect'),
      'connection.revoke': notYet('connection.revoke'),
      'connection.revokeAll': notYet('connection.revokeAll'),
    };
  }
  return {
    'connection.list': async () => ({ connections: connections.list().flatMap((c) => toConnectionView(c) ?? []) }),
    'connection.connect': async ({ serverUrl, name }) => {
      let info: ConnectionInfo;
      try {
        info = await connections.connect({ serverUrl, name });
      } catch (error) {
        throw connectionFailure(error);
      }
      const view = toConnectionView(info);
      if (!view) throw new Error('Connection row has the wrong shape');
      // The audit log has no connection kind yet: a kept sign-in is a stored secret, by name only.
      audit?.record({ kind: 'secret_put', summary: `${view.name} sign-in` });
      return view;
    },
    'connection.revoke': async ({ id }) => {
      const name = connections.list().find((c) => c.id === id)?.name;
      const revoked = connections.revoke(id);
      if (revoked) audit?.record({ kind: 'secret_delete', summary: `${name ?? 'connector'} sign-in` });
      return { revoked };
    },
    'connection.revokeAll': async () => {
      const revoked = connections.revokeAll();
      if (revoked > 0) audit?.record({ kind: 'secret_delete', summary: `every connector sign-in (${revoked})` });
      return { revoked };
    },
  };
}

export interface CatalogueStatusForIpc {
  readonly count: number;
  readonly syncedAt: string | null;
  readonly fullAt: string | null;
}

export interface CatalogueForIpc {
  search(input: { query?: string | undefined; offset?: number | undefined; limit?: number | undefined }): {
    readonly entries: readonly unknown[];
    readonly total: number;
    readonly status: CatalogueStatusForIpc;
  };
  refresh(): Promise<CatalogueStatusForIpc>;
}

/** The phone push settings and the test push (P11-B2); main's Phone fits it. */
export interface PhoneForIpc {
  get(): PhoneSettings;
  set(choice: { enabled: boolean; server: string; showGoal: boolean; newTopic?: boolean }): PhoneSettings;
  /** Rejects with an error whose `code` is a PhoneErrorCode. */
  test(): Promise<void>;
}

const pickPhone = (s: PhoneSettings): PhoneSettings => ({ enabled: s.enabled, server: s.server, topic: s.topic, showGoal: s.showGoal });

function phoneHandlers(
  phone: PhoneForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'phone.get' | 'phone.set' | 'phone.test'> {
  if (!phone) return { 'phone.get': notYet('phone.get'), 'phone.set': notYet('phone.set'), 'phone.test': notYet('phone.test') };
  return {
    'phone.get': async () => pickPhone(phone.get()),
    'phone.set': async ({ enabled, server, showGoal, newTopic }) =>
      pickPhone(phone.set({ enabled, server, showGoal, ...(newTopic === undefined ? {} : { newTopic }) })),
    'phone.test': async () => {
      try {
        await phone.test();
      } catch (error) {
        const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
        throw new PhoneRuleError(code === 'PHONE_REFUSED' || code === 'PHONE_TIMEOUT' ? code : 'PHONE_UNREACHABLE');
      }
      return { sent: true as const };
    },
  };
}

/** Devin (owner, 2026-12-17): main's DevinAccount fits it. No answer ever carries the token. */
type AccountChannels =
  | 'accounts.list'
  | 'accounts.add'
  | 'accounts.update'
  | 'accounts.remove'
  | 'accounts.reorder'
  | 'accounts.setSettings'
  | 'accounts.signIn'
  | 'accounts.checkSignIn'
  | 'accounts.chat'
  | 'accounts.answerSwitch'
  | 'accounts.openHandover';

/** Accounts and handover (owner, 2026-12-17). An unknown account or bot is NOT_FOUND. */
function accountHandlers(
  accounts: AccountsForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, AccountChannels> {
  if (!accounts) {
    return {
      'accounts.list': notYet('accounts.list'),
      'accounts.add': notYet('accounts.add'),
      'accounts.update': notYet('accounts.update'),
      'accounts.remove': notYet('accounts.remove'),
      'accounts.reorder': notYet('accounts.reorder'),
      'accounts.setSettings': notYet('accounts.setSettings'),
      'accounts.signIn': notYet('accounts.signIn'),
      'accounts.checkSignIn': notYet('accounts.checkSignIn'),
      'accounts.chat': notYet('accounts.chat'),
      'accounts.answerSwitch': notYet('accounts.answerSwitch'),
      'accounts.openHandover': notYet('accounts.openHandover'),
    };
  }
  const found = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof AccountNotFound) throw new NotFoundError();
      throw error;
    }
  };
  return {
    'accounts.list': ({ botId }) => found(() => accounts.list(botId)),
    'accounts.add': ({ kind, engine, label, planName, ownProfile }) =>
      found(() => accounts.add({ kind, engine, label, ...(planName !== undefined && { planName }), ...(ownProfile !== undefined && { ownProfile }) })),
    'accounts.update': ({ accountId, label, planName, limitPercent, capUsd, capTokens }) =>
      found(() =>
        accounts.update({
          accountId,
          ...(label !== undefined && { label }),
          ...(planName !== undefined && { planName }),
          ...(limitPercent !== undefined && { limitPercent }),
          ...(capUsd !== undefined && { capUsd }),
          ...(capTokens !== undefined && { capTokens }),
        }),
      ),
    'accounts.remove': ({ accountId }) => found(() => accounts.remove(accountId)),
    'accounts.reorder': ({ accountIds, botId }) =>
      found(() => {
        accounts.reorder(accountIds, botId);
        return { ok: true as const };
      }),
    'accounts.setSettings': ({ askBeforeSwitch, sameCompany }) =>
      found(() => accounts.setSettings({ ...(askBeforeSwitch !== undefined && { askBeforeSwitch }), ...(sameCompany !== undefined && { sameCompany }) })),
    'accounts.signIn': ({ accountId }) => found(() => accounts.signIn(accountId)),
    'accounts.checkSignIn': ({ accountId }) => found(() => accounts.checkSignIn(accountId)),
    'accounts.chat': ({ threadId }) => found(() => accounts.chat(threadId)),
    'accounts.answerSwitch': ({ threadId, switchNow }) => found(() => accounts.answerSwitch(threadId, switchNow)),
    'accounts.openHandover': ({ threadId }) => found(() => accounts.openHandover(threadId)),
  };
}

function devinHandlers(
  devin: DevinAccountForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'devin.get' | 'devin.pasteKey' | 'devin.forget' | 'devin.check'> {
  if (!devin) {
    return {
      'devin.get': notYet('devin.get'),
      'devin.pasteKey': notYet('devin.pasteKey'),
      'devin.forget': notYet('devin.forget'),
      'devin.check': notYet('devin.check'),
    };
  }
  return {
    'devin.get': async () => devin.get(),
    'devin.pasteKey': async () => devin.pasteKey(),
    'devin.forget': async () => devin.forget(),
    'devin.check': async () => devin.check(),
  };
}

/** Model APIs (P3-F1): main's ApiProviders fits it. No answer ever carries a key. */
function apiProviderHandlers(
  providers: ApiProvidersForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'apiProviders.get' | 'apiProviders.pasteKey' | 'apiProviders.forget' | 'apiProviders.setModel' | 'apiProviders.check'> {
  if (!providers) {
    return {
      'apiProviders.get': notYet('apiProviders.get'),
      'apiProviders.pasteKey': notYet('apiProviders.pasteKey'),
      'apiProviders.forget': notYet('apiProviders.forget'),
      'apiProviders.setModel': notYet('apiProviders.setModel'),
      'apiProviders.check': notYet('apiProviders.check'),
    };
  }
  return {
    'apiProviders.get': async () => providers.get(),
    'apiProviders.pasteKey': async ({ id }) => providers.pasteKey(id),
    'apiProviders.forget': async ({ id }) => providers.forget(id),
    'apiProviders.setModel': async ({ id, model }) => providers.setModel(id, model),
    'apiProviders.check': async ({ id }) => providers.check(id),
  };
}

/**
 * Gmail with the person's own Google client (P6-B5). No answer carries the client secret or a
 * token; a sign-in that did not finish answers connection.connect's CONNECT_* codes.
 */
/**
 * GitHub with the person's own OAuth app (P6-B3). No answer carries a token; connect answers once
 * the code is out and the wait goes on in main.
 */
function githubClientHandlers(
  github: GithubClientForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'githubClient.get' | 'githubClient.setClientId' | 'githubClient.connect' | 'githubClient.cancel' | 'githubClient.revoke'> {
  if (!github) {
    return {
      'githubClient.get': notYet('githubClient.get'),
      'githubClient.setClientId': notYet('githubClient.setClientId'),
      'githubClient.connect': notYet('githubClient.connect'),
      'githubClient.cancel': notYet('githubClient.cancel'),
      'githubClient.revoke': notYet('githubClient.revoke'),
    };
  }
  return {
    'githubClient.get': async () => github.get(),
    'githubClient.setClientId': async ({ clientId }) => github.setClientId(clientId),
    'githubClient.connect': async () => {
      try {
        return await github.connect();
      } catch (error) {
        throw githubFailure(error);
      }
    },
    'githubClient.cancel': async () => github.cancel(),
    'githubClient.revoke': async () => github.revoke(),
  };
}

function gmailClientHandlers(
  gmail: GmailClientForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<
  IpcHandlers,
  'gmailClient.get' | 'gmailClient.setClientId' | 'gmailClient.pasteSecret' | 'gmailClient.connect' | 'gmailClient.revoke' | 'gmailClient.forget'
> {
  if (!gmail) {
    return {
      'gmailClient.get': notYet('gmailClient.get'),
      'gmailClient.setClientId': notYet('gmailClient.setClientId'),
      'gmailClient.pasteSecret': notYet('gmailClient.pasteSecret'),
      'gmailClient.connect': notYet('gmailClient.connect'),
      'gmailClient.revoke': notYet('gmailClient.revoke'),
      'gmailClient.forget': notYet('gmailClient.forget'),
    };
  }
  return {
    'gmailClient.get': async () => gmail.get(),
    'gmailClient.setClientId': async ({ clientId }) => gmail.setClientId(clientId),
    'gmailClient.pasteSecret': async () => gmail.pasteSecret(),
    'gmailClient.connect': async ({ app }) => {
      try {
        return await gmail.connect(app);
      } catch (error) {
        throw connectionFailure(error);
      }
    },
    'gmailClient.revoke': async ({ app }) => gmail.revoke(app),
    'gmailClient.forget': async () => gmail.forget(),
  };
}

/** Slack's MCP server with the person's own app (P6-B3). No answer ever carries a token. */
function slackClientHandlers(
  slack: SlackClientForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'slackClient.get' | 'slackClient.setClientId' | 'slackClient.connect' | 'slackClient.revoke'> {
  if (!slack) {
    return {
      'slackClient.get': notYet('slackClient.get'),
      'slackClient.setClientId': notYet('slackClient.setClientId'),
      'slackClient.connect': notYet('slackClient.connect'),
      'slackClient.revoke': notYet('slackClient.revoke'),
    };
  }
  return {
    'slackClient.get': async () => slack.get(),
    'slackClient.setClientId': async ({ clientId }) => slack.setClientId(clientId),
    'slackClient.connect': async () => slack.connect(),
    'slackClient.revoke': async () => slack.revoke(),
  };
}

/** Bots in Slack (P12-I1): main's Slack fits it. No answer ever carries a token. */
function slackHandlers(
  slack: SlackForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'slack.get' | 'slack.set' | 'slack.pasteToken' | 'slack.forget'> {
  if (!slack) {
    return {
      'slack.get': notYet('slack.get'),
      'slack.set': notYet('slack.set'),
      'slack.pasteToken': notYet('slack.pasteToken'),
      'slack.forget': notYet('slack.forget'),
    };
  }
  return {
    'slack.get': async () => slack.get(),
    'slack.set': async ({ enabled, ownerId, botId }) => slack.set({ enabled, ownerId, botId }),
    'slack.pasteToken': async ({ kind }) => slack.pasteToken(kind),
    'slack.forget': async () => slack.forget(),
  };
}

type LocalMcpHandlerChannel =
  | 'localMcp.list'
  | 'localMcp.preview'
  | 'localMcp.add'
  | 'localMcp.setEnabled'
  | 'localMcp.remove'
  | 'localMcp.pasteEnv'
  | 'localMcp.check';

/**
 * Local MCP servers: main's LocalMcp fits it. Every answer is a view with names only: a variable's
 * value never comes back, and adding takes only a confirmed preview's id.
 */
function localMcpHandlers(
  local: LocalMcpForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, LocalMcpHandlerChannel> {
  if (!local) {
    return {
      'localMcp.list': notYet('localMcp.list'),
      'localMcp.preview': notYet('localMcp.preview'),
      'localMcp.add': notYet('localMcp.add'),
      'localMcp.setEnabled': notYet('localMcp.setEnabled'),
      'localMcp.remove': notYet('localMcp.remove'),
      'localMcp.pasteEnv': notYet('localMcp.pasteEnv'),
      'localMcp.check': notYet('localMcp.check'),
    };
  }
  return {
    'localMcp.list': async () => ({ servers: local.list() }),
    'localMcp.preview': async ({ name, command, args, envNames, cwd }) => local.preview({ name, command, args, envNames, cwd }),
    'localMcp.add': async ({ confirmId }) => local.add(confirmId),
    'localMcp.setEnabled': async ({ id, enabled }) => local.setEnabled(id, enabled),
    'localMcp.remove': async ({ id }) => local.remove(id),
    'localMcp.pasteEnv': async ({ id, name }) => local.pasteEnv(id, name),
    'localMcp.check': async ({ id }) => local.check(id),
  };
}

/** Core MeetingStore fits it. */
export type MeetingsForIpc = Pick<MeetingStore, 'series' | 'state' | 'meetings' | 'summary' | 'forgetMeeting' | 'forgetSeries'>;

type MeetingHandlerChannel = 'meetings.series' | 'meetings.get' | 'meetings.summary' | 'meetings.forget' | 'meetings.forgetSeries';

/** Meetings the bots recorded (P12-J3/J4). An unknown series reads as empty; an unknown meeting is NOT_FOUND. */
function meetingHandlers(
  meetings: MeetingsForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, MeetingHandlerChannel> {
  if (!meetings) {
    return {
      'meetings.series': notYet('meetings.series'),
      'meetings.get': notYet('meetings.get'),
      'meetings.summary': notYet('meetings.summary'),
      'meetings.forget': notYet('meetings.forget'),
      'meetings.forgetSeries': notYet('meetings.forgetSeries'),
    };
  }
  return {
    'meetings.series': async () => ({ series: meetings.series() }),
    'meetings.get': async ({ series }) => {
      const state = meetings.state(series);
      return {
        series: state?.series ?? series,
        decisions: [...(state?.decisions ?? [])],
        openActions: [...(state?.openActions ?? [])],
        meetings: meetings.meetings(series),
      };
    },
    'meetings.summary': async ({ id }) => {
      const found = meetings.summary(id);
      if (found === null) throw new NotFoundError();
      return { id, ...found };
    },
    'meetings.forget': async ({ id }) => {
      if (!meetings.forgetMeeting(id)) throw new NotFoundError();
      return { forgotten: true as const };
    },
    'meetings.forgetSeries': async ({ series }) => ({ forgotten: meetings.forgetSeries(series) }),
  };
}

/** Core TrophyStore fits it. */
export type TrophiesForIpc = Pick<TrophyStore, 'state' | 'markSeen' | 'equip'> & Partial<Pick<TrophyStore, 'noteRecordedSkillSaved'>>;

/**
 * Trophies and the season pass (2026-12-17): read (which lights what was newly earned), mark
 * seen, and wear an owned cosmetic. A reward not owned, of another kind, or for a bot that is
 * gone answers NOT_FOUND.
 */
function trophyHandlers(
  trophies: TrophiesForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'trophies.get' | 'trophies.seen' | 'trophies.equip'> {
  if (!trophies) {
    return { 'trophies.get': notYet('trophies.get'), 'trophies.seen': notYet('trophies.seen'), 'trophies.equip': notYet('trophies.equip') };
  }
  return {
    'trophies.get': async () => trophies.state(),
    'trophies.seen': async ({ ids }) => ({ seen: trophies.markSeen(ids) }),
    'trophies.equip': async (request) => {
      try {
        return { equipped: trophies.equip(request) };
      } catch (error) {
        if (error instanceof TrophyError) throw new NotFoundError();
        throw error;
      }
    },
  };
}

/** Messaging gateway v1: Telegram (P8-B6). No answer ever carries the token or a chat id. */
function telegramHandlers(
  telegram: TelegramForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<
  IpcHandlers,
  'telegram.get' | 'telegram.set' | 'telegram.pasteToken' | 'telegram.pair' | 'telegram.unpair' | 'telegram.forget'
> {
  if (!telegram) {
    return {
      'telegram.get': notYet('telegram.get'),
      'telegram.set': notYet('telegram.set'),
      'telegram.pasteToken': notYet('telegram.pasteToken'),
      'telegram.pair': notYet('telegram.pair'),
      'telegram.unpair': notYet('telegram.unpair'),
      'telegram.forget': notYet('telegram.forget'),
    };
  }
  return {
    'telegram.get': async () => telegram.get(),
    'telegram.set': async ({ enabled, route }) => telegram.set({ enabled, route }),
    'telegram.pasteToken': async () => telegram.pasteToken(),
    'telegram.pair': async () => telegram.pair(),
    'telegram.unpair': async () => telegram.unpair(),
    'telegram.forget': async () => telegram.forget(),
  };
}

/** Majarra on the person's own server (P10-B5). No answer carries a device key, pairing code or API key. */
function ownServerHandlers(
  ownServer: OwnServerForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'ownServer.get' | 'ownServer.pastePairing' | 'ownServer.sendKey' | 'ownServer.removeKey' | 'ownServer.pushRoutine' | 'ownServer.removeRoutine' | 'ownServer.runRoutine' | 'ownServer.forget'> {
  if (!ownServer) {
    return {
      'ownServer.get': notYet('ownServer.get'),
      'ownServer.pastePairing': notYet('ownServer.pastePairing'),
      'ownServer.sendKey': notYet('ownServer.sendKey'),
      'ownServer.removeKey': notYet('ownServer.removeKey'),
      'ownServer.pushRoutine': notYet('ownServer.pushRoutine'),
      'ownServer.removeRoutine': notYet('ownServer.removeRoutine'),
      'ownServer.runRoutine': notYet('ownServer.runRoutine'),
      'ownServer.forget': notYet('ownServer.forget'),
    };
  }
  return {
    'ownServer.get': async () => ownServer.get(),
    'ownServer.pastePairing': async () => ownServer.pastePairing(),
    'ownServer.sendKey': async ({ engine }) => ownServer.sendKey(engine),
    'ownServer.removeKey': async ({ engine }) => ownServer.removeKey(engine),
    'ownServer.pushRoutine': async ({ routineId }) => ownServer.pushRoutine(routineId),
    'ownServer.removeRoutine': async ({ id }) => ownServer.removeRoutine(id),
    'ownServer.runRoutine': async ({ id }) => ownServer.runRoutine(id),
    'ownServer.forget': async () => ownServer.forget(),
  };
}

/** The ask bar's hotkey and the bar's own close and submit (P12-B1); main's AskBar fits it. */
export interface AskBarForIpc {
  state(): AskBarState;
  set(choice: { enabled: boolean; accelerator: string; point?: boolean; pointApps?: readonly string[] }): AskBarState;
  /** P12-F1: what the bar read as it opened, or null. */
  item(): AskBarItem | null;
  close(): void;
  /** False when Majarra's window could not take the draft. */
  submit(text: string, withItem?: boolean): boolean;
  /** P12-B4: start a chat answered in the bar; null when no chat can start here. */
  ask(
    text: string,
    withItem?: boolean,
    botId?: string | null,
    job?: boolean,
    factCheck?: boolean,
    files?: UntrustedContext | null,
  ): AskBarStarted | null;
  /** P12-O3b: main's file dialog over the bar; null when there is none here. */
  attach?(): Promise<AttachPickResponse | null>;
  /** P12-B4: show a chat the bar started in Majarra's window; false otherwise. */
  openThread(threadId: string): boolean;
}

const pickAskBar = (s: AskBarState): AskBarState => ({
  enabled: s.enabled,
  accelerator: s.accelerator,
  registered: s.registered,
  problem: s.problem,
  offer: s.offer,
  point: s.point,
  pointApps: [...s.pointApps],
});

/** Only the item's own fields cross to the bar. */
const pickAskBarItem = (i: AskBarItem | null): AskBarItem | null =>
  i === null ? null : { exe: i.exe, title: i.title, kind: i.kind, name: i.name, text: i.text };

function askBarHandlers(
  askBar: AskBarForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
  attachments: HandlerContext['attachments'],
): Pick<IpcHandlers, 'askBar.get' | 'askBar.set' | 'askBar.item' | 'askBar.close' | 'askBar.submit' | 'askBar.ask' | 'askBar.attach' | 'askBar.open'> {
  if (!askBar) {
    return {
      'askBar.get': notYet('askBar.get'),
      'askBar.set': notYet('askBar.set'),
      'askBar.item': notYet('askBar.item'),
      'askBar.close': notYet('askBar.close'),
      'askBar.submit': notYet('askBar.submit'),
      'askBar.ask': notYet('askBar.ask'),
      'askBar.attach': notYet('askBar.attach'),
      'askBar.open': notYet('askBar.open'),
    };
  }
  return {
    'askBar.get': async () => pickAskBar(askBar.state()),
    'askBar.set': async ({ enabled, accelerator, point, pointApps }) =>
      pickAskBar(
        askBar.set({ enabled, accelerator, ...(point !== undefined && { point }), ...(pointApps !== undefined && { pointApps }) }),
      ),
    'askBar.item': async () => ({ item: pickAskBarItem(askBar.item()) }),
    'askBar.close': async () => {
      askBar.close();
      return { closed: true as const };
    },
    'askBar.submit': async ({ text, withItem }) => {
      // No Majarra window to take the draft: an INTERNAL error, so the bar keeps the text.
      if (!askBar.submit(text, withItem ?? true)) throw new Error('No window took the draft');
      return { sent: true as const };
    },
    // P12-B4: the answer streams on run.event like any chat's; busy, budget and cap answer as thread.send does.
    'askBar.ask': async ({ text, withItem, botId, job, factCheck, attachments: ids }) => {
      // P12-O3b: files from askBar.attach go as outside text; ids no longer kept are NOT_FOUND.
      let files: UntrustedContext | null = null;
      if (ids) {
        if (!attachments) throw new NotImplementedError('askBar.ask');
        try {
          files = attachments.read(ids);
        } catch (error) {
          if (error instanceof AttachmentNotFoundError) throw new NotFoundError();
          throw error;
        }
      }
      let started: AskBarStarted | null;
      try {
        started = askBar.ask(text, withItem ?? true, botId ?? null, job ?? false, factCheck ?? false, files);
      } catch (error) {
        // P12-B4b: a bot archived since the bar listed it.
        if (error instanceof BotStoreError && error.code === 'BOT_NOT_FOUND') throw new NotFoundError();
        throw sendError(error);
      }
      if (!started) throw new NotImplementedError('askBar.ask');
      // Sent: the files are forgotten. A refused question keeps them for the next try.
      if (ids) attachments?.forget(ids);
      return 'runId' in started ? { threadId: started.threadId, runId: started.runId } : { threadId: started.threadId, jobId: started.jobId };
    },
    'askBar.attach': async () => {
      const picked = askBar.attach ? await askBar.attach() : null;
      if (!picked) throw new NotImplementedError('askBar.attach');
      return picked;
    },
    'askBar.open': async ({ threadId }) => {
      // Not a chat the bar started, or no window: NOT_FOUND, and the bar stays as it is.
      if (!askBar.openThread(threadId)) throw new NotFoundError();
      return { opened: true as const };
    },
  };
}

/**
 * Majarra's own browser, one per bot (P11-B9); main's BotBrowsers fits it. A null bot is the shared
 * browser of chats with no bot.
 */
export interface BrowserForIpc {
  state(botId: string | null): BrowserState;
  takeControl(botId: string | null): BrowserState;
  handBack(botId: string | null): BrowserState;
  close(botId: string | null): Promise<BrowserState>;
  place(botId: string | null, place: { visible: boolean; x: number; y: number; width: number; height: number }): boolean;
  act(
    botId: string | null,
    action: BrowserAction,
    input: { url?: string; tabId?: number },
  ): Promise<{ done: boolean; problem: BrowserActProblem | null; view: BrowserState }>;
  clear(botId: string | null): Promise<BrowserState>;
  /** A deleted bot's browser goes with it. */
  forgetBot(botId: string): Promise<void>;
}

/** bot.delete, then the bot's browser is cleared. A failed clear never fails the delete. */
function forgettingBrowser(del: IpcHandlers['bot.delete'], browser: BrowserForIpc): IpcHandlers['bot.delete'] {
  return async (input) => {
    const result = await del(input);
    await browser.forgetBot(input.botId).catch(() => undefined);
    return result;
  };
}

/** The composer's main side: a chat's apps, the file viewer, a bot's sandboxed HTML visual. */
export interface ComposerForIpc {
  chatTools: ChatToolsForIpc;
  fileView: Pick<FileViewService, 'openAttachment' | 'openNamed' | 'openKept' | 'pick' | 'save'>;
  /** Keep a bot's HTML visual; answers its frame address. */
  frame: (html: string) => string;
}

type ComposerIpcChannel = 'chatTools.get' | 'chatTools.set' | 'fileView.open' | 'fileView.save' | 'viz.frame';

function composerHandlers(
  composer: ComposerForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, ComposerIpcChannel> {
  if (!composer) {
    return {
      'chatTools.get': notYet('chatTools.get'),
      'chatTools.set': notYet('chatTools.set'),
      'fileView.open': notYet('fileView.open'),
      'fileView.save': notYet('fileView.save'),
      'viz.frame': notYet('viz.frame'),
    };
  }
  return {
    'chatTools.get': async ({ threadId }) => composer.chatTools.get(threadId),
    'chatTools.set': async ({ threadId, off }) => composer.chatTools.set(threadId, off),
    'fileView.open': async (request) => {
      if ('attachmentId' in request) return composer.fileView.openAttachment(request.attachmentId);
      if ('pick' in request) return composer.fileView.pick();
      if ('libraryId' in request || 'root' in request) return composer.fileView.openKept(request);
      return composer.fileView.openNamed(request.threadId, request.path);
    },
    'fileView.save': async ({ token, text }) => composer.fileView.save(token, text),
    'viz.frame': async ({ html }) => ({ url: composer.frame(html) }),
  };
}

type BrowserIpcChannel =
  | 'browser.get'
  | 'browser.takeControl'
  | 'browser.handBack'
  | 'browser.close'
  | 'browser.place'
  | 'browser.act'
  | 'browser.clear';

function browserHandlers(
  browser: BrowserForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, BrowserIpcChannel> {
  if (!browser) {
    return {
      'browser.get': notYet('browser.get'),
      'browser.takeControl': notYet('browser.takeControl'),
      'browser.handBack': notYet('browser.handBack'),
      'browser.close': notYet('browser.close'),
      'browser.place': notYet('browser.place'),
      'browser.act': notYet('browser.act'),
      'browser.clear': notYet('browser.clear'),
    };
  }
  const bot = (input: { botId?: string | null | undefined }): string | null => input.botId ?? null;
  return {
    'browser.get': async (input) => browser.state(bot(input)),
    'browser.takeControl': async (input) => browser.takeControl(bot(input)),
    'browser.handBack': async (input) => browser.handBack(bot(input)),
    'browser.close': async (input) => browser.close(bot(input)),
    'browser.place': async ({ visible, x, y, width, height, ...input }) => ({
      placed: browser.place(bot(input), { visible, x, y, width, height }),
    }),
    'browser.act': async ({ action, url, tabId, ...input }) =>
      browser.act(bot(input), action, { ...(url !== undefined && { url }), ...(tabId !== undefined && { tabId }) }),
    'browser.clear': async (input) => browser.clear(bot(input)),
  };
}

/** Control of the PC for the window (P11-B10): main's PcControl and BotPcApps behind it. */
export interface PcForIpc {
  state(): PcState;
  /** The bot's allowed program files; throws BotStoreError for an unknown or archived bot. */
  apps(botId: string): string[];
  setApps(botId: string, apps: readonly string[]): string[];
  /** False when the bot has no app allowed (control stays off). */
  start(botId: string): boolean;
  stop(botId?: string): void;
}

function pcHandlers(
  pc: PcForIpc | undefined,
  audit: AuditForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'pc.get' | 'pc.apps' | 'pc.setApps' | 'pc.start' | 'pc.stop'> {
  if (!pc) {
    return {
      'pc.get': notYet('pc.get'),
      'pc.apps': notYet('pc.apps'),
      'pc.setApps': notYet('pc.setApps'),
      'pc.start': notYet('pc.start'),
      'pc.stop': notYet('pc.stop'),
    };
  }
  return {
    'pc.get': async () => pc.state(),
    'pc.apps': async ({ botId }) => ({ botId, apps: botCall(() => pc.apps(botId)) }),
    'pc.setApps': async ({ botId, apps }) => {
      const kept = botCall(() => pc.setApps(botId, apps));
      audit?.record({ kind: 'bot_change', botId, summary: kept.length === 0 ? 'PC apps: none' : `PC apps: ${kept.join(', ')}` });
      return { botId, apps: kept };
    },
    'pc.start': async ({ botId }) => {
      if (botCall(() => pc.start(botId))) audit?.record({ kind: 'bot_change', botId, summary: 'PC control started' });
      return pc.state();
    },
    'pc.stop': async ({ botId }) => {
      const before = pc.state().active;
      pc.stop(botId);
      for (const id of before.filter((b) => botId === undefined || b === botId)) {
        audit?.record({ kind: 'bot_change', botId: id, summary: 'PC control stopped' });
      }
      return pc.state();
    },
  };
}

const statusView = (s: CatalogueStatusForIpc) => ({ count: s.count, syncedAt: s.syncedAt, fullAt: s.fullAt });

function catalogueHandlers(
  catalogue: CatalogueForIpc | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, 'catalogue.search' | 'catalogue.refresh'> {
  if (!catalogue) return { 'catalogue.search': notYet('catalogue.search'), 'catalogue.refresh': notYet('catalogue.refresh') };
  return {
    'catalogue.search': async (input) => {
      const found = catalogue.search(input);
      // Only fields the schema knows cross; an entry that does not fit it is left out.
      const entries = found.entries.flatMap((e): CatalogueEntryView[] => {
        const parsed = catalogueEntryViewSchema.safeParse(pickEntry(e));
        return parsed.success ? [parsed.data] : [];
      });
      return { entries, total: found.total, status: statusView(found.status) };
    },
    'catalogue.refresh': async () => {
      try {
        return statusView(await catalogue.refresh());
      } catch {
        // CatalogueError codes (offline, slow, too large, bad answer) and anything else from below.
        throw new CatalogueRuleError('CATALOGUE_UNAVAILABLE');
      }
    },
  };
}

function pickEntry(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  const e = raw as Record<string, unknown>;
  return { id: e.id, title: e.title, description: e.description, url: e.url, tier: e.tier, category: e.category, websiteUrl: e.websiteUrl, ownDomain: e.ownDomain };
}

/** Only state and version cross to the renderer, whatever the detector returned. */
function safeDetectResult(raw: EngineDetectResult): EngineDetectResult {
  const parsed = engineDetectSchema.safeParse({ state: raw.state, version: raw.version });
  return parsed.success ? parsed.data : { state: 'not_installed' };
}

/** Only the card fields cross to the renderer (P1-B9); an entry of the wrong shape is dropped. */
function safePendingApprovals(raw: readonly PendingApproval[]): PendingApproval[] {
  return raw.flatMap(({ approvalId, runId, toolCallId, tool, summary, risk, threadId, roleLabel }) => {
    const parsed = pendingApprovalSchema.safeParse({ approvalId, runId, toolCallId, tool, summary, risk, threadId, roleLabel });
    return parsed.success ? [parsed.data] : [];
  });
}

/** v0 handlers: app.ping always works; thread.* are backed by the local database when one is given. */
export function createDefaultHandlers(ctx: HandlerContext): IpcHandlers {
  const notYet = (channel: string) => async (): Promise<never> => {
    throw new NotImplementedError(channel);
  };
  const ping: IpcHandlers['app.ping'] = async ({ nonce }) => ({
    pong: true,
    nonce: nonce ?? null,
    version: ctx.appVersion,
  });

  const detectEngine = ctx.detectEngine;
  const detect: IpcHandlers['engine.detect'] = detectEngine
    ? async () => {
        try {
          return safeDetectResult(await detectEngine());
        } catch {
          return { state: 'not_installed' };
        }
      }
    : notYet('engine.detect');

  // P3-B6: engine ids only, each known and once; a failure to look reads as nothing found.
  const installedEngines = ctx.installedEngines;
  const installed: IpcHandlers['engine.installed'] = async () => {
    let found: readonly string[];
    try {
      found = installedEngines?.() ?? [];
    } catch {
      found = [];
    }
    const known: readonly string[] = BOT_ENGINES;
    const engines = [...new Set(found)].filter((e): e is BotEngine => known.includes(e));
    const parsed = engineInstalledResponseSchema.safeParse({ engines });
    return parsed.success ? parsed.data : { engines: [] };
  };

  const yesRulesSettings = ctx.yesRules;
  const getYesRules: IpcHandlers['settings.getYesRules'] = yesRulesSettings
    ? async () => yesRulesSettings.get()
    : notYet('settings.getYesRules');
  const setYesRules: IpcHandlers['settings.setYesRules'] = yesRulesSettings
    ? async (rules) => yesRulesSettings.set(rules)
    : notYet('settings.setYesRules');
  const autoReviewSettings = ctx.autoReview;
  const getAutoReview: IpcHandlers['settings.getAutoReview'] = autoReviewSettings
    ? async () => autoReviewSettings.get()
    : notYet('settings.getAutoReview');
  const setAutoReview: IpcHandlers['settings.setAutoReview'] = autoReviewSettings
    ? async (setting) => autoReviewSettings.set(setting)
    : notYet('settings.setAutoReview');
  const allowRuleStore = ctx.allowRules;
  const listAllowRules: IpcHandlers['settings.listAllowRules'] = allowRuleStore
    ? async () => ({ rules: allowRuleStore.list().map((r) => ({ ...r, scope: { ...r.scope } })) })
    : notYet('settings.listAllowRules');
  const removeAllowRule: IpcHandlers['settings.removeAllowRule'] = allowRuleStore
    ? async ({ id }) => ({ removed: allowRuleStore.remove(id) })
    : notYet('settings.removeAllowRule');
  const addAskRule: IpcHandlers['settings.addAskRule'] = allowRuleStore
    ? async ({ botId, scope }) => {
        const rule = allowRuleStore.add(botId, scope, 'ask');
        return { rule: rule === 'full' ? null : rule };
      }
    : notYet('settings.addAskRule');
  const onboardingSettings = ctx.onboarding;
  const getOnboarding: IpcHandlers['settings.getOnboarding'] = onboardingSettings
    ? async () => onboardingSettings.get()
    : notYet('settings.getOnboarding');
  const setOnboarding: IpcHandlers['settings.setOnboarding'] = onboardingSettings
    ? async ({ done, step }) => onboardingSettings.set({ done, step })
    : notYet('settings.setOnboarding');
  const botToBotSettings = ctx.botToBot;
  const getBotToBot: IpcHandlers['settings.getBotToBot'] = botToBotSettings
    ? async () => botToBotSettings.get()
    : notYet('settings.getBotToBot');
  const setBotToBot: IpcHandlers['settings.setBotToBot'] = botToBotSettings
    ? async ({ on }) => botToBotSettings.set({ on })
    : notYet('settings.setBotToBot');
  const tokenSavings = ctx.tokenSavings;
  const getTokenSavings: IpcHandlers['settings.getTokenSavings'] = tokenSavings
    ? async () => tokenSavings.get()
    : notYet('settings.getTokenSavings');
  const setTokenSavings: IpcHandlers['settings.setTokenSavings'] = tokenSavings
    ? async ({ toolOutputStore, outputTrim }) => tokenSavings.set({ toolOutputStore, outputTrim })
    : notYet('settings.setTokenSavings');
  const voice = ctx.voice;
  // VoiceError carries a code only; the router turns it into the answer the renderer reads.
  const voiceCall =
    <A, R>(run: (service: VoiceService, payload: A) => Promise<R>) =>
    async (payload: A): Promise<R> => {
      if (!voice) throw new NotImplementedError('voice');
      try {
        return await run(voice, payload);
      } catch (error) {
        if (error instanceof VoiceError) throw new VoiceRuleError(error.code);
        throw error;
      }
    };
  const voiceStatus: IpcHandlers['voice.status'] = voiceCall((s) => s.status());
  const voiceSet: IpcHandlers['voice.set'] = voiceCall((s, setting: IpcRequest<'voice.set'>) => s.set(setting));
  const voiceDownload: IpcHandlers['voice.download'] = voiceCall((s, { model }: IpcRequest<'voice.download'>) =>
    s.startDownload(model),
  );
  const voiceCancelDownload: IpcHandlers['voice.cancelDownload'] = voiceCall((s) => s.cancelDownload());
  const voiceRemove: IpcHandlers['voice.remove'] = voiceCall((s, { model }: IpcRequest<'voice.remove'>) => s.remove(model));
  // The text goes back to the window that asked, which puts it in its own text box. It is never
  // sent from here, and the samples are dropped once the call returns.
  const voiceTranscribe: IpcHandlers['voice.transcribe'] = voiceCall((s, { pcm }: IpcRequest<'voice.transcribe'>) =>
    s.transcribe(pcm),
  );
  const notificationSettings = ctx.notifications;
  const getNotifications: IpcHandlers['settings.getNotifications'] = notificationSettings
    ? async () => notificationSettings.get()
    : notYet('settings.getNotifications');
  const setNotifications: IpcHandlers['settings.setNotifications'] = notificationSettings
    ? async (settings) => notificationSettings.set(settings)
    : notYet('settings.setNotifications');
  const backgroundMode = ctx.background;
  const getBackground: IpcHandlers['settings.getBackground'] = backgroundMode
    ? async () => backgroundMode.get()
    : notYet('settings.getBackground');
  const setBackground: IpcHandlers['settings.setBackground'] = backgroundMode
    ? async (settings) => backgroundMode.set(settings)
    : notYet('settings.setBackground');
  // P5-B3: only main's own checker answers; nothing from the renderer names a version or an address.
  const updatesOf = ctx.updates;
  const updates: Pick<
    IpcHandlers,
    'updates.status' | 'updates.setCheck' | 'updates.checkNow' | 'updates.openPage' | 'updates.restart' | 'updates.later'
  > = updatesOf
    ? {
        'updates.status': async () => updatesOf.status(),
        'updates.setCheck': async ({ check }) => updatesOf.setCheck(check),
        'updates.checkNow': async () => updatesOf.checkNow({ automatic: false }),
        'updates.openPage': async () => updatesOf.openPage(),
        // Restart now only acts on an update main itself downloaded and checked.
        'updates.restart': async () => updatesOf.restart(),
        'updates.later': async () => updatesOf.later(),
      }
    : {
        'updates.status': notYet('updates.status'),
        'updates.setCheck': notYet('updates.setCheck'),
        'updates.checkNow': notYet('updates.checkNow'),
        'updates.openPage': notYet('updates.openPage'),
        'updates.restart': notYet('updates.restart'),
        'updates.later': notYet('updates.later'),
      };
  // P8-B2: a proposal is kept or discarded only here, on the person's press.
  const learnOf = ctx.learn;
  const learn: Pick<IpcHandlers, 'learn.list' | 'learn.keep' | 'learn.discard' | 'learn.setReview'> = learnOf
    ? {
        'learn.list': async () => learnOf.state(),
        'learn.keep': async ({ id, text }) => learnOf.keep(id, text),
        'learn.discard': async ({ id }) => learnOf.discard(id),
        'learn.setReview': async ({ review }) => learnOf.setReview(review),
      }
    : {
        'learn.list': notYet('learn.list'),
        'learn.keep': notYet('learn.keep'),
        'learn.discard': notYet('learn.discard'),
        'learn.setReview': notYet('learn.setReview'),
      };
  // P7-B4: apply and discard reach here only with confirm: true, the person's second press.
  const worktreesOf = ctx.worktrees;
  const worktrees: Pick<
    IpcHandlers,
    | 'worktree.get'
    | 'worktree.create'
    | 'worktree.diff'
    | 'worktree.commit'
    | 'worktree.apply'
    | 'worktree.discard'
    | 'worktree.ask'
    | 'worktree.decide'
    | 'worktree.openPr'
  > = worktreesOf
    ? {
        'worktree.get': async ({ threadId }) => worktreesOf.get(threadId),
        'worktree.create': async ({ threadId }) => worktreesOf.create(threadId),
        'worktree.diff': async ({ threadId, runId }) => worktreesOf.diff(threadId, runId),
        'worktree.commit': async ({ threadId, message }) => worktreesOf.commit(threadId, message),
        'worktree.apply': async ({ threadId }) => worktreesOf.apply(threadId),
        // P7-B6: the chat's terminals end first: a shell working in the copy would keep Windows from deleting it.
        'worktree.discard': async ({ threadId }) => {
          await ctx.terminals?.killThread(threadId).catch(() => 0);
          return worktreesOf.discard(threadId);
        },
        'worktree.ask': async (request) => worktreesOf.ask(request),
        'worktree.decide': async ({ threadId, askId, decision }) => worktreesOf.decide(threadId, askId, decision),
        'worktree.openPr': async ({ threadId }) => worktreesOf.openPr(threadId),
      }
    : {
        'worktree.get': notYet('worktree.get'),
        'worktree.create': notYet('worktree.create'),
        'worktree.diff': notYet('worktree.diff'),
        'worktree.commit': notYet('worktree.commit'),
        'worktree.apply': notYet('worktree.apply'),
        'worktree.discard': notYet('worktree.discard'),
        'worktree.ask': notYet('worktree.ask'),
        'worktree.decide': notYet('worktree.decide'),
        'worktree.openPr': notYet('worktree.openPr'),
      };
  // P7-B6: opened only by the person's press; main finds the folder (the chat's worktree) and the shell.
  const terminalsOf = ctx.terminals;
  const terminals: Pick<IpcHandlers, 'terminal.open' | 'terminal.write' | 'terminal.resize' | 'terminal.read' | 'terminal.kill'> = terminalsOf
    ? {
        'terminal.open': async ({ threadId, cols, rows }) => terminalsOf.open(threadId, cols, rows),
        'terminal.write': async ({ terminalId, data }) => ({ written: terminalsOf.write(terminalId, data) }),
        'terminal.resize': async ({ terminalId, cols, rows }) => ({ resized: terminalsOf.resize(terminalId, cols, rows) }),
        'terminal.read': async ({ terminalId, cursor }) => terminalsOf.read(terminalId, cursor),
        'terminal.kill': async ({ terminalId }) => ({ killed: terminalsOf.kill(terminalId) }),
      }
    : {
        'terminal.open': notYet('terminal.open'),
        'terminal.write': notYet('terminal.write'),
        'terminal.resize': notYet('terminal.resize'),
        'terminal.read': notYet('terminal.read'),
        'terminal.kill': notYet('terminal.kill'),
      };
  const botSessionsCtx = ctx.botSessions;
  const listBotSessions: IpcHandlers['botSessions.list'] = botSessionsCtx ? async () => botSessionsCtx.list() : notYet('botSessions.list');
  const signOutBotSession: IpcHandlers['botSessions.signOut'] = botSessionsCtx
    ? async ({ site }) => botSessionsCtx.signOut(site)
    : notYet('botSessions.signOut');
  const signOutAllBotSessions: IpcHandlers['botSessions.signOutAll'] = botSessionsCtx
    ? async () => botSessionsCtx.signOutAll()
    : notYet('botSessions.signOutAll');
  const docs = ctx.documents;
  const known = async <T>(call: () => T | Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (error) {
      if (error instanceof DocumentNotFoundError) throw new NotFoundError();
      throw error;
    }
  };
  const listDocuments: IpcHandlers['documents.list'] = docs ? async () => ({ documents: docs.delivered() }) : notYet('documents.list');
  const getDocument: IpcHandlers['documents.get'] = docs ? async ({ id }) => known(() => docs.words(id)) : notYet('documents.get');
  const keepDocument: IpcHandlers['documents.keep'] = docs ? async ({ id, words }) => known(() => docs.keep(id, words)) : notYet('documents.keep');
  const discardDocument: IpcHandlers['documents.discard'] = docs
    ? async ({ id }) => known(async () => {
        await docs.discard(id);
        return { discarded: true as const };
      })
    : notYet('documents.discard');
  const files = ctx.botFiles;
  const botKnown = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call();
    } catch (error) {
      if (error instanceof BotStoreError && error.code === 'BOT_NOT_FOUND') throw new NotFoundError();
      throw error;
    }
  };
  const listBotFiles: IpcHandlers['botFiles.list'] = files ? async ({ botId }) => botKnown(() => files.list(botId)) : notYet('botFiles.list');
  const addBotFiles: IpcHandlers['botFiles.add'] = files ? async ({ botId }) => botKnown(() => files.add(botId)) : notYet('botFiles.add');
  const repickBotFile: IpcHandlers['botFiles.repick'] = files ? async ({ botId, id }) => botKnown(() => files.repick(botId, id)) : notYet('botFiles.repick');
  // P12-S2: a recording becomes a draft skill only; nothing is kept until skills.save.
  const recordingOf = ctx.recording;
  let recordedSkillPending = false;
  const startRecording: IpcHandlers['recording.start'] = recordingOf
    ? async () => {
        recordingOf.start();
        return { recording: true };
      }
    : notYet('recording.start');
  const stopRecording: IpcHandlers['recording.stop'] = recordingOf
    ? async ({ title }) => {
        const recording = await recordingOf.stop();
        // Trophies: the next skill saved is one the person recorded (half of "record and replay").
        recordedSkillPending = recording.steps.length > 0;
        return {
          draft: draftSkillFromRecording(recording, title),
          steps: recording.steps.length,
          secret: recording.steps.filter((s) => s.secret !== null).length,
        };
      }
    : notYet('recording.stop');
  const removeBotFile: IpcHandlers['botFiles.remove'] = files ? async ({ botId, id }) => botKnown(() => files.remove(botId, id)) : notYet('botFiles.remove');
  const orchestra = orchestraHandlers(notYet, { orchestra: ctx.orchestra, ipcError: orchestraError });
  const skillsCtx = ctx.skills;
  // A bot that is gone reads as one with no skills of its own; saving for it is refused.
  const liveBot = (botId: string | null): string | null => (botId !== null && skillsCtx?.botExists(botId) === true ? botId : null);
  const curator = skillsCtx ? (skillsCtx.curator ?? new SkillCurator({ store: skillsCtx.store, bots: () => [] })) : null;
  const summary = (skill: Skill): SkillSummary => skillSummary(skill, curator?.idle(skill) ?? 'active');
  const listSkills: IpcHandlers['skills.list'] = skillsCtx
    ? async ({ botId, archived }) => {
        const live = liveBot(botId);
        if (archived === true) return { skills: botId !== null && live === null ? [] : skillsCtx.store.listArchived(live).map(summary) };
        return { skills: skillsCtx.store.list(live).map(summary) };
      }
    : notYet('skills.list');
  const getSkill: IpcHandlers['skills.get'] = skillsCtx
    ? async ({ name, botId }) => {
        const skill = skillsCtx.store.read(name, liveBot(botId));
        return { skill: skill === null ? null : { ...summary(skill), body: skill.body } };
      }
    : notYet('skills.get');
  const draftSkill: IpcHandlers['skills.draft'] = async ({ instructions, title }) => ({
    draft: draftSkillFromInstructions(instructions, title),
  });
  const saveSkill: IpcHandlers['skills.save'] = skillsCtx
    ? async ({ name, description, body, botId }) => {
        if (botId !== null && !skillsCtx.botExists(botId)) return { skill: null, problem: 'bot' };
        try {
          const saved = summary(skillsCtx.store.save({ name, description, body, botId, origin: 'user' }));
          if (recordedSkillPending) {
            recordedSkillPending = false;
            try {
              ctx.trophies?.noteRecordedSkillSaved?.();
            } catch {
              // A trophy note never fails a save.
            }
          }
          return { skill: saved, problem: null };
        } catch (error) {
          if (error instanceof SkillError) return { skill: null, problem: error.code };
          throw error;
        }
      }
    : notYet('skills.save');
  const removeSkill: IpcHandlers['skills.remove'] = skillsCtx
    ? async ({ name, botId }) => ({ removed: botId !== null && !skillsCtx.botExists(botId) ? false : skillsCtx.store.remove(name, botId) })
    : notYet('skills.remove');
  // P8-B4: the curator only suggests; a skill moves when the person presses Keep on a suggestion
  // (skills.archive) or comes back when they restore it. A gone bot's skills are left alone.
  const gone = (botId: string | null): boolean => botId !== null && skillsCtx?.botExists(botId) !== true;
  const curatorSkills: IpcHandlers['skills.curator'] = curator
    ? async () => ({ suggestions: curator.suggestions().map(summary) })
    : notYet('skills.curator');
  const archiveSkill: IpcHandlers['skills.archive'] = skillsCtx
    ? async ({ name, botId }) => ({ archived: gone(botId) ? false : skillsCtx.store.archive(name, botId) })
    : notYet('skills.archive');
  const unarchiveSkill: IpcHandlers['skills.unarchive'] = skillsCtx
    ? async ({ name, botId }) => ({ restored: gone(botId) ? false : skillsCtx.store.unarchive(name, botId) })
    : notYet('skills.unarchive');
  const keepSkillActive: IpcHandlers['skills.keepActive'] = skillsCtx
    ? async ({ name, botId }) => ({ kept: gone(botId) ? false : skillsCtx.store.keepActive(name, botId) })
    : notYet('skills.keepActive');
  const undoSkill: IpcHandlers['skills.undo'] = skillsCtx
    ? async ({ name, botId }) => {
        if (gone(botId)) return { skill: null };
        try {
          const skill = skillsCtx.store.undo(name, botId);
          return { skill: skill === null ? null : summary(skill) };
        } catch (error) {
          // The kept version holds what a skill may not (S3): it stays where it is.
          if (error instanceof SkillError) return { skill: null };
          throw error;
        }
      }
    : notYet('skills.undo');
  // P8-B7: the newest few Claude Code previews, kept in main by id, so the renderer only names
  // which skills and facts to keep, never their text.
  const claudePreviews = new Map<string, ClaudeImportReading>();
  const ownSkill = (name: string, botId: string | null): boolean =>
    skillsCtx?.store.list(botId).some((s) => s.name === name && s.botId === botId) === true;
  const pickFolder = skillsCtx?.pickClaudeFolder;
  const importPick: IpcHandlers['skills.importPick'] =
    skillsCtx && pickFolder
      ? async ({ botId }) => {
          if (gone(botId)) throw new NotFoundError();
          const folder = await pickFolder();
          if (folder === null) return { preview: null };
          const reading = readClaudeCodeFolder(folder);
          const id = randomUUID();
          claudePreviews.set(id, reading);
          while (claudePreviews.size > 3) claudePreviews.delete(claudePreviews.keys().next().value as string);
          return {
            preview: {
              id,
              skills: reading.skills.map((s) => ({
                name: s.name,
                // A refused skill can't be kept, and one refused for its name or length was never checked for a secret.
                description: s.problem === null ? s.description : '',
                problem: s.problem,
                taken: ownSkill(s.name, botId),
                dropped: s.stripped.length,
                files: s.files,
              })),
              moreSkills: reading.moreSkills,
              facts: [...reading.facts],
              instructions: reading.instructions,
              tooLong: reading.tooLong,
              more: reading.more,
            },
          };
        }
      : notYet('skills.importPick');
  // Skills pop-up: one SKILL.md or folder the person picks, shown in full. Its preview joins the
  // Claude Code ones, so the person's yes goes through skills.importApply (with no facts).
  const pickSource = skillsCtx?.pickSkillSource;
  const installPick: IpcHandlers['skills.installPick'] =
    skillsCtx && pickSource
      ? async ({ botId, from }) => {
          if (gone(botId)) throw new NotFoundError();
          const picked = await pickSource(from);
          if (picked === null) return { preview: null };
          const reading = readSkillPick(picked);
          const id = randomUUID();
          claudePreviews.set(id, reading);
          while (claudePreviews.size > 3) claudePreviews.delete(claudePreviews.keys().next().value as string);
          return {
            preview: {
              id,
              skills: reading.skills.map((s) => ({
                name: s.name,
                // A refused skill can't be kept, and its text may hold the secret it was refused for.
                description: s.problem === null ? s.description : '',
                body: s.problem === null ? s.body : '',
                problem: s.problem,
                taken: ownSkill(s.name, botId),
                dropped: s.stripped.length,
                files: s.files,
              })),
              moreSkills: reading.moreSkills,
            },
          };
        }
      : notYet('skills.installPick');
  const importApply: IpcHandlers['skills.importApply'] = skillsCtx
    ? async ({ previewId, skills, facts, botId }) => {
        const reading = claudePreviews.get(previewId);
        if (!reading || gone(botId)) throw new NotFoundError();
        claudePreviews.delete(previewId);
        let kept = 0;
        let refused = 0;
        for (const name of new Set(skills)) {
          const skill = reading.skills.find((s) => s.name === name);
          // Never over a skill already there: an import only adds.
          if (!skill || skill.problem !== null || ownSkill(name, botId)) {
            refused += 1;
            continue;
          }
          try {
            skillsCtx.store.save({ name, description: skill.description, body: skill.body, botId, origin: 'imported' });
            kept += 1;
          } catch (error) {
            if (!(error instanceof SkillError)) throw error;
            refused += 1;
          }
        }
        let added = 0;
        const memory = ctx.memory;
        if (memory) {
          for (const pick of new Set(facts)) {
            const text = reading.facts[pick];
            if (text === undefined) continue;
            memoryCall(() => memory.add(botId === null ? { scope: 'user', text } : { scope: 'bot', botId, text }));
            added += 1;
          }
        }
        // Counts only: what the skills and facts say stays out of the log.
        if (kept + added > 0) {
          ctx.audit?.record({ kind: 'bot_change', summary: `claude code import: ${kept} skills, ${added} facts`, ...(botId !== null && { botId }) });
        }
        return { skills: kept, facts: added, refused };
      }
    : notYet('skills.importApply');

  // Kill switch and Esc (P1-B7): never throws to the renderer; a stop that failed still answers.
  const orch = ctx.orchestrator;
  const stopEverything = ctx.stopAll ?? createStopAll(stopParts({ orchestrator: orch, jobs: ctx.jobs, pc: ctx.pc, terminals: ctx.terminals }), () => undefined);
  const stopAll: IpcHandlers['run.stopAll'] = async () => stopEverything();
  const cancelRun: IpcHandlers['run.cancel'] = async ({ threadId }) => ({
    cancelled: orch ? orch.cancelThread(threadId) : false,
  });

  const secret = secretHandlers(ctx.secrets, ctx.audit, notYet);
  const usage = {
    ...usageHandlers(ctx.usage, notYet),
    ...plansHandler(ctx.plans, notYet),
    ...planValueHandlers(ctx.planValue, notYet),
  };
  const memory = memoryHandlers(ctx.memory, notYet, ctx.pickMemoryExport, ctx.audit);
  // P12-G1: offers are read and closed only; taking one puts a draft in the renderer, nothing runs here.
  const offers: Pick<IpcHandlers, 'offers.list' | 'offers.close'> = {
    'offers.list': async () => ({
      offers: (ctx.offers?.list() ?? []).slice(0, OFFERS_OPEN_MAX).map((o) => ({ key: o.key, source: o.source, title: o.title, at: o.at })),
    }),
    'offers.close': async ({ key }) => ({ closed: ctx.offers?.close(key) ?? false }),
  };
  // P12-G4: the brief only reads; making one spends no tokens and sends nothing.
  const briefView = (b: Brief): BriefView => ({
    day: b.day,
    madeAt: b.madeAt,
    meetings: b.meetings.map((m) => ({ title: m.title, at: m.at })),
    deadlines: [...b.deadlines],
    waiting: b.waiting,
    messages: b.messages.map((m) => ({ where: m.where, text: m.text })),
    notes: [...b.notes],
    first: b.first.map((f) => ({ kind: f.kind, title: f.title, at: f.at })),
    calendar: b.calendar,
    mail: b.mail,
    chat: b.chat,
    notebook: b.notebook,
  });
  const briefOf = ctx.brief;
  const brief: Pick<IpcHandlers, 'brief.get' | 'brief.set' | 'brief.now'> = briefOf
    ? {
        'brief.get': async () => {
          const today = briefOf.today();
          return { settings: { ...briefOf.settings.get() }, today: today ? briefView(today) : null };
        },
        'brief.set': async ({ enabled, time }) => ({ settings: { ...briefOf.settings.set({ enabled, time }) } }),
        'brief.now': async () => ({ today: briefView(await briefOf.makeNow()) }),
      }
    : { 'brief.get': notYet('brief.get'), 'brief.set': notYet('brief.set'), 'brief.now': notYet('brief.now') };
  const bot = botHandlers(ctx.bots, ctx.orchestrator, ctx.audit, notYet, ctx.askSmallModel ?? null, ctx.installedEngines);
  // A deleted bot's own browser goes with it: its pages, cookies and sign-ins.
  if (ctx.bots && ctx.browser) bot['bot.delete'] = forgettingBrowser(bot['bot.delete'], ctx.browser);
  const botPack = botPackHandlers(ctx.bots, ctx.audit, notYet, ctx.knownSecrets ?? (() => []), ctx.checkedPackKeys ?? []);
  const room = roomHandlers(ctx.rooms, ctx.audit, notYet);
  const audit = auditHandlers(ctx.audit, ctx.saveAuditCopy, ctx.now ?? (() => new Date()), notYet);
  const routine = routineHandlers(ctx, notYet);
  const job = jobHandlers(ctx.jobs, (threadId) => ctx.orchestrator?.planOf(threadId).on === true, notYet);
  const helperLimits = helpersHandlers(ctx.helpers, notYet);
  const connection = connectionHandlers(ctx.connections, ctx.audit, notYet);
  const catalogue = catalogueHandlers(ctx.catalogue, notYet);
  const phone = phoneHandlers(ctx.phone, notYet);
  const slack = slackHandlers(ctx.slack, notYet);
  const telegram = telegramHandlers(ctx.telegram, notYet);
  const ownServer = ownServerHandlers(ctx.ownServer, notYet);
  const gmailClient = gmailClientHandlers(ctx.gmailClient, notYet);
  const githubClient = githubClientHandlers(ctx.githubClient, notYet);
  const slackClient = slackClientHandlers(ctx.slackClient, notYet);
  const localMcp = localMcpHandlers(ctx.localMcp, notYet);
  const apiProviders = apiProviderHandlers(ctx.apiProviders, notYet);
  const devinIpc = devinHandlers(ctx.devin, notYet);
  const accountsIpc = accountHandlers(ctx.accounts, notYet);
  const meetingsIpc = meetingHandlers(ctx.meetings, notYet);
  const trophiesIpc = trophyHandlers(ctx.trophies, notYet);
  const browser = browserHandlers(ctx.browser, notYet);
  const composerIpc = composerHandlers(ctx.composer, notYet);
  const pcControl = pcHandlers(ctx.pc, ctx.audit, notYet);
  const machinesIpc = machineHandlers(ctx.machines, ctx.audit, notYet);
  const godModeIpc = godModeHandlers(ctx.godMode, ctx.allowRules, notYet);
  const askBar = askBarHandlers(ctx.askBar, notYet, ctx.attachments);
  const attachmentsOf = ctx.attachments;
  const attachPick: IpcHandlers['attach.pick'] = attachmentsOf ? async (request) => attachmentsOf.pick(request.folder ? { folder: true } : {}) : notYet('attach.pick');
  const attachUrlOf = attachmentsOf?.url;
  const attachUrl: IpcHandlers['attach.url'] = attachUrlOf ? async ({ url }) => attachUrlOf(url) : notYet('attach.url');
  const attachDropOf = attachmentsOf?.drop;
  const attachDrop: IpcHandlers['attach.drop'] = attachDropOf ? async ({ entries }) => attachDropOf(entries) : notYet('attach.drop');
  const deepLinks = ctx.deepLinks;
  const takeDeepLink: IpcHandlers['deepLink.take'] = deepLinks
    ? async () => ({ link: deepLinks.take() })
    : notYet('deepLink.take');
  const siteWarnings = ctx.siteWarnings;
  const jobSiteWarnings: IpcHandlers['job.siteWarnings'] = siteWarnings
    ? async ({ goal }) => ({ warnings: siteWarnings.warningsFor(goal) })
    : notYet('job.siteWarnings');

  const threads = ctx.threads;
  if (!threads) {
    return {
      ...secret,
      ...usage,
      ...memory,
      ...offers,
      ...brief,
      'attach.pick': attachPick,
      'attach.url': attachUrl,
      'attach.drop': attachDrop,
      ...bot,
      ...botPack,
      ...room,
      ...audit,
      ...routine,
      ...job,
      ...helperLimits,
      ...connection,
      ...catalogue,
      ...phone,
      ...slack,
      ...telegram,
      ...ownServer,
      ...gmailClient,
    ...githubClient,
    ...slackClient,
      ...localMcp,
      ...apiProviders,
      ...devinIpc,
      ...accountsIpc,
      ...meetingsIpc,
      ...trophiesIpc,
      ...machinesIpc,
      ...browser,
      ...composerIpc,
      ...pcControl,
      ...godModeIpc,
      ...askBar,
      'deepLink.take': takeDeepLink,
      'job.siteWarnings': jobSiteWarnings,
      'app.ping': ping,
      'engine.detect': detect,
      'engine.installed': installed,
      'settings.getYesRules': getYesRules,
      'settings.setYesRules': setYesRules,
      'settings.getAutoReview': getAutoReview,
      'settings.setAutoReview': setAutoReview,
      'settings.listAllowRules': listAllowRules,
      'settings.removeAllowRule': removeAllowRule,
      'settings.addAskRule': addAskRule,
      'settings.getOnboarding': getOnboarding,
      'settings.setOnboarding': setOnboarding,
      'settings.getBotToBot': getBotToBot,
      'settings.setBotToBot': setBotToBot,
      'settings.getTokenSavings': getTokenSavings,
      'settings.setTokenSavings': setTokenSavings,
      'voice.status': voiceStatus,
      'voice.set': voiceSet,
      'voice.download': voiceDownload,
      'voice.cancelDownload': voiceCancelDownload,
      'voice.remove': voiceRemove,
      'voice.transcribe': voiceTranscribe,
      'settings.getNotifications': getNotifications,
      'settings.setNotifications': setNotifications,
      'settings.getBackground': getBackground,
      'settings.setBackground': setBackground,
      ...updates,
      ...learn,
      ...worktrees,
      ...terminals,
      'thread.queue.add': notYet('thread.queue.add'),
      'thread.queue.list': notYet('thread.queue.list'),
      'thread.queue.remove': notYet('thread.queue.remove'),
      'thread.queue.sendNext': notYet('thread.queue.sendNext'),
      'thread.queue.steer': notYet('thread.queue.steer'),
      'botSessions.list': listBotSessions,
      'botSessions.signOut': signOutBotSession,
      'botSessions.signOutAll': signOutAllBotSessions,
      ...teamHandlers(ctx.teams, notYet),
      ...orchestra,
      ...boardHandlers(notYet, ctx.boards),
      ...sheetHandlers(notYet, ctx),
      ...chatHandlers(notYet, { chat: ctx.chat, sendError }),
      ...modelHandlers(notYet, ctx.modelTools),
      'documents.list': listDocuments,
      'documents.get': getDocument,
      'documents.keep': keepDocument,
      'documents.discard': discardDocument,
      'botFiles.list': listBotFiles,
      'botFiles.add': addBotFiles,
      'botFiles.repick': repickBotFile,
      'botFiles.remove': removeBotFile,
      'recording.start': startRecording,
      'recording.stop': stopRecording,
      'thread.list': notYet('thread.list'),
      'thread.create': notYet('thread.create'),
      'thread.get': notYet('thread.get'),
      'thread.send': notYet('thread.send'),
      'thread.fork': notYet('thread.fork'),
      'thread.setModel': notYet('thread.setModel'),
      'thread.setMode': notYet('thread.setMode'),
      'approval.decide': notYet('approval.decide'),
      'approval.alwaysOffer': notYet('approval.alwaysOffer'),
      'approval.privateCheck': notYet('approval.privateCheck'),
      'skills.list': listSkills,
      'skills.get': getSkill,
      'skills.draft': draftSkill,
      'skills.save': saveSkill,
      'skills.remove': removeSkill,
      'skills.curator': curatorSkills,
      'skills.archive': archiveSkill,
      'skills.unarchive': unarchiveSkill,
      'skills.keepActive': keepSkillActive,
      'skills.undo': undoSkill,
      'skills.importPick': importPick,
      'skills.importApply': importApply,
      'skills.installPick': installPick,
      'run.reportPaint': notYet('run.reportPaint'),
      'engine.prewarm': notYet('engine.prewarm'),
      'approval.listPending': notYet('approval.listPending'),
      'run.stopAll': stopAll,
      'run.cancel': cancelRun,
      'tool.get': notYet('tool.get'),
    };
  }

  const orchestrator = ctx.orchestrator;
  // P7-B1: messages written while a run is live wait in the thread's queue.
  const queueOf = orchestrator;
  const queue: Pick<
    IpcHandlers,
    'thread.queue.add' | 'thread.queue.list' | 'thread.queue.remove' | 'thread.queue.sendNext' | 'thread.queue.steer'
  > = queueOf
    ? {
        'thread.queue.add': async ({ threadId, text }) => {
          try {
            const { queued, runId } = queueOf.queueMessage(threadId, text);
            ctx.personWords?.note(threadId, text);
            return { queued, runId, problem: null };
          } catch (error) {
            if (error instanceof QueueError && error.code === 'QUEUE_FULL') return { queued: queueOf.queuedMessages(threadId), runId: null, problem: 'full' as const };
            if (error instanceof QueueError && error.code === 'THREAD_NOT_FOUND') throw new NotFoundError();
            if (error instanceof QueueUnavailableError) throw new NotImplementedError('thread.queue.add');
            throw sendError(error);
          }
        },
        'thread.queue.list': async ({ threadId }) => ({ queued: queueOf.queuedMessages(threadId) }),
        'thread.queue.remove': async ({ threadId, id }) => {
          const removed = queueOf.removeQueued(threadId, id);
          return { queued: queueOf.queuedMessages(threadId), removed };
        },
        'thread.queue.sendNext': async ({ threadId }) => {
          try {
            const started = queueOf.sendQueued(threadId);
            return { queued: queueOf.queuedMessages(threadId), runId: started?.runId ?? null };
          } catch (error) {
            throw sendError(error);
          }
        },
        // P7-B1 steering: a note the live run reads at its next step; never an approval's answer.
        'thread.queue.steer': async ({ threadId, text }) => {
          try {
            ctx.personWords?.note(threadId, text);
            return await queueOf.steer(threadId, text);
          } catch (error) {
            if (error instanceof QueueError && error.code === 'THREAD_NOT_FOUND') throw new NotFoundError();
            if (error instanceof QueueUnavailableError) throw new NotImplementedError('thread.queue.steer');
            throw sendError(error);
          }
        },
      }
    : {
        'thread.queue.add': notYet('thread.queue.add'),
        'thread.queue.list': notYet('thread.queue.list'),
        'thread.queue.remove': notYet('thread.queue.remove'),
        'thread.queue.sendNext': notYet('thread.queue.sendNext'),
        'thread.queue.steer': notYet('thread.queue.steer'),
      };
  const decide: IpcHandlers['approval.decide'] = orchestrator
    ? async ({ approvalId, decision, always }) => {
        try {
          // P12-L2: Always allow saves the scope the card offered, then approves this step.
          if (always === true && decision === 'approve') {
            const { outcome, saved } = await orchestrator.decideAlways(approvalId);
            return { approvalId, decision: outcome, saved };
          }
          return { approvalId, decision: await orchestrator.decide(approvalId, decision) };
        } catch (error) {
          // Unknown, already decided or timed out: the card is stale.
          if (error instanceof ApprovalNotFoundError) throw new NotFoundError();
          throw error;
        }
      }
    : notYet('approval.decide');
  const alwaysOffer: IpcHandlers['approval.alwaysOffer'] = orchestrator
    ? async ({ approvalId }) => ({ scope: orchestrator.alwaysOffer(approvalId) })
    : notYet('approval.alwaysOffer');
  const privateCheck: IpcHandlers['approval.privateCheck'] = orchestrator
    ? async ({ approvalId }) => ({ kinds: orchestrator.privateCheck(approvalId) })
    : notYet('approval.privateCheck');
  const beforePaintReport = ctx.beforePaintReport;
  const reportPaint: IpcHandlers['run.reportPaint'] = orchestrator
    ? async ({ runId }) => {
        if (beforePaintReport) await beforePaintReport();
        return { recorded: orchestrator.reportPaint(runId) };
      }
    : notYet('run.reportPaint');
  const prewarm: IpcHandlers['engine.prewarm'] = orchestrator
    ? async ({ threadId }) => {
        try {
          return { warmed: await orchestrator.prewarm(threadId) };
        } catch (error) {
          if (error instanceof ThreadNotFoundError) throw new NotFoundError();
          throw error;
        }
      }
    : notYet('engine.prewarm');
  const listPending: IpcHandlers['approval.listPending'] = orchestrator
    ? async ({ threadId, family }) => {
        try {
          return { approvals: safePendingApprovals(orchestrator.pendingApprovals(threadId, { family: family === true })) };
        } catch (error) {
          if (error instanceof ThreadNotFoundError) throw new NotFoundError();
          throw error;
        }
      }
    : notYet('approval.listPending');
  return {
    ...secret,
    ...usage,
    ...memory,
    ...offers,
    ...brief,
    'attach.pick': attachPick,
    'attach.url': attachUrl,
    'attach.drop': attachDrop,
    ...bot,
    ...botPack,
    ...room,
    ...audit,
    ...routine,
    ...job,
    ...helperLimits,
    ...connection,
    ...catalogue,
    ...phone,
    ...slack,
    ...telegram,
    ...ownServer,
    ...gmailClient,
    ...githubClient,
    ...slackClient,
    ...localMcp,
    ...apiProviders,
    ...devinIpc,
    ...accountsIpc,
    ...meetingsIpc,
    ...trophiesIpc,
    ...machinesIpc,
    ...browser,
    ...composerIpc,
    ...pcControl,
    ...godModeIpc,
    ...askBar,
    'deepLink.take': takeDeepLink,
    'job.siteWarnings': jobSiteWarnings,
    'app.ping': ping,
    'engine.detect': detect,
    'engine.installed': installed,
    'settings.getYesRules': getYesRules,
    'settings.setYesRules': setYesRules,
    'settings.getAutoReview': getAutoReview,
    'settings.setAutoReview': setAutoReview,
    'settings.listAllowRules': listAllowRules,
    'settings.removeAllowRule': removeAllowRule,
    'settings.addAskRule': addAskRule,
    'settings.getOnboarding': getOnboarding,
    'settings.setOnboarding': setOnboarding,
    'settings.getBotToBot': getBotToBot,
    'settings.setBotToBot': setBotToBot,
    'settings.getTokenSavings': getTokenSavings,
    'settings.setTokenSavings': setTokenSavings,
    'voice.status': voiceStatus,
    'voice.set': voiceSet,
    'voice.download': voiceDownload,
    'voice.cancelDownload': voiceCancelDownload,
    'voice.remove': voiceRemove,
    'voice.transcribe': voiceTranscribe,
    'settings.getNotifications': getNotifications,
    'settings.setNotifications': setNotifications,
    'settings.getBackground': getBackground,
    'settings.setBackground': setBackground,
    ...updates,
    ...learn,
    ...queue,
    ...worktrees,
    ...terminals,
    'botSessions.list': listBotSessions,
    'botSessions.signOut': signOutBotSession,
    'botSessions.signOutAll': signOutAllBotSessions,
    ...teamHandlers(ctx.teams, notYet),
    ...orchestra,
    ...boardHandlers(notYet, ctx.boards),
    ...sheetHandlers(notYet, ctx),
    ...chatHandlers(notYet, { chat: ctx.chat, sendError }),
    ...modelHandlers(notYet, ctx.modelTools),
    'documents.list': listDocuments,
    'documents.get': getDocument,
    'documents.keep': keepDocument,
    'documents.discard': discardDocument,
    'botFiles.list': listBotFiles,
    'botFiles.add': addBotFiles,
    'botFiles.repick': repickBotFile,
    'botFiles.remove': removeBotFile,
    'recording.start': startRecording,
    'recording.stop': stopRecording,
    'thread.list': async ({ archived }) => threads.list({ archived: archived === true }),
    'thread.create': async ({ title, botId, roomId, mode, model }) => roomCall(() => threads.create({ title, botId, roomId, mode, model })),
    // P1.5-F2: one bounded page when the renderer asks for one; the whole thread otherwise.
    'thread.get': async ({ threadId, limit, before, around }) => {
      try {
        return threads.get(threadId, limit === undefined ? undefined : { limit, before, around });
      } catch (error) {
        if (error instanceof ThreadNotFoundError) throw new NotFoundError();
        throw error;
      }
    },
    'tool.get': async ({ toolRunId }) => threads.toolDetail(toolRunId),
    // `/model` and the model picker: any chat but a room's, a role's or a helper's.
    'thread.setModel': async ({ threadId, model, engine, effort }) => {
      if (engine != null && ctx.engineReady && !(await ctx.engineReady(engine))) throw new ChatRuleError('ENGINE_NOT_CONNECTED');
      let summary: ThreadSummary | null;
      try {
        summary = threads.setChoice(threadId, { model, ...(engine !== undefined && { engine }), ...(effort !== undefined && { effort }) });
      } catch (error) {
        throw choiceError(error);
      }
      if (!summary) throw new NotFoundError();
      // P3-Q1: drop the kept run config, so the next turn runs (and is counted) on the new model.
      orchestrator?.forgetThread(threadId);
      return summary;
    },
    // A chat's mode changes after its first message (a bot's chat too); a room's members keep their own levels.
    'thread.setMode': async ({ threadId, mode }) => {
      let summary: ReturnType<ThreadStore['setMode']>;
      try {
        summary = threads.setMode(threadId, mode);
      } catch (error) {
        if (error instanceof RoomStoreError) throw new NotFoundError();
        throw error;
      }
      if (!summary) throw new NotFoundError();
      // Like a model change: the next turn starts from the new level.
      orchestrator?.forgetThread(threadId);
      return summary;
    },
    'thread.send': async ({ threadId, text, attachments, research }) => {
      if (research && (!orchestrator || ctx.researchNote === undefined)) throw new NotImplementedError('thread.send');
      // P12-O3: attached files go as outside text, so the chat is untrusted from this message on.
      let context: UntrustedContext | undefined;
      let pictures: readonly EnginePicture[] = [];
      if (attachments) {
        if (!ctx.attachments || !orchestrator) throw new NotImplementedError('thread.send');
        try {
          context = ctx.attachments.read(attachments, true);
          pictures = ctx.attachments.pictures(attachments);
        } catch (error) {
          if (error instanceof AttachmentNotFoundError) throw new NotFoundError();
          throw error;
        }
      }
      // P12-M1b: a new chat with a bot carries the files the person keeps for it, read now.
      if (orchestrator && ctx.botFiles) context = joinAskBarContexts(await ctx.botFiles.forNewChat(threadId), context ?? null) ?? undefined;
      try {
        // The reply streams on run.event; the response stays the stored user message.
        if (!orchestrator) return threads.send({ threadId, text });
        ctx.personWords?.note(threadId, text);
        const { message } = orchestrator.send({
          threadId,
          text,
          presence: 'here',
          ...(context && { context }),
          ...(pictures.length > 0 && { pictures }),
          ...(research && { note: ctx.researchNote }),
        });
        // Sent: the files are forgotten. A refused message keeps them for the next try.
        if (attachments) ctx.attachments?.forget(attachments);
        return message;
      } catch (error) {
        // P2-B5 / P2-B7: only schema-checked budget and cap figures cross; anything off-shape stays INTERNAL.
        throw sendError(error);
      }
    },
    // P7-B1 "edit from here": a new chat with the messages before the person's message, then the
    // new words sent there. Without words: a copy up to and with that message, a reply too, and
    // nothing is sent. A message that can't be forked (a room, a gone bot) is NOT_FOUND.
    'thread.fork': async ({ threadId, messageId, text }) => {
      if (!orchestrator) throw new NotImplementedError('thread.fork');
      try {
        const { thread, message } = text === undefined ? orchestrator.fork({ threadId, messageId }) : orchestrator.fork({ threadId, messageId, text });
        if (text !== undefined) ctx.personWords?.note(thread.id, text);
        return { thread, message };
      } catch (error) {
        if (error instanceof ThreadForkError) throw new NotFoundError();
        throw sendError(error);
      }
    },
    'approval.decide': decide,
    'approval.alwaysOffer': alwaysOffer,
    'approval.privateCheck': privateCheck,
    'skills.list': listSkills,
    'skills.get': getSkill,
    'skills.draft': draftSkill,
    'skills.save': saveSkill,
    'skills.remove': removeSkill,
    'skills.curator': curatorSkills,
    'skills.archive': archiveSkill,
    'skills.unarchive': unarchiveSkill,
    'skills.keepActive': keepSkillActive,
    'skills.undo': undoSkill,
    'skills.importPick': importPick,
    'skills.importApply': importApply,
    'skills.installPick': installPick,
    'run.reportPaint': reportPaint,
    'engine.prewarm': prewarm,
    'approval.listPending': listPending,
    'run.stopAll': stopAll,
    'run.cancel': cancelRun,
  };
}

function skillSummary(skill: Skill, idle: SkillSummary['idle']): SkillSummary {
  return {
    name: skill.name,
    description: skill.description,
    origin: skill.origin,
    version: skill.version,
    uses: skill.uses,
    lastUsed: skill.lastUsed,
    botId: skill.botId,
    idle,
  };
}
