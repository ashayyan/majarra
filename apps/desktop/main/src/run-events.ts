import {
  AUDIT_APPENDED_CHANNEL,
  JOB_UPDATED_CHANNEL,
  ROUTINE_FIRED_CHANNEL,
  RUN_EVENT_CHANNEL,
  THREAD_UPDATED_CHANNEL,
  USAGE_UPDATED_CHANNEL,
  UPDATES_CHANGED_CHANNEL,
  parseAuditAppendedPayload,
  parseJobUpdatedPayload,
  parseRoutineFiredPayload,
  parseRunEventPayload,
  parseThreadUpdatedPayload,
  parseUsageUpdatedPayload,
  parseUpdatesChangedPayload,
  type AuditEvent,
  type IpcIssue,
  type JobView,
  type RoutineFiredPayload,
  type RunEventPayload,
  type ThreadUpdatedPayload,
  type UsageUpdatedPayload,
  type UpdateStatus,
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
