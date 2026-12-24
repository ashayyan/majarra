import { z } from 'zod';
import { boardRequestSchemas } from './board.js';
import { chatEssentialsRequestSchemas } from './chat-essentials.js';
import { libraryRequestSchemas } from './library.js';
import { modelToolsRequestSchemas } from './model-tools.js';
import { TEAM_EFFORTS } from './model-team.js';
import { AVAILABLE_BOT_ENGINES } from './bot.js';
import { secretOk } from './paste.js';
import { sheetRequestSchemas } from './sheets.js';
import { orchestraRequestSchemas } from './team-live.js';
import { MAX_CLIPBOARD_TEXT, type IpcChannelName } from './channels.js';
import { auditRequestSchemas } from './audit.js';
import { memoryRequestSchemas } from './memory.js';
import { offerRequestSchemas } from './offers.js';
import { briefRequestSchemas } from './brief.js';
import { updateRequestSchemas } from './updates.js';
import { learnRequestSchemas } from './learn.js';
import { queueRequestSchemas } from './queue.js';
import { worktreeRequestSchemas } from './worktree.js';
import { terminalRequestSchemas } from './terminal.js';
import { attachmentIdsSchema, attachmentRequestSchemas } from './attachments.js';
import { documentRequestSchemas } from './documents.js';
import { botFileRequestSchemas } from './bot-files.js';
import { recordingRequestSchemas } from './recording.js';
import { botSessionRequestSchemas } from './bot-sessions.js';
import { pipelineRequestSchemas } from './pipeline.js';
import { modelTeamRequestSchemas } from './model-team.js';
import { botRequestSchemas, CHAT_MODES, isBotModelId } from './bot.js';
import { botPackRequestSchemas } from './bot-pack.js';
import { roomRequestSchemas } from './room.js';
import { routineRequestSchemas } from './routine.js';
import { jobRequestSchemas } from './job.js';
import { agentsRequestSchemas } from './agents.js';
import { siteWarningsRequestSchemas } from './site-warnings.js';
import { connectionRequestSchemas } from './connection.js';
import { catalogueRequestSchemas } from './catalogue.js';
import { phoneRequestSchemas } from './phone.js';
import { slackRequestSchemas } from './slack.js';
import { telegramRequestSchemas } from './telegram.js';
import { ownServerRequestSchemas } from './own-server.js';
import { gmailClientRequestSchemas } from './gmail-client.js';
import { githubClientRequestSchemas } from './github-client.js';
import { slackClientRequestSchemas } from './slack-client.js';
import { localMcpRequestSchemas } from './local-mcp.js';
import { apiProviderRequestSchemas } from './api-providers.js';
import { devinRequestSchemas } from './devin.js';
import { accountRequestSchemas } from './accounts.js';
import { meetingRequestSchemas } from './meetings.js';
import { trophyRequestSchemas } from './trophies.js';
import { browserRequestSchemas } from './browser.js';
import { composerRequestSchemas } from './composer.js';
import { pcRequestSchemas } from './pc.js';
import { machineRequestSchemas } from './machine.js';
import { godModeRequestSchemas } from './god-mode.js';
import { askBarRequestSchemas } from './ask-bar.js';
import { yesRulesRequestSchemas } from './yes-rules.js';
import { alwaysAllowRequestSchemas } from './always-allow.js';
import { publicCheckRequestSchemas } from './public-check.js';
import { skillsRequestSchemas } from './skills.js';
import { deepLinkRequestSchemas } from './deep-link.js';
import { secretRequestSchemas } from './secret.js';
import { backgroundSettingsSchema, botToBotSettingSchema, tokenSavingsSchema, notificationSettingsSchema, onboardingStateSchema } from './settings.js';
import { usageRequestSchemas } from './usage.js';
import { voiceRequestSchemas } from './voice.js';
import type { IpcResponses } from './thread.js';
import { THREAD_PAGE_MAX } from './tool.js';

