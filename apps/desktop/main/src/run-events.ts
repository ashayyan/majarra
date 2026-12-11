import {
  RUN_EVENT_CHANNEL,
  THREAD_UPDATED_CHANNEL,
  parseRunEventPayload,
  parseThreadUpdatedPayload,
  type IpcIssue,
  type RunEventPayload,
  type ThreadUpdatedPayload,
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
 * thread.updated schema check. The preload does not expose this channel yet.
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
