/**
 * How the mock bridge (dev page and tests only) hands channels to the file of the package that owns
 * them. Such a file sees every call first and answers it, or leaves it to the main mock with
 * undefined, so a package can also take over an old channel it changes.
 */
import type { BotSummary, BridgeChannel, DeliveredDocumentView, GodModeSession, QueuedMessageView, ThreadSummary } from '../bridge';

export type MockAnswer = { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };
export type MockPush = 'board.changed' | 'files.changed' | 'team.updated' | 'thread.changed' | 'side.event' | 'run.toolOutput';
export interface MockSaid {
  readonly id: string;
  readonly role: string;
  readonly text: string;
  readonly createdAt: string;
}
export interface MockWorld {
  /** The mock's own lists, live: a change here is what thread.list and bot.list answer next. */
  readonly threads: ThreadSummary[];
  readonly bots: BotSummary[];
  /** What waits to be sent in a chat, live, by chat id. */
  readonly queues: Map<string, QueuedMessageView[]>;
  /** The documents a bot delivered, as they are now. */
  documents(): readonly DeliveredDocumentView[];
  /** God mode as godMode.get answers it now. */
  godSessions(): readonly GodModeSession[];
  /** What was said in a chat, oldest first. */
  said(threadId: string): readonly MockSaid[];
  /** Sends the person's words in a chat, as thread.send does. */
  say(threadId: string, text: string): MockSaid;
  push(channel: MockPush, payload: unknown): void;
}
export type MockPackage = (world: MockWorld) => (channel: BridgeChannel, payload: unknown) => MockAnswer | undefined;

export const answer = (data: unknown): MockAnswer => ({ ok: true, data: structuredClone(data) });
export const refuse = (code: string): MockAnswer => ({ ok: false, error: { code, message: 'Request failed' } });
export const fields = (payload: unknown): Record<string, unknown> => (typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : {});
/** The time now, as main writes it. */
export const stamp = (): string => new Date().toISOString();