/** Upper bounds keep a misbehaving renderer from pushing huge payloads into main. */
const MAX_TITLE = 200;
const MAX_TEXT = 32_000;
const MAX_NONCE = 64;

const threadId = z.uuid();
const MAX_ID = 128;

/**
 * Request schemas for every channel the renderer may invoke.
 * Objects are strict: unknown keys are rejected, not stripped.
 * v0: thread.* are stubs; their handlers land with the thread model.
 */
export const ipcRequestSchemas = {
  'app.ping': z.strictObject({ nonce: z.string().max(MAX_NONCE).optional() }),
  // No arguments: main decides which CLI to probe, so the renderer can never name a program.
  'engine.detect': z.strictObject({}),
  // P3-B6: which optional engine CLIs are on PATH; main decides where to look.
  'engine.installed': z.strictObject({}),
  // The person's chats; `archived`: the archived ones instead (Settings), the last one put away on top.
  'thread.list': z.strictObject({ archived: z.boolean().optional() }),
  // A thread may belong to a bot (P2-B1): its turns carry that bot's role prompt and model. Or to
  // a room (P2-B2): each message goes to the members it @mentions, else to the room's lead.
  // A chat may pick its own mode and model when it starts (owner, 2026-12-11); a room's members
  // keep their own.
  'thread.create': z
    .strictObject({
      title: z.string().trim().min(1).max(MAX_TITLE),
      botId: z.uuid().optional(),
      roomId: z.uuid().optional(),
      mode: z.enum(CHAT_MODES).optional(),
      model: z.string().refine(isBotModelId, { message: 'Not a model id' }).optional(),
    })
    .refine((t) => t.botId === undefined || t.roomId === undefined, { message: 'A thread has a bot or a room, not both' })
    .refine((t) => t.roomId === undefined || (t.mode === undefined && t.model === undefined), { message: 'A room keeps its members\' modes and models' }),
  // One bounded page of history (P1.5-F2): the newest `limit` messages, or those just before the
  // `before` message. A cursor needs a page size. Without either, the whole thread (main's callers).
  'thread.get': z
    .strictObject({
      threadId,
      limit: z.int().min(1).max(THREAD_PAGE_MAX).optional(),
      before: z.uuid().optional(),
      around: z.uuid().optional(),
    })
    .refine((p) => (p.before === undefined && p.around === undefined) || p.limit !== undefined, { message: 'A cursor needs a page size' })
    .refine((p) => p.before === undefined || p.around === undefined, { message: 'One cursor at a time' }),
  'thread.send': z.strictObject({
    threadId,
    // Must contain something besides whitespace; the text itself is kept as typed.
    text: z.string().max(MAX_TEXT).refine((t) => t.trim().length > 0, { message: 'Message is empty' }),
    // P12-O3: files attached through attach.pick, by id. Their text goes as outside text.
    attachments: attachmentIdsSchema.optional(),
    // Add the research note to this one turn.
    research: z.literal(true).optional(),
    secretOk,
  }),
  // P7-B1 "edit from here": a new chat with the messages before `messageId` (one of the person's
  // own in this thread), then `text` sent in it. The original chat is not changed.
  'thread.fork': z.strictObject({
    threadId,
    messageId: z.uuid(),
    text: z.string().max(MAX_TEXT).refine((t) => t.trim().length > 0, { message: 'Message is empty' }).optional(),
    secretOk,
  }),
  // P8-F2 `/model`: a plain chat's model for its later messages; null goes back to the default.
  'thread.setModel': z.strictObject({
    threadId,
    model: z.string().refine(isBotModelId, { message: 'Not a model id' }).nullable(),
    // Left out: unchanged. null: the bot's own engine, or the engine's own level.
    engine: z.enum(AVAILABLE_BOT_ENGINES).nullable().optional(),
    effort: z.enum(TEAM_EFFORTS).nullable().optional(),
  }),
  // A chat's mode after its first message; null: the bot's level, or a plain chat's default. Not a room's chat.
  'thread.setMode': z.strictObject({
    threadId,
    mode: z.enum(CHAT_MODES).nullable(),
  }),
  // The approval id comes from the approval_request event; main finds its run, so no runId here.
  'approval.decide': z.strictObject({
    approvalId: z.string().min(1).max(MAX_ID),
    decision: z.enum(['approve', 'deny']),
    // P12-L2: with approve, also save an Always allow rule for the scope approval.alwaysOffer named.
    always: z.literal(true).optional(),
  }),
  // First-run onboarding (P5-F2): where the person is, and whether it is finished or skipped.
  'settings.getOnboarding': z.strictObject({}),
  'settings.setOnboarding': onboardingStateSchema,
  // Bots bringing each other in by @mention (P12-H5). On by default.
  'settings.getBotToBot': z.strictObject({}),
  'settings.setBotToBot': botToBotSettingSchema,
  // P9-F1: ways to save tokens (the tool-output store), off by default.
  'settings.getTokenSavings': z.strictObject({}),
  'settings.setTokenSavings': tokenSavingsSchema,
  // P12-F3: which moments notify on this PC, and quiet hours.
  'settings.getNotifications': z.strictObject({}),
  'settings.setNotifications': notificationSettingsSchema,
  // P5-B6: keep working when the window is closed; start with the computer, in the background.
  'settings.getBackground': z.strictObject({}),
  'settings.setBackground': backgroundSettingsSchema,
  // The renderer painted a run's first text (P1.5-B5). Main stamps the time on its own clock.
  'run.reportPaint': z.strictObject({ runId: z.string().min(1).max(MAX_ID) }),
  // Start the thread's engine process ahead of its next message (P1.5-B4). Only the thread id:
  // main picks the config, and nothing here can carry a prompt.
  'engine.prewarm': z.strictObject({ threadId }),
  // The thread's approvals still waiting on the person (P1-B9), so the chat view can show their
  // cards again after a thread switch or reload. Only the thread id.
  'approval.listPending': z.strictObject({ threadId, family: z.literal(true).optional() }),
  // An opened tool row's full input (P1.5-F2). Only the tool run id from the history page.
  'tool.get': z.strictObject({ toolRunId: z.uuid() }),
  // Kill switch (P1-B7): stop every run, background job and engine process. No arguments.
  'run.stopAll': z.strictObject({}),
  // Esc in a thread (P1-B7): cancel that thread's running turn. The renderer knows the thread,
  // not always the run (a reply may not have streamed its first event yet).
  'run.cancel': z.strictObject({ threadId }),
  // Secret store (P0-B5): save, delete, list and check by label. Nothing reads a value back over
  // IPC; secret.put's value is never logged (issues carry paths and codes only).
  ...secretRequestSchemas,
  // Usage ledger (P1-B5): today's totals, per-run usage of a thread, and a per-day series.
  ...usageRequestSchemas,
  // Voice input (P12-B3): settings, model download, and turning one hold's samples into text.
  ...voiceRequestSchemas,
  // Memory (P2-B3): list, add, edit (supersede) and forget facts, per user or bot scope.
  ...memoryRequestSchemas,
  ...offerRequestSchemas,
  ...briefRequestSchemas,
  // P5-B3: checking for a newer published version. Off by default; never downloads anything.
  ...updateRequestSchemas,
  ...learnRequestSchemas,
  ...queueRequestSchemas,
  // P7-B4: a chat's own git worktree, its diff, commit on its branch, apply and discard on a second press.
  ...worktreeRequestSchemas,
  // P7-B6: the person's own terminal in a coding chat's worktree.
  ...terminalRequestSchemas,
  ...attachmentRequestSchemas,
  // Documents a bot delivered, reviewed and edited before keeping (P12-O3b).
  ...documentRequestSchemas,
  // Sign-ins the bots' browser remembers (P12-M1): site names only.
  ...botSessionRequestSchemas,
  // Files a bot remembers (P12-M1b): names only; main keeps where they are.
  ...botFileRequestSchemas,
  ...recordingRequestSchemas,
  // Pipelines (P12-H4): bots in order, each step in a chat of its own.
  ...pipelineRequestSchemas,
  // Model teams (2026-12-17): roles with their own engine, model, effort and cap, run as a pipeline.
  ...modelTeamRequestSchemas,
  // Bots (P2-B1): list, get, create, update and delete (archive when the bot has history).
  ...botRequestSchemas,
  // Bot packs (P12-B13): export chosen bots, read a pack before importing, import at Ask every time.
  ...botPackRequestSchemas,
  // Rooms (P2-B2): list, get, create, update (name, members, lead) and delete.
  ...roomRequestSchemas,
  // Audit log (P4-B3): read-only pages, newest first. Nothing over IPC writes or deletes an entry.
  ...auditRequestSchemas,
  // Routines (P5-B1): CRUD, run now, and one-sentence schedule parsing.
  ...routineRequestSchemas,
  // Goal mode (P11-B1, P11-F1): start a job on a thread, read it, answer its question, stop it.
  ...jobRequestSchemas,
  // Agents (2026-12-19): how many helpers a chat's bot may start, and how many at once.
  ...agentsRequestSchemas,
  // Sites in a job's goal that often stop automated browsers (P12-D3).
  ...siteWarningsRequestSchemas,
  // Connector sign-ins (P6-B2): list, connect in the person's browser, revoke one or all.
  ...connectionRequestSchemas,
  // Connector catalogue (P11-B3, P11-F3): search the copy on the device, refresh it from the registry.
  ...catalogueRequestSchemas,
  // Job news on the phone (P11-B2): read and save the push settings, send a test push.
  ...phoneRequestSchemas,
  // Bots in Slack (P12-I1): settings, tokens from the clipboard into the vault, forget them.
  ...slackRequestSchemas,
  // Messaging gateway v1 (P8-B6): Telegram settings, token from the clipboard, pairing a chat.
  ...telegramRequestSchemas,
  // Majarra on the person's own server (P10-B5): pair from the clipboard, send keys and routines, forget.
  ...ownServerRequestSchemas,
  // Gmail with the person's own Google client (P6-B5): client id, secret from the clipboard into the vault, sign in, revoke.
  ...gmailClientRequestSchemas,
  // GitHub with the person's own OAuth app (P6-B3): client id, device-flow sign-in, cancel, revoke.
  ...githubClientRequestSchemas,
  // Slack with the person's own Slack app (P6-B3): client id, PKCE sign-in in the browser, revoke.
  ...slackClientRequestSchemas,
  // Local MCP servers (P6-B1 stdio): added, confirmed and changed only by the person; values pasted into the vault.
  ...localMcpRequestSchemas,
  // Model APIs (P3-F1): keys from the clipboard into the vault, the model each runs, a health check.
  ...apiProviderRequestSchemas,
  // Devin (owner, 2026-12-17): the person's Devin token from the clipboard into the vault, and a check.
  ...devinRequestSchemas,
  // Accounts and handover (owner, 2026-12-17): accounts in order, limits, switches with HANDOVER.md.
  ...accountRequestSchemas,
  ...meetingRequestSchemas,
  // Majarra's own browser (P11-B9): watch it, take and hand back control, close it, place the view.
  ...browserRequestSchemas,
  // The composer (2026-12-19): a chat's apps, the file viewer, and a bot's sandboxed HTML visual.
  ...composerRequestSchemas,
  // Control of the PC (P11-B10): allowed apps per bot, start and stop. Only the person sets these.
  ...pcRequestSchemas,
  // God mode (2026-12-17): turned on only by the person, behind a warning and a typed phrase.
  ...godModeRequestSchemas,
  // The ask bar (P12-B1): its hotkey setting, and close / submit from the bar itself.
  ...askBarRequestSchemas,
  // Which actions need a yes (P12-L1). Spend and passwords always ask.
  ...yesRulesRequestSchemas,
  ...alwaysAllowRequestSchemas,
  ...publicCheckRequestSchemas,
  ...skillsRequestSchemas,
  // Deep links (P12-I5): a link that arrived before the window could listen.
  ...deepLinkRequestSchemas,
  // Trophies and the season pass (2026-12-17): read, mark seen, wear a cosmetic reward.
  ...trophyRequestSchemas,
  // Machines (2026-12-19): where a bot works (this PC, WSL, a server over SSH, a container). Only the person sets these.
  ...machineRequestSchemas,
  ...orchestraRequestSchemas,
  ...boardRequestSchemas,
  ...sheetRequestSchemas,
  ...libraryRequestSchemas,
  ...chatEssentialsRequestSchemas,
  ...modelToolsRequestSchemas,
} as const satisfies Record<IpcChannelName, z.ZodType>;

