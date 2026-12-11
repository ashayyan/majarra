import {
  ApprovalNotFoundError,
  ThreadBusyError,
  ThreadNotFoundError,
  type Orchestrator,
  type ThreadStore,
} from '@majarra/core';
import {
  engineDetectSchema,
  pendingApprovalSchema,
  type EngineDetectResult,
  type PendingApproval,
} from '@majarra/shared';
import { BusyError, NotFoundError, NotImplementedError, type IpcHandlers } from './ipc-router.js';
import type { LocaleSettings } from './locale.js';

export { BusyError, NotFoundError, NotImplementedError };

export interface HandlerContext {
  appVersion: string;
  /** Local thread storage. Without it, thread.* answer NOT_IMPLEMENTED. */
  threads?: ThreadStore;
  /** When given, thread.send also starts a run whose events stream out on run.event. */
  orchestrator?: Orchestrator;
  /** Probes the user's engine CLI (P1-B3). Without it, engine.detect answers NOT_IMPLEMENTED. */
  detectEngine?: () => Promise<EngineDetectResult>;
  /** The saved UI language (D21). Without it, settings.* answer NOT_IMPLEMENTED. */
  locale?: LocaleSettings;
  /**
   * E2E builds only (P1.5-Q1): awaited before a first paint is recorded, to seed a slow paint
   * path and prove the CI speed budget fails. main.ts passes it only when __MAJARRA_E2E__.
   */
  beforePaintReport?: (() => Promise<void>) | undefined;
}

/** Only state and version cross to the renderer, whatever the detector returned. */
function safeDetectResult(raw: EngineDetectResult): EngineDetectResult {
  const parsed = engineDetectSchema.safeParse({ state: raw.state, version: raw.version });
  return parsed.success ? parsed.data : { state: 'not_installed' };
}

/** Only the card fields cross to the renderer (P1-B9); an entry of the wrong shape is dropped. */
function safePendingApprovals(raw: readonly PendingApproval[]): PendingApproval[] {
  return raw.flatMap(({ approvalId, runId, toolCallId, tool, summary, risk }) => {
    const parsed = pendingApprovalSchema.safeParse({ approvalId, runId, toolCallId, tool, summary, risk });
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

  const localeSettings = ctx.locale;
  const getLocale: IpcHandlers['settings.getLocale'] = localeSettings
    ? async () => ({ locale: localeSettings.get() })
    : notYet('settings.getLocale');
  const setLocale: IpcHandlers['settings.setLocale'] = localeSettings
    ? async ({ locale }) => ({ locale: localeSettings.set(locale) })
    : notYet('settings.setLocale');

  // Kill switch and Esc (P1-B7): with no orchestrator nothing runs, so there is nothing to stop.
  // run.stopAll never throws to the renderer: a stop that failed still answers.
  const orch = ctx.orchestrator;
  const stopAll: IpcHandlers['run.stopAll'] = async () => {
    if (!orch) return { stopped: 0 };
    try {
      return await orch.stopAll();
    } catch {
      return { stopped: 0 };
    }
  };
  const cancelRun: IpcHandlers['run.cancel'] = async ({ threadId }) => ({
    cancelled: orch ? orch.cancelThread(threadId) : false,
  });

  const threads = ctx.threads;
  if (!threads) {
    return {
      'app.ping': ping,
      'engine.detect': detect,
      'settings.getLocale': getLocale,
      'settings.setLocale': setLocale,
      'thread.list': notYet('thread.list'),
      'thread.create': notYet('thread.create'),
      'thread.get': notYet('thread.get'),
      'thread.send': notYet('thread.send'),
      'approval.decide': notYet('approval.decide'),
      'run.reportPaint': notYet('run.reportPaint'),
      'engine.prewarm': notYet('engine.prewarm'),
      'approval.listPending': notYet('approval.listPending'),
      'run.stopAll': stopAll,
      'run.cancel': cancelRun,
    };
  }

  const orchestrator = ctx.orchestrator;
  const decide: IpcHandlers['approval.decide'] = orchestrator
    ? async ({ approvalId, decision }) => {
        try {
          return { approvalId, decision: await orchestrator.decide(approvalId, decision) };
        } catch (error) {
          // Unknown, already decided or timed out: the card is stale.
          if (error instanceof ApprovalNotFoundError) throw new NotFoundError();
          throw error;
        }
      }
    : notYet('approval.decide');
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
    ? async ({ threadId }) => {
        try {
          return { approvals: safePendingApprovals(orchestrator.pendingApprovals(threadId)) };
        } catch (error) {
          if (error instanceof ThreadNotFoundError) throw new NotFoundError();
          throw error;
        }
      }
    : notYet('approval.listPending');
  return {
    'app.ping': ping,
    'engine.detect': detect,
    'settings.getLocale': getLocale,
    'settings.setLocale': setLocale,
    'thread.list': async () => threads.list(),
    'thread.create': async ({ title }) => threads.create({ title }),
    'thread.get': async ({ threadId }) => threads.get(threadId),
    'thread.send': async ({ threadId, text }) => {
      try {
        // The reply streams on run.event; the response stays the stored user message.
        return orchestrator ? orchestrator.send({ threadId, text }).message : threads.send({ threadId, text });
      } catch (error) {
        if (error instanceof ThreadNotFoundError) throw new NotFoundError();
        if (error instanceof ThreadBusyError) throw new BusyError();
        throw error;
      }
    },
    'approval.decide': decide,
    'run.reportPaint': reportPaint,
    'engine.prewarm': prewarm,
    'approval.listPending': listPending,
    'run.stopAll': stopAll,
    'run.cancel': cancelRun,
  };
}
