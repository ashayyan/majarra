import {
  AUDIT_APPENDED_CHANNEL,
  JOB_UPDATED_CHANNEL,
  ROUTINE_FIRED_CHANNEL,
  RUN_EVENT_CHANNEL,
  THREAD_UPDATED_CHANNEL,
  USAGE_UPDATED_CHANNEL,
  UPDATES_CHANGED_CHANNEL,
  BOARD_CHANGED_CHANNEL,
  FILES_CHANGED_CHANNEL,
  TEAM_UPDATED_CHANNEL,
  THREAD_CHANGED_CHANNEL,
  SIDE_EVENT_CHANNEL,
  TOOL_OUTPUT_CHANNEL,
  parseAuditAppendedPayload,
  parseJobUpdatedPayload,
  parseRoutineFiredPayload,
  parseRunEventPayload,
  parseThreadUpdatedPayload,
  parseUsageUpdatedPayload,
  parseUpdatesChangedPayload,
  parseBoardChangedPayload,
  parseFilesChangedPayload,
  parseTeamUpdatedPayload,
  parseThreadChangedPayload,
  parseSideEventPayload,
  parseToolOutputPayload,
  type AuditEvent,
  type IpcIssue,
  type JobView,
  type RoutineFiredPayload,
  type RunEventPayload,
  type ThreadUpdatedPayload,
  type UsageUpdatedPayload,
  type UpdateStatus,
  type BoardChangedPayload,
  type FilesChangedPayload,
  type TeamLive,
  type ThreadChangedPayload,
  type SideEventPayload,
  type ToolOutputPayload,
} from '@majarra/shared';

/** The slice of Electron's WebContents this module needs. */
export interface PushTarget {
  isDestroyed(): boolean;
  send(channel: string, payload: unknown): void;
}

export interface RunEventSenderOptions {
  /** Main-side log hook for a payload that failed the schema. Gets issue codes only. */
  onDrop?: (issues: readonly IpcIssue[]) => void;
}

/**
 * The orchestrator's sink: validate each payload against the run.event schema, then push it to
 * every live window. Synchronous, so events leave in the order the orchestrator emits them.
 */
export function createRunEventSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: RunEventPayload) => void {
  return (payload) => {
    const parsed = parseRunEventPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), RUN_EVENT_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window that a thread's row changed (P1.5-B6: a generated title), after the
 * thread.updated schema check. The preload exposes it as onThreadUpdated.
 */
export function createThreadUpdatedSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: ThreadUpdatedPayload) => void {
  return (payload) => {
    const parsed = parseThreadUpdatedPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), THREAD_UPDATED_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window today's usage totals after a ledger rollup (P1-B5), after the
 * usage.updated schema check. The preload exposes it as onUsageUpdated.
 */
export function createUsageUpdatedSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: UsageUpdatedPayload) => void {
  return (payload) => {
    const parsed = parseUsageUpdatedPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), USAGE_UPDATED_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window that a routine fired or its run settled (P5-B1, AC10: the in-app
 * notification), after the routine.fired schema check. The preload exposes it as onRoutineFired.
 */
export function createRoutineFiredSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: RoutineFiredPayload) => void {
  return (payload) => {
    const parsed = parseRoutineFiredPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), ROUTINE_FIRED_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window about an audit log entry just written (P4-F1: the logbook's live feed),
 * after the audit.appended schema check. The preload exposes it as onAuditAppended.
 */
export function createAuditAppendedSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: AuditEvent) => void {
  return (payload) => {
    const parsed = parseAuditAppendedPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), AUDIT_APPENDED_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window that a job changed (P11-F1: the job view), after the job.updated schema
 * check. The preload exposes it as onJobUpdated.
 */
export function createJobUpdatedSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: JobView) => void {
  return (payload) => {
    const parsed = parseJobUpdatedPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), JOB_UPDATED_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window the update status changed (P5-B3, automatic updates), after the
 * updates.changed schema check. The preload exposes it as onUpdatesChanged.
 */
export function createUpdatesChangedSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: UpdateStatus) => void {
  return (payload) => {
    const parsed = parseUpdatesChangedPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), UPDATES_CHANGED_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window that a board changed, by the person or a bot, after the
 * board.changed schema check. The preload exposes it as onBoardChanged.
 */
export function createBoardChangedSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: BoardChangedPayload) => void {
  return (payload) => {
    const parsed = parseBoardChangedPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), BOARD_CHANGED_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window that an open book or the library changed, after the
 * files.changed schema check. The preload exposes it as onFilesChanged.
 */
export function createFilesChangedSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: FilesChangedPayload) => void {
  return (payload) => {
    const parsed = parseFilesChangedPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), FILES_CHANGED_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window how a chat's team stands, after the
 * team.updated schema check. The preload exposes it as onTeamUpdated.
 */
export function createTeamUpdatedSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: TeamLive) => void {
  return (payload) => {
    const parsed = parseTeamUpdatedPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), TEAM_UPDATED_CHANNEL, parsed.payload);
  };
}

/**
 * Tell every live window which part of a chat to read again, after the
 * thread.changed schema check. The preload exposes it as onThreadChanged.
 */
export function createThreadChangedSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: ThreadChangedPayload) => void {
  return (payload) => {
    const parsed = parseThreadChangedPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), THREAD_CHANGED_CHANNEL, parsed.payload);
  };
}

/**
 * Pass a side question's answer to every live window as it is written, after the
 * side.event schema check. The preload exposes it as onSideEvent.
 */
export function createSideEventSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: SideEventPayload) => void {
  return (payload) => {
    const parsed = parseSideEventPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), SIDE_EVENT_CHANNEL, parsed.payload);
  };
}

/**
 * Pass a running command's output, already masked, to every live window, after the
 * run.toolOutput schema check. The preload exposes it as onToolOutput.
 */
export function createToolOutputSender(
  getTargets: () => readonly PushTarget[],
  options: RunEventSenderOptions = {},
): (payload: ToolOutputPayload) => void {
  return (payload) => {
    const parsed = parseToolOutputPayload(payload);
    if (!parsed.ok) {
      options.onDrop?.(parsed.issues);
      return;
    }
    pushToAll(getTargets(), TOOL_OUTPUT_CHANNEL, parsed.payload);
  };
}

function pushToAll(targets: readonly PushTarget[], channel: string, payload: unknown): void {
  for (const target of targets) {
    if (target.isDestroyed()) continue;
    try {
      target.send(channel, payload);
    } catch {
      // A window closing mid-send must not stop the others.
    }
  }
}
