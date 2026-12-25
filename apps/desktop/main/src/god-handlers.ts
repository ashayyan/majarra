import { godModeRequestSchemas, type GodModeChannel, type GodModeResponses, type GodModeState, type IpcRequest } from '@majarra/shared';
import type { AllowRuleStore, GodAnswer } from '@majarra/core';
import type { IpcHandlers } from './ipc-router.js';

/**
 * God mode for the window (2026-12-17, sessions and their report 2026-12-24): core's GodMode behind
 * it. Only the person turns it on, from the warning screen with the typed phrase (the request schema
 * checks it too); nothing here is on the MCP bridge. Turning on and off is written to the logbook by
 * GodMode itself. What it cannot find is a NotFoundError.
 */
export interface GodModeForIpc {
  state(): GodModeState;
  /** Throws GodRuleError when it may not be turned on there. */
  enable(input: IpcRequest<'godMode.enable'>): GodModeState;
  stop(id?: string): GodModeState;
  /** Carry on after a restart. */
  confirm(id: string): GodModeState;
  report(id: string): GodModeResponses['godMode.report'];
  history(limit: number): GodModeResponses['godMode.history'];
  /** False when the step was answered before. */
  answer(entryId: string, answer: GodAnswer, text?: string): boolean;
  openPage(entryId: string): Promise<boolean>;
  restore(sessionId: string, snapshotId: string): Promise<GodModeResponses['godMode.restore']>;
}

export function godModeHandlers(
  god: GodModeForIpc | undefined,
  rules: Pick<AllowRuleStore, 'add'> | undefined,
  notYet: (channel: string) => () => Promise<never>,
): Pick<IpcHandlers, GodModeChannel | 'settings.addNeverRule'> {
  const addNeverRule: IpcHandlers['settings.addNeverRule'] = rules
    ? async ({ botId, scope }) => {
        const rule = rules.add(botId, scope, 'never');
        return { rule: rule === 'full' ? null : rule };
      }
    : notYet('settings.addNeverRule');
  if (!god) {
    const waiting = Object.fromEntries(Object.keys(godModeRequestSchemas).map((c) => [c, notYet(c)])) as unknown as Pick<IpcHandlers, GodModeChannel>;
    return { ...waiting, 'settings.addNeverRule': addNeverRule };
  }
  return {
    'godMode.get': async () => god.state(),
    'godMode.enable': async (input) => god.enable(input),
    'godMode.stop': async ({ id }) => god.stop(id),
    'godMode.confirm': async ({ id }) => god.confirm(id),
    'godMode.report': async ({ id }) => god.report(id),
    'godMode.history': async ({ limit }) => god.history(limit),
    'godMode.answer': async (ask) => ({ answered: god.answer(ask.entryId, ask.answer, ask.answer === 'text' ? ask.text : undefined) }),
    'godMode.openPage': async ({ entryId }) => ({ opened: await god.openPage(entryId) }),
    'godMode.restore': async ({ sessionId, snapshotId }) => god.restore(sessionId, snapshotId),
    'settings.addNeverRule': addNeverRule,
  };
}
