import {
  BOT_BUDGET_REACHED,
  CAP_REACHED_CODES,
  IPC_CHANNELS,
  MAX_BOTS,
  MAX_ROUTINES_PER_TARGET,
  type BotBudgetFigures,
  type CapReachedCode,
  type SpendingCapFigures,
  type BotErrorCode,
  type RoomErrorCode,
  type RoutineErrorCode,
  type JobErrorCode,
  type ConnectionErrorCode,
  type CatalogueErrorCode,
  type PhoneErrorCode,
  type ApiProviderErrorCode,
  type SlackErrorCode,
  type TelegramErrorCode,
  type OwnServerIpcError,
  type GmailClientErrorCode,
  type GithubClientErrorCode,
  type SlackClientErrorCode,
  type LocalMcpErrorCode,
  type VoiceErrorCode,
  parseIpcRequest,
  type IpcChannel,
  type IpcIssue,
  type IpcRequest,
  type IpcResponseData,
  SECRET_IN_TEXT,
  type TeamErrorCode,
  type MachineErrorCode,
  type GodErrorCode,
  type ChatErrorCode,
  type PastedSecretKind,
} from '@majarra/shared';
import { guardRequest, SecretInTextError } from './paste-gate.js';

export type IpcHandlers = {
  [C in IpcChannel]: (payload: IpcRequest<C>) => Promise<IpcResponseData<C>>;
};

export type IpcResponseErrorCode =
  | 'UNKNOWN_CHANNEL'
  | 'INVALID_PAYLOAD'
  | 'FORBIDDEN_SENDER'
  | 'NOT_IMPLEMENTED'
  | 'NOT_FOUND'
  | 'BUSY'
  | 'SECRET_STORE_UNAVAILABLE'
  | BotErrorCode
  | typeof BOT_BUDGET_REACHED
  | CapReachedCode
  | RoomErrorCode
  | RoutineErrorCode
  | JobErrorCode
  | ConnectionErrorCode
  | CatalogueErrorCode
  | PhoneErrorCode
  | SlackErrorCode
  | TelegramErrorCode
  | OwnServerIpcError
  | GmailClientErrorCode
  | GithubClientErrorCode
  | SlackClientErrorCode
  | LocalMcpErrorCode
  | ApiProviderErrorCode
  | TeamErrorCode
  | VoiceErrorCode
  | MachineErrorCode
  | GodErrorCode
  | ChatErrorCode
  | typeof SECRET_IN_TEXT
  | 'INTERNAL';

export type IpcResponse =
  | { ok: true; data: unknown }
  | {
      ok: false;
      error: {
        code: IpcResponseErrorCode;
        message: string;
        issues?: IpcIssue[];
        /** BOT_BUDGET_REACHED only (P2-B5): which bot, its cap and today's spend, for the UI's message. */
        budget?: BotBudgetFigures;
        /** ROOM_CAP_REACHED (and ROUTINE_CAP_REACHED, P5-B1) only (P2-B7): which scope, its cap and today's spend. */
        cap?: SpendingCapFigures;
        /** SECRET_IN_TEXT only: what kinds of secret the words hold, never the words. */
        secrets?: PastedSecretKind[];
      };
    };

export type IpcDispatcher = (channel: unknown, payload: unknown) => Promise<IpcResponse>;

/** Thrown by handlers when the record a request names does not exist. Carries no input. */
export class NotFoundError extends Error {
  constructor() {
    super('Not found');
    this.name = 'NotFoundError';
  }
}

/** Thrown when the thread already has a reply running. */
export class BusyError extends Error {
  constructor() {
    super('Busy');
    this.name = 'BusyError';
  }
}

/** Thrown by secret.* handlers when OS encryption is missing, so nothing can be stored (P0-B5). */
export class SecretUnavailableError extends Error {
  constructor() {
    super('Secure storage is not available');
    this.name = 'SecretUnavailableError';
  }
}

/** Thrown by bot.* handlers for a broken team rule (P2-B1): too many bots, or a name in use. */
export class BotRuleError extends Error {
  constructor(readonly code: BotErrorCode) {
    super(code);
    this.name = 'BotRuleError';
  }
}

