import type { UsageLedger } from '@majarra/core';
import type { UsageUpdatedPayload } from '@majarra/shared';

export interface UsageNotifierOptions {
  ledger: Pick<UsageLedger, 'runChanged' | 'today'>;
  /** Pushes today's totals on usage.updated (createUsageUpdatedSender). */
  send: (payload: UsageUpdatedPayload) => void;
  log: (entry: { event: 'usage-rollup-failed' }) => void;
}

/**
 * P1-B5: called when a run ended, when OTel rows landed for a run (often after its `result`), or
 * when a background job wrote usage (runId null). Rolls that day up again in the ledger, then
 * pushes today's totals so the header refreshes. Never throws; a failure is logged by code only
 * (SQLite errors can carry paths) and redone by the next rollup of that day.
 */
export function createUsageNotifier(options: UsageNotifierOptions): (runId: string | null) => void {
  return (runId) => {
    let today: UsageUpdatedPayload;
    try {
      options.ledger.runChanged(runId);
      today = options.ledger.today();
    } catch {
      options.log({ event: 'usage-rollup-failed' });
      return;
    }
    try {
      options.send(today);
    } catch {
      // A closed window must not affect the ledger.
    }
  };
}

/**
 * P2-B5: what the OTLP receiver calls when OTel rows land for a run. Rolls the day up (as
 * createUsageNotifier does), then asks the orchestrator to check that run against its bot's
 * daily budget, so a run that crossed its cap mid-turn stops between steps. The orchestrator is
 * looked up late: the receiver starts before it exists. Never throws.
 */
export function createOtlpUsageHandler(
  usageChanged: (runId: string | null) => void,
  orchestrator: () => { checkBudget(runId: string): boolean } | null,
): (runId: string | null) => void {
  return (runId) => {
    usageChanged(runId);
    if (runId === null) return;
    try {
      orchestrator()?.checkBudget(runId);
    } catch {
      // The budget check must never break the receiver.
    }
  };
}
