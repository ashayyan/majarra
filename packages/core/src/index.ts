export const PACKAGE_NAME = '@majarra/core';

export { FAKE_SCRIPTS, FakeEngine, fakeRecallText, type FakeEngineOptions, type FakeScript, type FakeStep } from './engines/fake-engine.js';
export {
  ClaudeAdapter,
  IDLE_CLOSE_MS,
  MAX_WARM_SESSIONS,
  PREWARM_READY_MS,
  type ClaudeAdapterOptions,
  type SessionClock,
} from './engines/claude/claude-adapter.js';
export { RECOVERY_BUDGET_CHARS, buildRecoveryPrompt } from './engines/recovery-prompt.js';
export {
  ACP_INIT_TIMEOUT_MS,
  AcpEngine,
  type AcpClientFs,
  type AcpEngineOptions,
  type AcpSessionStore,
  type AcpStoredSession,
} from './engines/acp/acp-engine.js';
export {
  ACP_AGENTS,
  AcpAgentNotAllowedError,
  AcpAgentRegistry,
  acpLaunchCandidates,
  findAcpAgent,
  type AcpAgentNotAllowedCode,
  type AcpAgentSpec,
  type AcpLaunch,
  type AcpPlatform,
} from './engines/acp/agents.js';
export { ACP_PROTOCOL_VERSION, acpFingerprint } from './engines/acp/acp-mapper.js';
export { createAcpBotEngine, installedAcpEngines, resolveAcpLaunch, type AcpBotEngineOptions } from './engines/acp/bot-engine.js';
export { EngineRouter, type EngineRouterOptions, type EngineSource } from './engines/engine-router.js';
export { routeTurn, isShortTurn, LIGHT_ROUTE_BUDGET_SHARE, LIGHT_ROUTE_SHORT_CHARS, LIGHT_ROUTE_SHORT_LINES, type LightRouteReason, type RouteTurnInput, type RouteTurnKind, type RouteTurnResult } from './engines/light-router.js';
export { PlanHeadroom, PLAN_LIMIT_COOLDOWN_MS, type EnginePlanState, type PlanReading, type PlanRoomSource } from './engines/plan-headroom.js';
export {
  ApiEngine,
  API_MAX_TOOL_STEPS,
  API_TOOL_RESULT_MAX,
  type ApiDialect,
  type ApiEngineOptions,
  type ApiHealth,
  type ApiProvider,
  type ProviderBilling,
} from './engines/api/api-engine.js';
export { OPENAI_CHAT_DIALECT, OpenAiCompatEngine, type OpenAiCompatEngineOptions } from './engines/api/openai-compat.js';
export { ANTHROPIC_MESSAGES_DIALECT, AnthropicApiEngine, type AnthropicEngineOptions } from './engines/api/anthropic-messages.js';
export { PROVIDER_PRESETS, isProviderKey, providerPreset, type ProviderPreset } from './engines/api/providers.js';
export { createApiBotEngine, type ApiBotEngineOptions } from './engines/api/create.js';
export { DEVIN_API_BASE, DevinEngine, devinSessionUrl, isDevinKey, type DevinEngineOptions, type DevinHealth } from './engines/devin/devin-engine.js';
export { providerEndpoint, providerUrlProblem, type ProviderPlace } from './engines/api/provider-url.js';
export {
  ACP_BOT_ENGINES,
  checkEngineUse,
  enginePolicy,
  isSubscriptionEngine,
  subscriptionEngines,
  modelAllowed,
  type EnginePolicy,
  type EngineUseRefusal,
} from './engines/engine-policy.js';
export type { AcpLogEntry } from './engines/acp/json-rpc.js';
export { spawnSpecFor, type AcpCommand, type SpawnSpec } from './engines/acp/spawn-spec.js';
export {
  CODEX_CRASHED,
  CODEX_INIT_TIMEOUT_MS,
  CODEX_NOT_SIGNED_IN,
  CodexEngine,
  type CodexEngineOptions,
} from './engines/codex/codex-engine.js';
export {
  MemoryCodexState,
  type CodexPlanSnapshot,
  type CodexRateWindow,
  type CodexState,
  type CodexStoredThread,
} from './engines/codex/codex-state.js';
export { codexFingerprint } from './engines/codex/codex-mapper.js';
export { SqliteCodexState } from './engines/codex/sqlite-codex-state.js';
export { createCodexBotEngine, type CodexBotEngineOptions } from './engines/codex/bot-engine.js';
export type { CodexLogEntry } from './engines/codex/rpc.js';
export { hasExited, killTree, waitForExit } from './engines/process-tree.js';
export { buildClaudeArgs, type ClaudeArgsOptions } from './engines/claude/claude-args.js';
export { CLAUDE_METRIC_EXPORT_INTERVAL_MS, claudeTelemetryEnv } from './engines/claude/claude-telemetry.js';
export {
  OTLP_MAX_BODY_BYTES,
  startOtlpReceiver,
  type OtlpLogEntry,
  type OtlpReceiver,
  type OtlpReceiverOptions,
  type TelemetryLease,
  type TelemetrySink,
} from './telemetry/otlp-receiver.js';
export { detectClaudeCli, detectInstalledClaude, type DetectInstalledOptions } from './engines/claude/detect-claude.js';
export {
  resolveClaudeCommand,
  resolveCliCommand,
  searchDirs,
  systemResolveDeps,
  type ClaudeCommand,
  type ResolveClaudeDeps,
} from './engines/claude/resolve-claude.js';
export { engineEnv } from './engines/engine-env.js';
export { PICTURE_BYTES_MAX, pictureSupport, type PictureSupport } from './engines/pictures.js';
export { INSTALL_COMMANDS, installLines, installShell, sameInstallLine, type InstallCommand } from './engines/install-commands.js';
export {
  ClaudeStreamMapper,
  classifyClaudeTool,
  type ClaudePlanReading,
  type ClaudeToolRisk,
  type MapResult,
  type PendingApproval,
  type ToolResult,
} from './engines/claude/stream-mapper.js';
export {
  MCP_SERVER_NAME,
  startMcpBridge,
  type BridgeCallContext,
  type BridgeTools,
  type BridgeToolResult,
  type McpBridge,
  type McpBridgeOptions,
} from './mcp/mcp-bridge.js';
export {
  SEARCH_OUTPUT_TOOL,
  TOOL_OUTPUT_SUMMARY_MAX_BYTES,
  TOOL_OUTPUT_THRESHOLD_BYTES,
  ToolOutputStore,
  looksLikeError,
  withToolOutputStore,
  type ToolOutputStoreOptions,
} from './mcp/tool-output-store.js';
export {
  appSlug,
  ConnectorTools,
  CONNECTOR_TOOL_NAME_MAX,
  CONNECTOR_TOOLS_MAX,
  untrustedResultText,
  type ConnectorToolsOptions,
  type LocalProbe,
  type LocalToolSource,
  type ConnectorToolView,
} from './mcp/connector-tools.js';
export {
  McpClient,
  MCP_PROTOCOL_VERSION,
  MCP_PROTOCOL_VERSIONS,
  MCP_TOOL_NAME,
  MCP_MAX_TOOLS,
  MCP_RESULT_TEXT_MAX,
  readTool,
  readToolResult,
  type McpClientOptions,
  type McpContent,
  type McpMedia,
  type ReadToolResultOptions,
  type McpServerInfo,
  type McpTool,
  type McpToolHints,
  type McpToolResult,
} from './mcp/client/mcp-client.js';
export { withDeadline, type McpChannel } from './mcp/client/mcp-channel.js';
export { McpError, type McpErrorCode } from './mcp/client/mcp-errors.js';
export { MCP_BASE_ENV, mcpServerEnv, McpStdioChannel, MCP_STDIO_MAX_BYTES, openStdioChannel, type McpStdioOptions } from './mcp/client/mcp-stdio.js';
export {
  LocalServerError,
  LocalServerStore,
  localEnvLabel,
  localServerEnv,
  readLocalServerSpec,
  resolveLocalCommand,
  type LocalServerInfo,
  type LocalServerSpec,
  type LocalServerStoreOptions,
} from './mcp/local/local-servers.js';
export { checkMcpUrl, McpHttpChannel, MCP_HTTP_MAX_BYTES, openHttpChannel, resourceMetadataFrom, type McpHttpOptions } from './mcp/client/mcp-http.js';
export {
  authServerMetadataUrls,
  buildAuthorizationUrl,
  canonicalResource,
  createPkce,
  discoverMcpAuth,
  exchangeCode,
  OAUTH_SIGN_IN_TIMEOUT_MS,
  protectedResourceMetadataUrls,
  readAuthServerMetadata,
  refreshTokens,
  registerClient,
  signInToMcpServer,
  startLoopbackRedirect,
  tokenExpired,
  type AuthServerMetadata,
  type LoopbackRedirect,
  type McpAuthDiscovery,
  type OAuthClient,
  type OAuthTokens,
  type Pkce,
  type SignInResult,
} from './mcp/client/mcp-oauth.js';
export {
  GMAIL_CONNECTION_NAME,
  GMAIL_MCP_URL,
  GMAIL_SCOPES,
  GOOGLE_AUTH_SERVER,
  GOOGLE_CALENDAR_CONNECTION_NAME,
  GOOGLE_CALENDAR_MCP_URL,
  GOOGLE_CALENDAR_SCOPES,
  GOOGLE_DRIVE_CONNECTION_NAME,
  GOOGLE_DRIVE_MCP_URL,
  GOOGLE_DRIVE_SCOPES,
  GOOGLE_OWN_APPS,
  GOOGLE_REVOKE_URL,
  buildGoogleAuthorizationUrl,
  googleAppFor,
  type GoogleAppSpec,
  isGoogleClientId,
  isGoogleClientSecret,
  signInWithOwnGoogleClient,
} from './mcp/google/gmail-own-client.js';
export {
  GITHUB_AUTH_SERVER,
  GITHUB_CONNECTION_NAME,
  GITHUB_DEVICE_CODE_URL,
  GITHUB_MCP_URL,
  GITHUB_SCOPES,
  GithubDeviceError,
  signInWithGithubDevice,
  type GithubCode,
  type GithubDeviceDeps,
  type GithubDeviceErrorCode,
} from './mcp/github/github-device-flow.js';
export {
  SLACK_AUTH_SERVER,
  SLACK_CONNECTION_NAME,
  SLACK_SCOPES,
  buildSlackAuthorizationUrl,
  isSlackClientId,
  signInWithOwnSlackApp,
} from './mcp/slack/slack-own-app.js';
export {
  ConnectionStore,
  ConnectionStoreError,
  type ConnectionInfo,
  type ConnectionStatus,
  type ConnectionStoreErrorCode,
  type ConnectionStoreOptions,
} from './mcp/client/connection-store.js';
export {
  CANCEL_DEADLINE_MS,
  EngineInputError,
  type EngineAdapter,
  type EngineContextReading,
  type EngineInputErrorCode,
  type EnginePicture,
  type EngineRunRequest,
  type EngineTimingMark,
  type EngineWarmRequest,
  type HistoryTurn,
} from './engines/types.js';
export {
  DELTA_FRAME_MS,
  HISTORY_MESSAGE_LIMIT,
  Orchestrator,
  EngineNeedsYouError,
  RoomEmptyError,
  QueueUnavailableError,
  ThreadBusyError,
  type FrameTimers,
  type OrchestratorOptions,
  type RunOutcome,
  type StartedRun,
  type UntrustedContext,
  fitUntrustedContext, withUntrustedContext,
} from './orchestrator/orchestrator.js';
export { PLAIN_CHAT_INSTRUCTIONS, plainChatInstructionsFor, type PlainChatThreads } from './orchestrator/plain-chat.js';
export { VISUALS_NOTE, withVisualsNote } from './orchestrator/visuals-note.js';
export { SideQuestions, type SideQuestionsOptions } from './orchestrator/side-questions.js';
export { ChatToolChoices, withChatToolChoices } from './mcp/chat-tools.js';
export {
  APPROVAL_TIMEOUT_MS,
  ApprovalNotFoundError,
  PolicyEngine,
  type ApprovalChoice,
  type ApprovalDecider,
  type ApprovalOutcome,
  type GodModeGate,
  type PolicyEngineOptions,
  type ReviewResult,
  type RunPolicy,
  threadTaintedIn,
} from './policy/policy-engine.js';
export {
  classifyTool,
  actionClassFor,
  decideApproval,
  personOnlyTool,
  floorFor,
  isInsideWorkspace,
  isUntrustedSource,
  resolveApprovalLevel,
  resolveChatMode,
  riskFor,
  type ApprovalCall,
  type ApprovalContext,
  type ApprovalVerdict,
  type FloorReason,
  type PolicyRisk,
} from './policy/approval-policy.js';
export { classifyConnectorCall, classifyConnectorTool, connectorTool, invitesOthers, toolWords, type ConnectorKind } from './policy/connector-policy.js';
export { EARLIER_YES_MS } from './policy/earlier-yes.js';
export { allowScopeFor, ANY as ANY_TOOL_OR_BOT, sameScope, MemoryAllowRules, type AllowRuleStore } from './policy/always-allow.js';
export { ownDataTool } from './policy/own-tools.js';
export { findPrivateData, isPublicPost, publicPostFindings } from './policy/public-check.js';
export {
  GOD_PASS_MS,
  GodMode,
  GodModePhraseError,
  godFloorFor,
  type ApprovedPurchase,
  type GodCallContext,
  type GodFloor,
  type GodHold,
  type GodJudgement,
  type GodModeAuditEntry,
  type GodModeEnableInput,
  type GodModeEnabled,
  type GodModeEnd,
  type GodModeOptions,
} from './policy/god-mode.js';
export { GOD_AWAY_MAX_MS } from './policy/god-restart.js';
export { createGodMode, type GodModeDeps } from './policy/god-wiring.js';
export { surelyReads, type KnownHints } from './policy/plan-mode.js';
export { withPlanGate, type PlanGateOptions } from './mcp/plan-gate.js';
export {
  judgeCommand,
  judgeFileChange,
  type FileChange,
  type Judgement,
  type Keep,
  type Verdict,
} from './policy/command-judge.js';
export type { Shell } from './policy/command-parse.js';
export type { JudgePlace, ScriptReader } from './policy/command-paths.js';
export {
  GOD_SEAL_LABEL,
  GodStore,
  godSealKey,
  type GodAnswer,
  type GodEnding,
  type GodSession,
  type GodSnapshotRef,
  type NewGodEntry,
  type StoredGodEntry,
} from './policy/god-store.js';
export {
  AUTO_REVIEW_TIMEOUT_MS,
  buildAutoReviewRequest,
  parseAutoReview,
  runAutoReview,
  type AutoReviewAnswer,
  type AutoReviewModel,
  type AutoReviewStep,
} from './policy/auto-review.js';
export {
  CATALOGUE_CATEGORIES,
  CatalogueError,
  VETTED,
  mergeCatalogue,
  catalogueSearchText,
  CATALOGUE_SETS,
  readRegistryChange,
  readRegistryPage,
  trustsHints,
  vettedFor,
  type CatalogueCategory,
  type CatalogueEntry,
  type CatalogueErrorCode,
  type CatalogueTier,
  type RegistryChange,
} from './mcp/catalogue/catalogue.js';
export {
  DESIGN_FOLDER,
  DesignAssets,
  DesignError,
  readCanvaDesignId,
  readFigmaLink,
  sniffDesignType,
  type CanvaExportType,
  type DesignAssetsOptions,
  type DesignErrorCode,
  type DesignFileType,
  type DesignToolCaller,
  type FigmaLink,
  type SavedDesignFile,
} from './mcp/design/design-assets.js';
export {
  DESIGN_TOOL_PREFIX,
  DesignTools,
  isCanvaServer,
  isFigmaServer,
  withDesignTools,
  type DesignApp,
  type DesignToolsOptions,
} from './mcp/design/design-tools.js';
export { REGISTRY_BASE_URL, RegistryClient, type RegistryChanges, type RegistryListOptions } from './mcp/catalogue/registry-client.js';
export {
  CATALOGUE_PAGE_MAX,
  CATALOGUE_QUERY_MAX,
  CatalogueStore,
  type CatalogueSearch,
  type CatalogueStatus,
} from './mcp/catalogue/catalogue-store.js';
export {
  PUSH_BODY_MAX,
  PUSH_TIMEOUT_MS,
  PUSH_TITLE_MAX,
  PhonePushError,
  newPhoneTopic,
  sendPhonePush,
  type PhonePush,
  type PhoneTarget,
  type PushOptions,
} from './notify/phone-push.js';
export {
  PHONE_ANSWER_MS,
  PHONE_ANSWERS_MAX,
  PhoneAnswers,
  phoneAnswerable,
  phoneAnswersTopic,
  phoneBlockKey,
  pollPhoneAnswers,
  type PhoneAnswerMessage,
} from './notify/phone-answers.js';
export {
  BACKGROUND_DAILY_CAP_USD,
  BACKGROUND_JOB_TIMEOUT_MS,
  BACKGROUND_MAX_QUEUED,
  BackgroundQueue,
  TITLE_MAX_WORDS,
  cleanTitle,
  type BackgroundJobKind,
  type BackgroundLogEntry,
  type BackgroundQueueOptions,
  type BackgroundScheduler,
  type ReviewJobSource,
  type SummaryJobSource,
} from './background/background-queue.js';
export {
  LEARN_DECIDED_KEEP_DAYS,
  LEARN_MEMORIES_MAX,
  LEARN_MIN_EXCHANGE_CHARS,
  LEARN_PENDING_MAX,
  LEARN_REVIEW_INSTRUCTIONS,
  LearnReview,
  learnableFact,
  learnableSkill,
  type LearnKeepResult,
  type LearnProposal,
  type LearnProposalAction,
  type LearnProposalInput,
  type LearnProposalKind,
  type LearnProposalStatus,
  type LearnReviewOptions,
  type LearnReviewPlan,
} from './learning/learn-review.js';
export * from './store/index.js';
export {
  BOT_DRAFT_OUTPUT_MAX,
  botDraftFromWords,
  botDraftRequest,
  capLevel,
  draftBot,
  parseBotDraft,
  type BotDraftContext,
} from './bots/bot-draft.js';
export { botFileThere, readBotFiles, type BotFileFs, type BotFilesRead } from './bots/bot-file-reader.js';
export { BotPackError, canonicalJson, exportPack, holdsSecret, importInputs, packTier, previewPack, readPack, signPack, type BotPackErrorCode, type PackOptions } from './bots/bot-pack.js';
export { botTemplates, type BotTemplate } from './bots/bot-templates.js';
export { parseMentions, routeRoom, routeRoomMessage, type MentionCandidate } from './rooms/mentions.js';
export { ROOM_VIEW_LIMIT, RoomConversation, buildRoomCatchUp, roomMemberInstructions, unseenTurns } from './rooms/room-view.js';
export {
  DEFAULT_CONTEXT_CAP_TOKENS,
  RECENT_KEEP_RATIO,
  SUMMARY_INPUT_MAX_CHARS,
  SUMMARY_TRIGGER_RATIO,
  ContextBudgeter,
  type ContextBudgeterOptions,
  type RecoveryContextSource,
  type RecoveryInput,
  type RoomMemberCompaction,
  type RoomMemberMessage,
  type StoredSummary,
  type SummaryPlan,
} from './context/context-budgeter.js';
export { buildContextBlock, type ContextBlock, type ContextBlockInput } from './context/context-block.js';
export { ERROR_LINE_MAX_CHARS, emptyIndex, extractIndex, mergeIndex, type ContextIndex } from './context/context-index.js';
export {
  ARABIC_CHARS_PER_TOKEN,
  LATIN_CHARS_PER_TOKEN,
  PUNCT_CHARS_PER_TOKEN,
  estimateTokens,
} from './context/token-estimate.js';
export {
  MEMORY_BLOCK_MAX_CHARS,
  MEMORY_RETRIEVE_LIMIT,
  MEMORY_RETRIEVE_MAX,
  MEMORY_TEXT_MAX,
  MemoryNotFoundError,
  MemoryFullError,
  MemoryStore,
  BOT_MEMORY_MAX_CHARS,
  USER_PROFILE_MAX_CHARS,
  pinnedCap,
  normalizeForSearch,
  renderMemoryBlock,
  renderMemorySplit,
  type MemoryPin,
  type MemoryAddInput,
  type MemoryBlock,
  type MemoryFact,
  type MemoryScope,
  type MemoryScopeRef,
  type MemorySource,
  type MemoryStoreOptions,
} from './memory/memory-store.js';
export { MEMORY_TOOL, MemoryTools, SESSION_SEARCH_TOOL, withMemoryTools, type MemoryToolsOptions } from './memory/memory-tools.js';
export { OWN_MEMORY_TOOLS, SESSION_SEARCH_LIMIT, SessionSearch, threadReadOutside, type SessionHit } from './memory/session-search.js';
export { looksLikeInstruction, MEMORY_IMPORT_MAX, readMemoryExport, type MemoryImportOrigin, type MemoryImportReading } from './memory/memory-import.js';
export {
  RECONCILE_TOLERANCE,
  UsageLedger,
  localDay,
  localDayBounds,
  reconcileRun,
  type ReconciledUsage,
  type UsageLedgerOptions,
  type UsageTotals,
} from './ledger/usage-ledger.js';
export { PlanValue, type PlanValueOptions } from './ledger/plan-value.js';
export { PriceBook, type PriceChanges } from './ledger/price-book.js';
export {
  MODELS_DEV_SOURCE,
  MODELS_DEV_URL,
  OFFICIAL_PROVIDERS,
  PRICE_LIST_MAX_BYTES,
  parseModelsDev,
  type PriceList,
} from './ledger/models-dev.js';
export {
  BotBudget,
  BotBudgetReachedError,
  type BotBudgetOptions,
  type BotBudgetSource,
} from './ledger/bot-budget.js';
export {
  RoomCaps,
  SpendingCapReachedError,
  combineCaps,
  type CapRun,
  type RoomCapsOptions,
  type SpendingCapSource,
} from './ledger/spending-caps.js';
export {
  KNOWN_VALUE_MIN_CHARS,
  createRedactor,
  isSecretKey,
  patternRedactor,
  redactSecrets,
  redactValue,
  secretMarker,
  type RedactOptions,
  type Redactor,
} from './secrets/redact.js';
export { SECRET_TOOL_PREFIX, SecretEnvTools, withSecretTools, type SecretEnvToolsOptions } from './secrets/env-writer.js';
export { findPastedSecrets, type PastedSecret } from './secrets/paste-guard.js';
export { AuditLog, type AuditListFilter, type AuditLogOptions, type AuditPage, type AuditRecord } from './audit/audit-log.js';
export {
  SecretStore,
  SecretStoreError,
  type SecretCipher,
  type DecryptedSecret,
  type SecretStoreErrorCode,
  type SecretStoreOptions,
} from './secrets/secret-store.js';
export { nextCronTime, nextRunAfter, upcomingRuns, type NextRunInput } from './routines/next-run.js';
export {
  ScheduleParseError,
  checkSchedule,
  describeSchedule,
  parseScheduleText,
  type ParseScheduleOptions,
  type ParsedSchedule,
  type ScheduleParseErrorCode,
} from './routines/parse-schedule.js';
export { RoutineRuns, type RoutineRunsOptions } from './routines/routine-runs.js';
export { RoutineForecaster, firingWouldPassCap, type RoutineForecasterOptions } from './routines/forecast.js';
export { FAIR_USE_TOLD_KEY, FairUseNoticeDays, type FairUseNoticeDaysOptions } from './routines/fair-use-days.js';
export { RoutineStore, RoutineStoreError, type RoutineStoreErrorCode, type RoutineStoreOptions } from './routines/routine-store.js';
export {
  ROUTINE_GRACE_MS,
  ROUTINE_MAX_SLEEP_MS,
  RoutineFireError,
  RoutineScheduler,
  type RoutineFiring,
  type RoutineSchedulerOptions,
  type SchedulerTimers,
  type WakeLock,
} from './routines/scheduler.js';
export {
  FOLLOW_UP_AFTER_MS,
  FOLLOW_UP_BATCH,
  FOLLOW_UP_MAX_AGE_MS,
  FollowUps,
  MemoryFollowUpSeen,
  findFollowUps,
  type FollowUp,
  type FollowUpKind,
  type FollowUpSeen,
  type FollowUpsOptions,
} from './followups/follow-ups.js';
export {
  Foresight,
  MemoryOfferSeen,
  OFFER_HORIZON_MS,
  OFFER_MAIL_QUERY,
  offerTitle,
  readCalendarItems,
  readMailItems,
  readChatItems,
  readNoteItems,
  type ChatItem,
  type CalendarItem,
  type ForesightOptions,
  type MailItem,
  type Offer,
  type OfferSeen,
  type OfferSources,
  type OfferToolResult,
} from './foresight/offers.js';
export {
  BRIEF_DEADLINES_MAX,
  BRIEF_MEETINGS_MAX,
  BRIEF_CHAT_QUERY,
  BRIEF_FIRST_MAX,
  BRIEF_MESSAGES_MAX,
  BRIEF_NOTES_MAX,
  BRIEF_NOTES_QUERY,
  BRIEF_SOON_MS,
  DEFAULT_BRIEF_SETTINGS,
  MorningBrief,
  WAITING_JOBS_SQL,
  briefDue,
  briefFirst,
  localDayOf,
  type Brief,
  type BriefFirst,
  type BriefFirstKind,
  type BriefSettings,
  type MorningBriefOptions,
} from './foresight/brief.js';
export { resolveWallTime, systemTimeZone, wallTimeOf, type WallTime } from './routines/zoned-time.js';
export { EvidenceChecker, mailWhat, type EvidenceCheckerOptions, type EvidenceResult, type MailWatch, type NamedCheck, type QueueWatch } from './jobs/evidence.js';
export { createEvidencePlaces, placeHere, placeOn, type EvidencePlace, type EvidencePlacesDeps } from './jobs/evidence-place.js';
export { eventText, readEvent, SLACK_MAX_AGE_SECONDS, type EventReading, type IncomingEvent } from './routines/event-receiver.js';
export { searchMailWatch, startQueueReceiver, WaitInbox, WAIT_ARRIVALS_MAX, WAIT_QUEUES_MAX, type MailSearchResult, type QueueReceiver } from './jobs/wait-inbox.js';
export { fetchPublicPage, isPublicAddress, SiteCheckError, type SitePage } from './jobs/site-check.js';
export {
  SCRIPT_CHECKS,
  createScriptChecks,
  runScriptCheck,
  scriptCannotFail,
  scriptEnv,
  type ScriptCheckName,
  type ScriptChecksOptions,
} from './jobs/script-checks.js';
export { endCutShortRuns } from './orchestrator/cut-short.js';
export { itemPrompt, planPrompt, readSignal, type BotSignal } from './jobs/job-protocol.js';
export { JobBusyError, JobStore, type Job, type JobItem, type JobItemStatus, type JobStatus, type JobUsage, type JobHelper } from './jobs/job-store.js';
export { JobGoalError, JobRunner, JobTriesError, type JobRunnerOptions } from './jobs/job-runner.js';
export { createParkForPerson, type JobGodMode, type JobGodReport, type ParkAsk, type ParkForPerson } from './jobs/god-job.js';
export { botMayType, guardedField, type ButtonInfo, type FieldInfo, type GuardedField } from './browser/field-guard.js';
export { SCREEN_IDLE_MS, SCREEN_WAIT_MS, ScreenQueue, type ScreenQueueOptions, type ScreenTurn } from './browser/screen-queue.js';
export {
  RECORDED_ACTIONS,
  RECORDER_DRAIN_SCRIPT,
  RECORDER_PAGE_SCRIPT,
  RECORDER_STOP_SCRIPT,
  RECORDING_STEPS_MAX,
  RECORDING_TEXT_MAX,
  WorkflowRecorder,
  looksLikeCardNumber,
  recordedAddress,
  type RawRecordedEvent,
  type RecordOutcome,
  type RecordedAction,
  type RecordedStep,
  type RecordedTarget,
  type Recording,
} from './recording/workflow-recording.js';
export { draftSkillFromRecording, recordedStepText } from './recording/recording-skill.js';
export {
  KNOWN_STRICT_SITES,
  LEARNED_SITES_MAX,
  hostsInGoal,
  learnSite,
  looksBlocked,
  siteHost,
  siteWarningsFor,
} from './browser/site-warnings.js';
export {
  BOT_PARTITION,
  botAddressProblem,
  botMayOpen,
  botNetworkRules,
  NETWORK_RULES_MAX,
  networkRuleHost,
  NO_NETWORK_RULES,
  setBotNetworkRules,
} from './browser/address-policy.js';
export type { BotNetworkRules } from './browser/address-policy.js';
export {
  cleanCustomCas,
  CUSTOM_CA_MAX,
  customCaTrusts,
  UNKNOWN_AUTHORITY,
} from './browser/network-trust.js';
export type { CertCheck, CustomCa } from './browser/network-trust.js';
export {
  BROWSER_ASK_MAX,
  BROWSER_TARGET_MAX,
  BROWSER_TOOL_PREFIX,
  BROWSER_TYPE_MAX,
  BrowserTools,
  untrustedPageText,
  withBrowserTools,
  type BrowserToolsOptions,
  type ServedTools,
} from './browser/browser-tools.js';
export {
  BLANK,
  BotBrowser,
  BROWSER_READ_MAX,
  BrowserRefusedError,
  type BotBrowserOptions,
  type BrowserControl,
  type BrowserDriver,
  type BrowserLogEntry,
  type BrowserRefusal,
  type BrowserTab,
  type BrowserTabsDriver,
  BROWSER_TABS_MAX,
} from './browser/bot-browser.js';
export { BOT_PARTITION_PREFIX, botPartition, isBotIdForPartition, isBotPartition } from './browser/bot-partitions.js';
export {
  RESUME_FIELDS_MAX,
  RESUME_TEXT_MAX,
  keepableText,
  resumableUrl,
  type PageResume,
  type PageResumeField,
} from './browser/page-resume.js';
export {
  API_ANSWER_MAX,
  API_OPERATIONS_MAX,
  API_PLUGIN_PREFIX,
  API_SPEC_MAX_BYTES,
  ApiPluginError,
  ApiPluginTools,
  readApiPlugin,
  withApiPluginTools,
  type ApiOperation,
  type ApiPlugin,
  type ApiPluginAuth,
  type ApiPluginConfig,
  type ApiPluginToolsOptions,
} from './plugins/openapi-tools.js';
export {
  closedApp,
  PC_COORD_MAX,
  PC_KEY_MAX,
  PC_TYPE_MAX,
  PC_EXE,
  PcControl,
  PcRefusedError,
  PcDriverError,
  isNavKey,
  type PcAction,
  type PcApp,
  type PcClosedReason,
  type PcControlOptions,
  type PcDriver,
  type PcLogEntry,
  type PcRefusal,
} from './pc/pc-control.js';
export {
  LOOK_PART_MAX,
  PC_PICTURE_MAX,
  sensitiveScreen,
  splitLook,
  treeIsThin,
  type PcPicture,
  type PcShot,
  type SensitiveScreen,
} from './pc/screen-picture.js';
export {
  POINT_APP_MAX,
  POINT_KIND_MAX,
  POINT_NAME_MAX,
  POINT_TEXT_MAX,
  POINT_TITLE_MAX,
  pointExe,
  readPointed,
  type PcPointer,
  type PointEmptyReason,
  type PointMode,
  type PointOptions,
  type PointRead,
  type PointResult,
  type PointedItem,
} from './pc/pointing.js';
export {
  PC_TOOL_PREFIX,
  PcTools,
  PcUnavailableError,
  UNAVAILABLE_PC_DRIVER,
  untrustedScreenText,
  withPcTools,
  type PcToolsOptions,
} from './pc/pc-tools.js';
export {
  DELEGATE_BOT_NAME_MAX,
  DELEGATE_BUDGET_MAX,
  DELEGATE_PARALLEL,
  DELEGATE_PROMPT_MAX,
  DELEGATE_REPLY_MAX,
  DELEGATE_TASKS_MAX,
  DELEGATE_TITLE_MAX,
  DelegateError,
  Delegator,
  helperTitle,
  readBudget,
  readTasks,
  type DelegateErrorCode,
  type DelegateOutcome,
  type DelegateResult,
  type DelegateStatus,
  type DelegateTask,
  type DelegatorOptions,
} from './team/delegate.js';
export { DelegateTools, PASS_BROWSER_TOOL, TEAM_TOOL_PREFIX, withDelegateTools, type ScreenPass } from './team/delegate-tools.js';
export {
  HANDOFF_CONTEXT_MAX,
  HANDOFF_DONE_MAX,
  HANDOFF_FILE_PATH_MAX,
  HANDOFF_FILES_MAX,
  HANDOFF_GOAL_MAX,
  HANDOFF_TITLE_MAX,
  Handoff,
  HandoffError,
  briefText,
  filesInside,
  lowerLevel,
  readBrief,
  type HandoffBrief,
  type HandoffErrorCode,
  type HandoffOptions,
  type HandoffResult,
} from './team/handoff.js';
export {
  PIPELINE_OUTPUT_MAX,
  PIPELINE_SEND_BACKS,
  Pipeline,
  PipelineError,
  SEND_BACK,
  sentBack,
  stepTitle,
  type PipelineErrorCode,
  type PipelineOptions,
  type PipelineResult,
  type PipelineRole,
  type PipelineStatus,
  type PipelineStepOutcome,
  type PipelineStepStatus,
  type StartedPipeline,
} from './team/pipeline.js';
export { ModelTeamError, ModelTeams, TEAM_RUNS_LISTED, type ModelTeamErrorCode, type ModelTeamsOptions } from './team/model-teams.js';
export { allowedPick, checkTeam, pickProblem, planningPick, type RolePick, type RoleProblemCode, type TeamUse } from './team/team-check.js';
export { TeamFigures, spread, type RoleTaken, type TeamFiguresOptions } from './team/team-figures.js';
export {
  TeamRunner,
  TeamRunnerError,
  type PreparedRun,
  type TeamClock,
  type TeamOutcome,
  type TeamRunStatus,
  type TeamRunnerOptions,
} from './team/team-runner.js';
export { chatTeams, withTeams, type TeamEngineDeps } from './team/team-engine.js';
export { readAsk, readSendBack, type TeamTurn } from './team/role-brief.js';
export { ChatFamily, FAMILY_STEPS_MAX, type FamilyKind, type FamilyMember } from './team/family.js';
export {
  TEAM_ENGINE_ID,
  TeamRows,
  promptHash,
  type TeamRoleRow,
  type TeamRow,
  type TeamRowDraft,
  type TeamRunRow,
  type TeamTurnRow,
} from './team/team-rows.js';
export {
  parseSkillFile,
  renderSkillFile,
  SKILL_BODY_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_FILE,
  SKILL_NAME_MAX,
  SKILL_PROBLEM_CODES,
  isSpecSkillName,
  SkillError,
  skillProblem,
  SKILLS_MAX,
  SkillStore,
} from './skills/skill-store.js';
export type { ParsedSkill, Skill, SkillMeta, SkillOrigin, SkillProblemCode, SkillStoreOptions } from './skills/skill-store.js';
export { findSkills, SKILL_TOOL_PREFIX, SkillTools, SKILLS_FOUND_MAX, SKILLS_LISTED_MAX, withSkillTools } from './skills/skill-tools.js';
export { SKILL_ARCHIVE_DAYS, SKILL_STALE_DAYS, SkillCurator, skillIdle, skillIdleSince } from './skills/skill-curator.js';
export type { SkillCuratorOptions, SkillIdle } from './skills/skill-curator.js';
export { CLAUDE_IMPORT_SKILLS_MAX, readClaudeCodeFolder, readSkillPick, toSkillName } from './skills/claude-import.js';
export type { ClaudeImportReading, ClaudeImportSkill } from './skills/claude-import.js';
export type { SkillToolsOptions } from './skills/skill-tools.js';
export { BRIDGE_TOOL_PREFIX, dryRunSkill, rememberListedTools, toolsNamedIn } from './skills/skill-replay.js';
export type { ListedTools, SkillReplayProblem, SkillReplayResult } from './skills/skill-replay.js';
export { crc32, patchZip, readZip, writeZip, ZIP_PARTS_MAX, zipOpenSize } from './documents/zip.js';
export type { ZipPart } from './documents/zip.js';
export { isRtl, pdfUnsupported, writeDocument, writeDocx, writePdf, writePptx, xmlText } from './documents/write.js';
export type { DocumentWords } from './documents/write.js';
export { documentHolds, INSPECT_OPEN_MAX, inspectDocument } from './documents/inspect.js';
export { documentHtml, htmlText } from './documents/html.js';
export { pdfWords } from './documents/pdf-text.js';
export type { DocumentCheck } from './documents/inspect.js';
export { DOCUMENT_TOOL_PREFIX, DocumentNotFoundError, DocumentTools, withDocumentTools } from './documents/document-tools.js';
export type { DocumentToolsOptions } from './documents/document-tools.js';
export { MEETING_SERIES_LIST_MAX, MeetingStore } from './meetings/meeting-store.js';
export type { MeetingListed, MeetingRecordRefusal, MeetingRecorded } from './meetings/meeting-store.js';
export { MEETING_TOOL_PREFIX, MeetingTools, meetingStateText, withMeetingTools } from './meetings/meeting-tools.js';
export {
  ATTACH_KEEP_MAX,
  ATTACH_KEEP_MS,
  AttachmentNotFoundError,
  AttachmentStore,
  attachmentName,
  readAttachmentText,
  isImageName,
  imageFormatOf,
  sizeWords,
  FOLDER_LIST_MAX,
  type FolderEntry,
} from './attachments/attachment-store.js';
export { readAttachUrl, githubRepoOf, PAGE_BYTES_MAX, REPO_LIST_MAX, type AttachUrlRead, type AttachUrlOptions } from './attachments/attach-url.js';
export { draftSkillFromInstructions, SKILL_INSTRUCTIONS_MAX, skillNameFrom } from './skills/skill-draft.js';
export type { SkillDraft } from './skills/skill-draft.js';
export { routineSkillName, routineSkillText } from './skills/routine-skill.js';
export {
  isSlackSocketUrl,
  readOwnerAsk,
  SLACK_ANSWER_MAX,
  SLACK_APP_TOKEN_PATTERN,
  SLACK_ASK_MAX,
  SLACK_BOT_TOKEN_PATTERN,
  SLACK_RECONNECT_SECONDS,
  SLACK_THREADS_MAX,
  SLACK_USER_ID_PATTERN,
  SLACK_WORDS,
  slackAnswerText,
  SlackBridge,
} from './slack/slack-bridge.js';
export type {
  SlackBridgeOptions,
  SlackChat,
  SlackFailure,
  SlackFetch,
  SlackSocket,
  SlackState,
} from './slack/slack-bridge.js';
export { downloadBytes, findVoiceModel, isPinned, isVoiceDownloadHost, VOICE_MODELS } from './voice/models.js';
export type { VoiceFileRole, VoiceModel, VoiceModelFile, VoiceModelKind } from './voice/models.js';
export { VoiceDownloadFailed, VoiceModelStore } from './voice/model-store.js';
export type { DownloadProgress, VoiceDownloadError, VoiceModelStoreOptions } from './voice/model-store.js';
export { recognizerConfig, VoiceError, VoiceService } from './voice/voice-service.js';
export type {
  Transcriber,
  TranscriberFactory,
  VoiceModelPaths,
  VoiceServiceOptions,
  VoiceSettingsStore,
} from './voice/voice-service.js';
// P7-B4: a chat's own git worktree, its diffs (whole copy and per turn), commit, apply and discard.
export {
  WorktreeManager,
  type PushProblem,
  type RemoteState,
  type ShareSource,
  type ShareSourceProblem,
  type WorktreeManagerOptions,
} from './coding/worktree-manager.js';
export {
  classifyRemoteFailure,
  githubGitEnv,
  githubPushUrl,
  githubRemoteUrl,
  openGithubPullRequest,
  parseGithubRemote,
  type GithubRemoteProblem,
  type GithubRepoRef,
  type OpenPullRequestOptions,
  type PullRequestResult,
} from './coding/github-remote.js';
export { TURN_SNAPSHOT_WAIT_MS, withWorktreeTurns, type TurnSnapshots } from './coding/worktree-turns.js';
export { parseUnifiedDiff, unquoteGitPath, type ParseLimits, type ParsedDiff } from './coding/diff-parse.js';
export { FolderSnapshots, type FolderSnapshotsOptions, type RestoreProblem, type SnapshotInfo, type SnapshotProblem, type SnapshotRestored, type SnapshotTaken } from './coding/folder-snapshots.js';
export { GitUnavailableError, runGit, type GitResult, type GitRunOptions } from './coding/git.js';
export {
  buildRepoMap,
  parseGitignore,
  REPO_MAP_DEFAULT_BUDGET,
  REPO_MAP_MAX_BUDGET,
  REPO_MAP_MIN_BUDGET,
  REPO_MAP_TOOL,
  RepoMapPathError,
  RepoMapTools,
  topLevelNames,
  withRepoMapTools,
  type RepoMap,
  type RepoMapOptions,
  type RepoMapToolsOptions,
} from './coding/repo-map.js';
export { keepLine, trimCommandOutput, type CommandOutput, type TrimmedOutput } from './coding/output-trim.js';
export {
  defaultTerminalShell,
  killPidTree,
  TERMINAL_BUFFER_MAX,
  TERMINAL_KILL_WAIT_MS,
  TERMINAL_READ_WAIT_MS,
  TerminalManager,
  terminalEnv,
  type PtyProcess,
  type PtySpawn,
  type PtySpawnOptions,
  type TerminalEvent,
  type TerminalManagerOptions,
  type TerminalOpenResult,
  type TerminalShell,
} from './coding/terminal-manager.js';
export {
  readTelegramMessage,
  TELEGRAM_ANSWER_MAX,
  TELEGRAM_ASK_MAX,
  TELEGRAM_CHAT_ID_PATTERN,
  TELEGRAM_POLL_SECONDS,
  TELEGRAM_RETRY_SECONDS,
  TELEGRAM_STALE_SECONDS,
  TELEGRAM_TOKEN_PATTERN,
  TELEGRAM_WORDS,
  telegramAnswerText,
  TelegramBridge,
} from './telegram/telegram-bridge.js';
export type {
  TelegramBridgeOptions,
  TelegramChat,
  TelegramFailure,
  TelegramFetch,
  TelegramMessage,
  TelegramState,
} from './telegram/telegram-bridge.js';
export {
  TELEGRAM_PAIR_ALPHABET,
  TELEGRAM_PAIR_CODE_LENGTH,
  TELEGRAM_PAIR_MINUTES,
  TELEGRAM_PAIR_TRIES,
  TelegramPairing,
} from './telegram/telegram-pairing.js';
export type { TelegramPairAttempt, TelegramPairCode, TelegramPairingOptions } from './telegram/telegram-pairing.js';
export { telegramChat } from './telegram/telegram-chat.js';
export type { TelegramChatOptions, TelegramRouteTarget } from './telegram/telegram-chat.js';
export {
  OwnServerClientError,
  createOwnServerClient,
  formatPairingText,
  generateDeviceKey,
  pairWithOwnServer,
  parsePairingText,
  type DeviceKey,
  type OwnServerAddress,
  type OwnServerClient,
  type OwnServerClientErrorCode,
  type OwnServerDevice,
} from './own-server/own-server-client.js';
// Accounts and handover (owner, 2026-12-17).
export { AccountStore, AccountStoreError, type AccountRecord, type AccountStoreErrorCode, type PlanStateReader } from './accounts/account-store.js';
export {
  AccountSwitcher,
  type AccountPick,
  type AccountPickInput,
  type AccountRouting,
  type AccountSwitcherOptions,
} from './accounts/account-switch.js';
export { buildHandover, handoverPrompt, scrub, HANDOVER_MAX_CHARS, type HandoverGit, type HandoverInput } from './accounts/handover.js';
export { PROFILE_ENV, profileEnv } from './accounts/profiles.js';
// Trophies and the season pass (2026-12-17): earned by real results, kept on this PC.
export { TROPHY_NOTES_MAX, TrophyError, TrophyStore } from './trophies/trophy-store.js';
export type { RoutineFiringNote } from './trophies/trophy-store.js';
export { CHALLENGES, seasonAt, TRACK, TROPHIES } from './trophies/catalog.js';
export { CLEAN_MONTH_DAYS, CLEAN_MONTH_RUNS } from './trophies/evidence.js';
// Machines (owner, 2026-12-19): where a bot works (this PC, WSL, a server over SSH, a container).
export { MachineStore, MachineStoreError, type MachineStoreErrorCode } from './machines/machine-store.js';
export {
  MachineUnsupportedError,
  POSIX_RUN,
  PROBE_DONE,
  machineCwd,
  machineLaunch,
  machineProbe,
  machineTerminal,
  parseProbe,
  parseWslList,
  problemOf,
  runsPrograms,
  shQuote,
  sshOptions,
  toWslPath,
  type MachineCommand,
} from './machines/machine-command.js';
export { MACHINE_CHECK_MS, checkMachine, listWslDistros, localClis, runCommand, type CommandOutput as MachineCommandOutput, type MachineCheckDeps } from './machines/machine-probe.js';
export { MachineEngines, launcherFor, type EngineLauncher, type MachineEnginesOptions } from './machines/machine-engines.js';
export { MachineExec, type MachineExecDeps, type MachineRunOptions, type MachineRunResult } from './machines/machine-exec.js';
export { MachineCopies, exportRegistryKeys, pruneRegistryKeys, type CopyProblem, type MachineCopiesOptions, type MachineCopy, type MachineRestored } from './machines/system-record.js';
// Feature packages (2026-12-24): each one exports from its own index.
export * from './boards/index.js';
export * from './sheets/index.js';
export * from './library/index.js';
export * from './research/index.js';
export * from './pictures/index.js';
export * from './workspace-tools/index.js';