/**
 * Thrown by thread.send when the thread's bot is at or over its daily budget (P2-B5). Carries
 * only the bot id and two amounts, already checked against the shared schema.
 */
export class BudgetReachedError extends Error {
  constructor(readonly budget: BotBudgetFigures) {
    super('The bot reached its daily budget');
    this.name = 'BudgetReachedError';
  }
}

/**
 * Thrown by thread.send when the room (or another cap scope) is at or over its daily cap
 * (P2-B7). Carries only the scope, its id and two amounts, already checked against the shared schema.
 */
export class CapReachedError extends Error {
  constructor(readonly cap: SpendingCapFigures) {
    super(`The ${cap.scope} reached today's cap`);
    this.name = 'CapReachedError';
  }
}

const BOT_RULE_MESSAGES: Record<BotErrorCode, string> = {
  BOT_LIMIT: `A team has at most ${MAX_BOTS} bots`,
  BOT_NAME_TAKEN: 'Another bot already has that name',
  BOT_PACK_INVALID: 'Not a bot pack Majarra can read',
  BOT_PACK_SECRET: 'The pack holds something shaped like a secret',
};

/** Thrown by room.* and thread.send for a broken room rule (P2-B2). */
export class RoomRuleError extends Error {
  constructor(readonly code: RoomErrorCode) {
    super(code);
    this.name = 'RoomRuleError';
  }
}

const ROOM_RULE_MESSAGES: Record<RoomErrorCode, string> = {
  ROOM_LEAD_NOT_MEMBER: 'The lead must be a member of the room',
  ROOM_EMPTY: 'The room has no members',
};

/** Thrown by routine.* for a broken routine rule or a schedule that cannot be used (P5-B1). */
export class RoutineRuleError extends Error {
  constructor(readonly code: RoutineErrorCode) {
    super(code);
    this.name = 'RoutineRuleError';
  }
}

const ROUTINE_RULE_MESSAGES: Record<RoutineErrorCode, string> = {
  ROUTINE_LIMIT: `At most ${MAX_ROUTINES_PER_TARGET} routines per bot or room`,
  SCHEDULE_NOT_UNDERSTOOD: 'The schedule was not understood',
  SCHEDULE_OUT_OF_RANGE: 'The schedule is out of range',
};

/** Thrown by job.start when the thread already has an unfinished job (P11-F1). */
export class JobRuleError extends Error {
  constructor(readonly code: JobErrorCode) {
    super(code);
    this.name = 'JobRuleError';
  }
}

const JOB_RULE_MESSAGES: Record<JobErrorCode, string> = {
  JOB_OPEN: 'This thread already has an unfinished job',
};

/** Thrown by connection.connect when a sign-in did not finish (P6-B2). Carries a code only. */
export class ConnectionRuleError extends Error {
  constructor(readonly code: ConnectionErrorCode) {
    super(code);
    this.name = 'ConnectionRuleError';
  }
}

const CONNECTION_RULE_MESSAGES: Record<ConnectionErrorCode, string> = {
  CONNECT_DENIED: 'The sign-in was refused or closed',
  CONNECT_TIMEOUT: 'The sign-in took too long',
  CONNECT_BUSY: 'Another sign-in is still open',
  CONNECT_UNSUPPORTED: 'This server does not offer a sign-in this app can use',
  CONNECT_FAILED: 'The server could not be reached or answered wrongly',
};

/** Thrown by catalogue.refresh when the registry could not be read (P11-B3). Carries a code only. */
export class CatalogueRuleError extends Error {
  constructor(readonly code: CatalogueErrorCode) {
    super(code);
    this.name = 'CatalogueRuleError';
  }
}

const CATALOGUE_RULE_MESSAGES: Record<CatalogueErrorCode, string> = {
  CATALOGUE_UNAVAILABLE: 'The connector list could not be read just now',
};