// Fails to compile if a schema exists for a name that channels.ts does not list.
const _namesCoverSchemas: IpcChannelName = '' as keyof typeof ipcRequestSchemas;
void _namesCoverSchemas;

export type IpcChannel = keyof typeof ipcRequestSchemas;
export type IpcRequest<C extends IpcChannel> = z.output<(typeof ipcRequestSchemas)[C]>;
export type IpcResponseData<C extends IpcChannel> = IpcResponses[C];

// Fails to compile if a channel has a request schema but no response type, or the reverse.
const _responsesCoverChannels: [IpcChannel, keyof IpcResponses] = ['' as keyof IpcResponses, '' as IpcChannel];
void _responsesCoverChannels;

export const IPC_CHANNELS: readonly IpcChannel[] = Object.freeze(
  Object.keys(ipcRequestSchemas) as IpcChannel[],
);

export function isIpcChannel(value: unknown): value is IpcChannel {
  return typeof value === 'string' && Object.hasOwn(ipcRequestSchemas, value);
}

export type IpcErrorCode = 'UNKNOWN_CHANNEL' | 'INVALID_PAYLOAD';

export type IpcParseResult =
  | { [C in IpcChannel]: { ok: true; channel: C; payload: IpcRequest<C> } }[IpcChannel]
  | { ok: false; error: { code: IpcErrorCode; message: string; issues?: IpcIssue[] } };

