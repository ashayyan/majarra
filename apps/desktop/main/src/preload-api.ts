import type { IpcChannel, IpcRequest } from '@majarra/shared';
import {
  ASK_BAR_DRAFT_CHANNEL,
  AUDIT_APPENDED_CHANNEL,
  DEEP_LINK_CHANNEL,
  UPDATES_CHANGED_CHANNEL,
  BOARD_CHANGED_CHANNEL,
  FILES_CHANGED_CHANNEL,
  TEAM_UPDATED_CHANNEL,
  THREAD_CHANGED_CHANNEL,
  SIDE_EVENT_CHANNEL,
  TOOL_OUTPUT_CHANNEL,
  IPC_CHANNEL_NAMES,
  JOB_UPDATED_CHANNEL,
  MAX_CLIPBOARD_TEXT,
  ROUTINE_FIRED_CHANNEL,
  RUN_EVENT_CHANNEL,
  THREAD_UPDATED_CHANNEL,
  USAGE_UPDATED_CHANNEL,
  isIpcChannelName,
} from '@majarra/shared/channels';

export type InvokeFn = (channel: IpcChannel, payload: unknown) => Promise<unknown>;

/** Listen on a push channel; returns the unsubscribe. The handler gets the payload only. */
export type SubscribeFn = (
  channel:
    | typeof RUN_EVENT_CHANNEL
    | typeof THREAD_UPDATED_CHANNEL
    | typeof USAGE_UPDATED_CHANNEL
    | typeof ROUTINE_FIRED_CHANNEL
    | typeof AUDIT_APPENDED_CHANNEL
    | typeof JOB_UPDATED_CHANNEL
    | typeof ASK_BAR_DRAFT_CHANNEL
    | typeof DEEP_LINK_CHANNEL
    | typeof UPDATES_CHANGED_CHANNEL
    | typeof BOARD_CHANGED_CHANNEL
    | typeof FILES_CHANGED_CHANNEL
    | typeof TEAM_UPDATED_CHANNEL
    | typeof THREAD_CHANGED_CHANNEL
    | typeof SIDE_EVENT_CHANNEL
    | typeof TOOL_OUTPUT_CHANNEL,
  handler: (payload: unknown) => void,
) => () => void;

/** Sends { text } on clipboard.writeText; main validates it again. */
export type CopyFn = (payload: { text: string }) => Promise<unknown>;

const refuseCopy: CopyFn = async () => ({ ok: false });

export interface RendererApi {
  readonly channels: readonly IpcChannel[];
  invoke<C extends IpcChannel>(channel: C, payload: IpcRequest<C>): Promise<unknown>;
  /**
   * Receive run.event payloads ({ threadId, event }) in seq order. Main validated them with
   * runEventPayloadSchema before sending. Returns an unsubscribe function.
   */
  onRunEvent(listener: (payload: unknown) => void): () => void;
  /**
   * Receive thread.updated payloads ({ threadId, title }): a thread's row changed in main, e.g. a
   * generated title. Main validated them with threadUpdatedPayloadSchema. Returns an unsubscribe.
   */
  onThreadUpdated(listener: (payload: unknown) => void): () => void;
  /**
   * Receive usage.updated payloads (today's totals, as usage.today answers) after each ledger
   * rollup (P1-B5). Main validated them with usageTodaySchema. Returns an unsubscribe.
   */
  onUsageUpdated(listener: (payload: unknown) => void): () => void;
  /**
   * Receive routine.fired payloads (P5-B1, AC10): a routine fired (running, refused, skipped or
   * missed) or its run settled. Main validated them with routineFiredPayloadSchema. Returns an
   * unsubscribe.
   */
  onRoutineFired(listener: (payload: unknown) => void): () => void;
  /**
   * Receive audit.appended payloads (P4-F1): one audit log entry just written, redacted, in the
   * audit.list shape. Main validated them with auditEventSchema. Returns an unsubscribe.
   */
  onAuditAppended(listener: (payload: unknown) => void): () => void;
  /**
   * Receive job.updated payloads (P11-F1): a goal-mode job's whole view after any change of its
   * state. Main validated them with jobViewSchema. Returns an unsubscribe.
   */
  onJobUpdated(listener: (payload: unknown) => void): () => void;
  /**
   * Receive askBar.draft payloads ({ text }, P12-B1): text typed in the ask bar, for a new chat's
   * draft. Main validated them with askBarDraftPayloadSchema. Returns an unsubscribe.
   */
  onAskBarDraft(listener: (payload: unknown) => void): () => void;
  /**
   * Receive deepLink.open payloads (P12-I5): a `majarra://` link the OS handed Majarra, already
   * checked with parseDeepLink. It names something to open, never something to run. Returns an
   * unsubscribe.
   */
  onDeepLink(listener: (payload: unknown) => void): () => void;
  /**
   * Receive updates.changed payloads (P5-B3, automatic updates): the whole update status, pushed on
   * every change (checking, downloading, ready to restart). Returns an unsubscribe.
   */
  onUpdatesChanged(listener: (payload: unknown) => void): () => void;
  /** Receive board.changed payloads ({ boardId, rev, by, threadId, tileId }): a board changed, by the person or a bot. Returns an unsubscribe. */
  onBoardChanged(listener: (payload: unknown) => void): () => void;
  /** Receive files.changed payloads: an open book's new state, or word that the library changed. Returns an unsubscribe. */
  onFilesChanged(listener: (payload: unknown) => void): () => void;
  /** Receive team.updated payloads: how a chat's team and helpers stand now, as team.live answers it. Returns an unsubscribe. */
  onTeamUpdated(listener: (payload: unknown) => void): () => void;
  /** Receive thread.changed payloads ({ threadId, what }): read that part of the chat again. Returns an unsubscribe. */
  onThreadChanged(listener: (payload: unknown) => void): () => void;
  /** Receive side.event payloads: a side question's answer as it is written, in seq order. Returns an unsubscribe. */
  onSideEvent(listener: (payload: unknown) => void): () => void;
  /** Receive run.toolOutput payloads: a piece of a running command's output, masked and never stored. Returns an unsubscribe. */
  onToolOutput(listener: (payload: unknown) => void): () => void;
  /**
   * Copy plain text to the system clipboard through main. Resolves true when it was copied,
   * false otherwise (never rejects). Text must be 1 to MAX_CLIPBOARD_TEXT characters.
   */
  copyText(text: string): Promise<boolean>;
}