/** Thrown by phone.test when the push did not go through (P11-B2). Carries a code only. */
export class PhoneRuleError extends Error {
  constructor(readonly code: PhoneErrorCode) {
    super(code);
    this.name = 'PhoneRuleError';
  }
}

/** Thrown by slack.set and slack.pasteToken (P12-I1). Carries a code only, never clipboard text. */
export class SlackRuleError extends Error {
  constructor(readonly code: SlackErrorCode) {
    super(code);
    this.name = 'SlackRuleError';
  }
}

/** Thrown by gmailClient.* (P6-B5). Carries a code only, never clipboard text. */
export class GmailClientRuleError extends Error {
  constructor(readonly code: GmailClientErrorCode) {
    super(code);
    this.name = 'GmailClientRuleError';
  }
}

/** Thrown by githubClient.* (P6-B3). Carries a code only, never GitHub's own words. */
export class GithubClientRuleError extends Error {
  constructor(readonly code: GithubClientErrorCode) {
    super(code);
    this.name = 'GithubClientRuleError';
  }
}

/** Thrown by slackClient.* (P6-B3). Carries a code only, never Slack's own words. */
export class SlackClientRuleError extends Error {
  constructor(readonly code: SlackClientErrorCode) {
    super(code);
    this.name = 'SlackClientRuleError';
  }
}

const SLACK_CLIENT_RULE_MESSAGES: Record<SlackClientErrorCode, string> = {
  SLACK_NEEDS_CLIENT: 'Add the Slack client id first',
  SLACK_BAD_CLIENT: 'Slack does not know this client id',
  SLACK_PORT_BUSY: 'Another program holds the sign-in port',
};

const GITHUB_CLIENT_RULE_MESSAGES: Record<GithubClientErrorCode, string> = {
  GITHUB_NEEDS_CLIENT: 'Add the GitHub client id first',
  GITHUB_DEVICE_FLOW_OFF: 'Device flow is not enabled for this GitHub app',
  GITHUB_BAD_CLIENT: 'GitHub does not know this client id',
};

const GMAIL_CLIENT_RULE_MESSAGES: Record<GmailClientErrorCode, string> = {
  GMAIL_CLIPBOARD_EMPTY: 'Nothing is copied',
  GMAIL_SECRET_SHAPE: 'What is copied is not a Google client secret',
  GMAIL_NEEDS_CLIENT: 'Add the Google client id and paste its secret first',
};

/** Thrown by apiProviders.* (P3-F1). Carries a code only, never clipboard text. */
export class ApiProviderRuleError extends Error {
  constructor(readonly code: ApiProviderErrorCode) {
    super(code);
    this.name = 'ApiProviderRuleError';
  }
}

const API_PROVIDER_RULE_MESSAGES: Record<ApiProviderErrorCode, string> = {
  API_PROVIDER_UNKNOWN: 'Majarra does not know that model API',
  API_PROVIDER_NO_KEY_NEEDED: 'A model server on this PC takes no key',
  API_PROVIDER_CLIPBOARD_EMPTY: 'Nothing is copied',
  API_PROVIDER_KEY_SHAPE: 'What is copied is not a key for that model API',
  API_PROVIDER_VAULT_CLOSED: 'Keys cannot be saved while the vault is closed',
};

const SLACK_RULE_MESSAGES: Record<SlackErrorCode, string> = {
  SLACK_CLIPBOARD_EMPTY: 'Nothing is copied',
  SLACK_TOKEN_SHAPE: 'What is copied is not that Slack token',
  SLACK_NEEDS_OWNER: 'Add your Slack member ID first',
  SLACK_NEEDS_TOKENS: 'Paste both Slack tokens first',
};

/** Thrown by localMcp.* (local MCP servers). Carries a code only, never what was typed or copied. */
export class LocalMcpRuleError extends Error {
  constructor(readonly code: LocalMcpErrorCode) {
    super(code);
    this.name = 'LocalMcpRuleError';
  }
}

