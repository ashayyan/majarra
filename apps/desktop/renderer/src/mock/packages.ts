/**
 * How the mock bridge (dev page and tests only) hands channels to the file of the package that owns
 * them. Such a file sees every call first and answers it, or leaves it to the main mock with
 * undefined, so a package can also take over an old channel it changes.
 */
import type { BotSummary, BridgeChannel, ThreadSummary } from '../bridge';

export type MockAnswer = { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };
export type MockPush = 'board.changed' | 'files.changed' | 'team.updated' | 'thread.changed' | 'side.event' | 'run.toolOutput';
export interface MockWorld {
  /** The mock's own lists, live: a change here is what thread.list and bot.list answer next. */
  readonly threads: ThreadSummary[];
  readonly bots: BotSummary[];
  push(channel: MockPush, payload: unknown): void;
}
export type MockPackage = (world: MockWorld) => (channel: BridgeChannel, payload: unknown) => MockAnswer | undefined;

export const answer = (data: unknown): MockAnswer => ({ ok: true, data: structuredClone(data) });
/** What main answers while a feature is still to come. */
export const notReady: MockAnswer = Object.freeze({ ok: false, error: Object.freeze({ code: 'NOT_IMPLEMENTED', message: 'Not implemented yet' }) });
export const fields = (payload: unknown): Record<string, unknown> => (typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {});