/** Issue summary without input values, so rejected payloads never echo back into logs. */
export interface IpcIssue {
  path: string;
  code: string;
}

/**
 * Validate a renderer request. Main must call this before dispatching any handler.
 * Never throws; errors carry only codes and paths, never the payload.
 */
export function parseIpcRequest(channel: unknown, payload: unknown): IpcParseResult {
  if (!isIpcChannel(channel)) {
    return { ok: false, error: { code: 'UNKNOWN_CHANNEL', message: 'Channel is not allowlisted' } };
  }
  const result = ipcRequestSchemas[channel].safeParse(payload);
  if (!result.success) {
    return {
      ok: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: `Invalid payload for ${channel}`,
        issues: result.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      },
    };
  }
  return { ok: true, channel, payload: result.data } as IpcParseResult;
}

const clipboardWriteSchema = z.strictObject({ text: z.string().min(1).max(MAX_CLIPBOARD_TEXT) });

export type ClipboardWriteParseResult =
  | { ok: true; text: string }
  | { ok: false; error: { code: 'INVALID_PAYLOAD'; message: string; issues: IpcIssue[] } };

/** Validate a clipboard.writeText request. Never throws; errors never carry the text. */
export function parseClipboardWrite(payload: unknown): ClipboardWriteParseResult {
  const result = clipboardWriteSchema.safeParse(payload);
  if (!result.success) {
    return {
      ok: false,
      error: {
        code: 'INVALID_PAYLOAD',
        message: 'Invalid payload for clipboard.writeText',
        issues: result.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      },
    };
  }
  return { ok: true, text: result.data.text };
}