const LOCAL_MCP_RULE_MESSAGES: Record<LocalMcpErrorCode, string> = {
  LOCAL_MCP_COMMAND: 'That program cannot be started this way',
  LOCAL_MCP_CWD: 'That folder is not there',
  LOCAL_MCP_ENV_NAME: 'That variable name cannot be used',
  LOCAL_MCP_SECRET_IN_ARGS: 'A key goes in a variable, not in the command line',
  LOCAL_MCP_CONFIRM_EXPIRED: 'Show the command line again and confirm it',
  LOCAL_MCP_TOO_MANY: 'Too many local servers',
  LOCAL_MCP_CLIPBOARD_EMPTY: 'Nothing is copied',
  LOCAL_MCP_VALUE_SHAPE: 'What is copied is not one value',
  LOCAL_MCP_NOT_FOUND: 'No such local server',
  LOCAL_MCP_VAULT_CLOSED: 'Secure storage is not available on this device',
};

/** Thrown by the team.* handlers (model teams). Carries a code only, never a goal or a pack's text. */
export class TeamRuleError extends Error {
  constructor(readonly code: TeamErrorCode) {
    super(code);
    this.name = 'TeamRuleError';
  }
}

const TEAM_RULE_MESSAGES: Record<TeamErrorCode, string> = {
  TEAMS_FULL: 'There are as many teams as Majarra keeps',
  ENGINE_NOT_ALLOWED: 'One of the roles uses an engine or model Majarra may not run',
  PACK_INVALID: 'Not a team pack Majarra can read',
  PACK_SECRET: 'The pack holds something shaped like a secret',
};

/** Thrown by the voice.* handlers (P12-B3). Carries a code only, never what was said. */
export class VoiceRuleError extends Error {
  constructor(readonly code: VoiceErrorCode) {
    super(code);
    this.name = 'VoiceRuleError';
  }
}

const VOICE_RULE_MESSAGES: Record<VoiceErrorCode, string> = {
  VOICE_NOT_READY: 'Voice input is not ready',
  VOICE_NOT_AVAILABLE: 'This speech model is not available yet',
  VOICE_BUSY: 'A speech model is still downloading',
  VOICE_FAILED: 'The speech could not be turned into text',
};

/** Thrown by telegram.* (P8-B6). Carries a code only, never clipboard text. */
export class TelegramRuleError extends Error {
  constructor(readonly code: TelegramErrorCode) {
    super(code);
    this.name = 'TelegramRuleError';
  }
}

const TELEGRAM_RULE_MESSAGES: Record<TelegramErrorCode, string> = {
  TELEGRAM_CLIPBOARD_EMPTY: 'Nothing is copied',
  TELEGRAM_TOKEN_SHAPE: 'What is copied is not a Telegram bot token',
  TELEGRAM_NEEDS_TOKEN: 'Paste the Telegram bot token first',
  TELEGRAM_NEEDS_ON: 'Turn Telegram on first',
  TELEGRAM_TARGET_GONE: 'That bot or room is gone',
};

/** Thrown by ownServer.* (P10-B5). Carries a code only, never the pairing text or a key. */
export class OwnServerRuleError extends Error {
  constructor(readonly code: OwnServerIpcError) {
    super(code);
    this.name = 'OwnServerRuleError';
  }
}

const OWN_SERVER_RULE_MESSAGES: Record<OwnServerIpcError, string> = {
  OWN_SERVER_CLIPBOARD_EMPTY: 'Nothing is copied',
  OWN_SERVER_TEXT_SHAPE: 'What is copied is not a pairing text',
  OWN_SERVER_PAIRED: 'A server is already paired; remove it first',
  OWN_SERVER_NOT_PAIRED: 'No server is paired',
  OWN_SERVER_UNREACHABLE: 'The server could not be reached',
  OWN_SERVER_WRONG_SERVER: 'The server at that address is not the one that printed the text',
  OWN_SERVER_PAIRING_REFUSED: 'The pairing text was refused; print a new one',
  OWN_SERVER_DEVICE_GONE: 'The server no longer knows this PC',
  OWN_SERVER_NO_KEY: 'This PC has no key for that provider',
  OWN_SERVER_ENGINE: 'Only routines of a bot on a model API can run on your server',
  OWN_SERVER_EVENT: 'A routine started by an event cannot run on your server',
  OWN_SERVER_SKILL: 'A routine that uses a saved skill cannot run on your server; the skill stays on this PC',
  OWN_SERVER_REFUSED: 'The server refused that',
};