/**
 * The only object the renderer sees (window.majarra). It refuses channels off the
 * allowlist locally; main validates again, since the renderer is never trusted.
 */
export function createRendererApi(invoke: InvokeFn, subscribe: SubscribeFn, copy: CopyFn = refuseCopy): RendererApi {
  return Object.freeze({
    channels: IPC_CHANNEL_NAMES,
    invoke: async (channel: IpcChannel, payload: unknown) => {
      if (!isIpcChannelName(channel)) {
        return { ok: false, error: { code: 'UNKNOWN_CHANNEL', message: 'Channel is not allowlisted' } };
      }
      return invoke(channel, payload);
    },
    onRunEvent: (listener: (payload: unknown) => void) => listen(subscribe, RUN_EVENT_CHANNEL, listener),
    onThreadUpdated: (listener: (payload: unknown) => void) => listen(subscribe, THREAD_UPDATED_CHANNEL, listener),
    onUsageUpdated: (listener: (payload: unknown) => void) => listen(subscribe, USAGE_UPDATED_CHANNEL, listener),
    onRoutineFired: (listener: (payload: unknown) => void) => listen(subscribe, ROUTINE_FIRED_CHANNEL, listener),
    onAuditAppended: (listener: (payload: unknown) => void) => listen(subscribe, AUDIT_APPENDED_CHANNEL, listener),
    onJobUpdated: (listener: (payload: unknown) => void) => listen(subscribe, JOB_UPDATED_CHANNEL, listener),
    onAskBarDraft: (listener: (payload: unknown) => void) => listen(subscribe, ASK_BAR_DRAFT_CHANNEL, listener),
    onDeepLink: (listener: (payload: unknown) => void) => listen(subscribe, DEEP_LINK_CHANNEL, listener),
    onUpdatesChanged: (listener: (payload: unknown) => void) => listen(subscribe, UPDATES_CHANGED_CHANNEL, listener),
    onBoardChanged: (listener: (payload: unknown) => void) => listen(subscribe, BOARD_CHANGED_CHANNEL, listener),
    onFilesChanged: (listener: (payload: unknown) => void) => listen(subscribe, FILES_CHANGED_CHANNEL, listener),
    onTeamUpdated: (listener: (payload: unknown) => void) => listen(subscribe, TEAM_UPDATED_CHANNEL, listener),
    onThreadChanged: (listener: (payload: unknown) => void) => listen(subscribe, THREAD_CHANGED_CHANNEL, listener),
    onSideEvent: (listener: (payload: unknown) => void) => listen(subscribe, SIDE_EVENT_CHANNEL, listener),
    onToolOutput: (listener: (payload: unknown) => void) => listen(subscribe, TOOL_OUTPUT_CHANNEL, listener),
    copyText: async (text: string): Promise<boolean> => {
      if (typeof text !== 'string' || text.length === 0 || text.length > MAX_CLIPBOARD_TEXT) return false;
      try {
        const res = (await copy({ text })) as { ok?: unknown } | null;
        return res?.ok === true;
      } catch {
        return false;
      }
    },
  });
}

/** Subscribe one renderer listener on a push channel; a throwing listener never breaks delivery. */
function listen(
  subscribe: SubscribeFn,
  channel: Parameters<SubscribeFn>[0],
  listener: (payload: unknown) => void,
): () => void {
  if (typeof listener !== 'function') throw new TypeError('listener must be a function');
  let off: (() => void) | null = subscribe(channel, (payload) => {
    try {
      listener(payload);
    } catch {
      // A renderer bug must not break delivery of later events.
    }
  });
  return () => {
    off?.();
    off = null;
  };
}
