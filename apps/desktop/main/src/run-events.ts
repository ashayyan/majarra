import { RUN_EVENT_CHANNEL, parseRunEventPayload, type IpcIssue, type RunEventPayload } from '@majarra/shared';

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
    for (const target of getTargets()) {
      if (target.isDestroyed()) continue;
      try {
        target.send(RUN_EVENT_CHANNEL, parsed.payload);
      } catch {
        // A window closing mid-send must not stop the others.
      }
    }
  };
}