const PHONE_RULE_MESSAGES: Record<PhoneErrorCode, string> = {
  PHONE_UNREACHABLE: 'The push server could not be reached',
  PHONE_REFUSED: 'The push server refused the message',
  PHONE_TIMEOUT: 'The push server took too long',
};

/** Thrown by machine.* (2026-12-19). Carries a code only, never a path or a host. */
export class MachineRuleError extends Error {
  constructor(readonly code: MachineErrorCode) {
    super(code);
    this.name = 'MachineRuleError';
  }
}

const MACHINE_RULE_MESSAGES: Record<MachineErrorCode, string> = {
  MACHINE_LIMIT: 'There are as many machines as Majarra keeps',
  MACHINE_KEY_FILE: 'There is no file at that key path',
};

/** Thrown by godMode.enable when the session cannot be turned on as asked. Carries a code only. */
export class GodRuleError extends Error {
  constructor(readonly code: GodErrorCode) {
    super(code);
    this.name = 'GodRuleError';
  }
}

const GOD_RULE_MESSAGES: Record<GodErrorCode, string> = {
  NOT_THAT_PLACE: 'That computer is not on the list any more',
  NO_PROGRAMS_THERE: 'Majarra cannot run programs on that computer',
  ENGINE_NEEDS_YOU: 'No engine of this chat may work that long without you',
};

/** Thrown by the chat, plan and side question handlers for a rule of the chat. Carries a code only. */
export class ChatRuleError extends Error {
  constructor(readonly code: ChatErrorCode) {
    super(code);
    this.name = 'ChatRuleError';
  }
}

const CHAT_RULE_MESSAGES: Record<ChatErrorCode, string> = {
  CHAT_NOT_ALLOWED: 'This chat belongs to a room, a team or a helper',
  ENGINE_NOT_CONNECTED: 'That engine is not connected',
  PLAN_CONFLICT: 'There is a newer plan',
  PLAN_MODE_ON: 'Plan mode is on in this chat',
};

/** Thrown by stub handlers whose feature has not landed yet. */
export class NotImplementedError extends Error {
  constructor(channel: string) {
    super(`${channel} is not implemented yet`);
    this.name = 'NotImplementedError';
  }
}

export interface DispatcherOptions {
  /** Main-side error sink. Receives the raw error; the renderer never does. */
  onError?: (channel: IpcChannel, error: unknown) => void;
  /** The person's words were held back for a key in them, before the channel's handler ran. */
  onHeld?: (channel: IpcChannel) => void;
}

/**
 * Single entry point for renderer requests: every call is validated by
 * parseIpcRequest before a handler runs, and handler errors are reduced to a code.
 */
export function createIpcDispatcher(handlers: IpcHandlers, options: DispatcherOptions = {}): IpcDispatcher {
  const missing = IPC_CHANNELS.filter((c) => typeof handlers[c] !== 'function');
  if (missing.length > 0) {
    throw new Error(`Missing IPC handlers: ${missing.join(', ')}`);
  }

  return async (channel, payload) => {
    const parsed = parseIpcRequest(channel, payload);
    if (!parsed.ok) return { ok: false, error: parsed.error };

    const handler = handlers[parsed.channel] as (p: unknown) => Promise<unknown>;
    try {
      guardRequest(parsed.channel, parsed.payload);
      return { ok: true, data: await handler(parsed.payload) };
    } catch (error) {
      if (error instanceof NotImplementedError) {
        return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Not implemented yet' } };
      }
      if (error instanceof NotFoundError) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'Not found' } };
      }
      if (error instanceof BusyError) {
        return { ok: false, error: { code: 'BUSY', message: 'A reply is still running' } };
      }
      if (error instanceof BudgetReachedError) {
        const { botId, capUsd, spentUsd } = error.budget;
        return {
          ok: false,
          error: { code: BOT_BUDGET_REACHED, message: 'The bot reached its daily budget', budget: { botId, capUsd, spentUsd } },
        };
      }
      if (error instanceof CapReachedError) {
        const { scope, scopeId, capUsd, spentUsd } = error.cap;
        return {
          ok: false,
          error: { code: CAP_REACHED_CODES[scope], message: `The ${scope} reached today's cap`, cap: { scope, scopeId, capUsd, spentUsd } },
        };
      }
      if (error instanceof BotRuleError) {
        return { ok: false, error: { code: error.code, message: BOT_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof RoomRuleError) {
        return { ok: false, error: { code: error.code, message: ROOM_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof RoutineRuleError) {
        return { ok: false, error: { code: error.code, message: ROUTINE_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof JobRuleError) {
        return { ok: false, error: { code: error.code, message: JOB_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof ConnectionRuleError) {
        return { ok: false, error: { code: error.code, message: CONNECTION_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof CatalogueRuleError) {
        return { ok: false, error: { code: error.code, message: CATALOGUE_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof PhoneRuleError) {
        return { ok: false, error: { code: error.code, message: PHONE_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof ApiProviderRuleError) {
        return { ok: false, error: { code: error.code, message: API_PROVIDER_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof LocalMcpRuleError) {
        return { ok: false, error: { code: error.code, message: LOCAL_MCP_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof SlackRuleError) {
        return { ok: false, error: { code: error.code, message: SLACK_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof TelegramRuleError) {
        return { ok: false, error: { code: error.code, message: TELEGRAM_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof OwnServerRuleError) {
        return { ok: false, error: { code: error.code, message: OWN_SERVER_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof GmailClientRuleError) {
        return { ok: false, error: { code: error.code, message: GMAIL_CLIENT_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof GithubClientRuleError) {
        return { ok: false, error: { code: error.code, message: GITHUB_CLIENT_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof SlackClientRuleError) {
        return { ok: false, error: { code: error.code, message: SLACK_CLIENT_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof MachineRuleError) {
        return { ok: false, error: { code: error.code, message: MACHINE_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof TeamRuleError) {
        return { ok: false, error: { code: error.code, message: TEAM_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof VoiceRuleError) {
        return { ok: false, error: { code: error.code, message: VOICE_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof GodRuleError) {
        return { ok: false, error: { code: error.code, message: GOD_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof ChatRuleError) {
        return { ok: false, error: { code: error.code, message: CHAT_RULE_MESSAGES[error.code] } };
      }
      if (error instanceof SecretInTextError) {
        options.onHeld?.(parsed.channel);
        return { ok: false, error: { code: SECRET_IN_TEXT, message: 'The message holds something shaped like a secret', secrets: [...error.secrets] } };
      }
      if (error instanceof SecretUnavailableError) {
        return {
          ok: false,
          error: { code: 'SECRET_STORE_UNAVAILABLE', message: 'Secure storage is not available on this device' },
        };
      }
      options.onError?.(parsed.channel, error);
      return { ok: false, error: { code: 'INTERNAL', message: 'Request failed' } };
    }
  };
}

/** The slice of Electron's ipcMain this module needs, so it can be tested without Electron. */
export interface IpcMainLike<E> {
  handle(channel: string, listener: (event: E, payload: unknown) => Promise<IpcResponse>): void;
}

/** Register one ipcMain handler per allowlisted channel, gated on the sender. */
export function registerIpcHandlers<E>(
  ipcMain: IpcMainLike<E>,
  dispatch: IpcDispatcher,
  isTrustedSender: (event: E) => boolean,
): void {
  for (const channel of IPC_CHANNELS) {
    ipcMain.handle(channel, async (event, payload) => {
      if (!isTrustedSender(event)) {
        return { ok: false, error: { code: 'FORBIDDEN_SENDER', message: 'Sender is not trusted' } };
      }
      return dispatch(channel, payload);
    });
  }
}
