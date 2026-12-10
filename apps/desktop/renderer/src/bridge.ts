/**
 * Typed view of the preload bridge (window.majarra, P0-B3).
 *
 * The renderer has no dependency on @majarra/shared, so the v0 channel names and the
 * thread.list response shape are mirrored here. They match packages/shared/src/channels.ts
 * and, once PR #7 lands, packages/shared/src/thread.ts (ThreadSummary). Switch these to
 * imports when the renderer takes that dependency.
 */
export const BRIDGE_CHANNELS = Object.freeze([
  'app.ping',
  'engine.detect',
  'thread.list',
  'thread.create',
  'thread.get',
  'thread.send',
  'approval.decide',
] as const);

export type BridgeChannel = (typeof BRIDGE_CHANNELS)[number];

export interface BridgeRequests {
  'app.ping': { nonce?: string };
  'engine.detect': Record<string, never>;
  'thread.list': Record<string, never>;
  'thread.create': { title: string };
  'thread.get': { threadId: string };
  'thread.send': { threadId: string; text: string };
  'approval.decide': { approvalId: string; decision: 'approve' | 'deny' };
}

export interface MajarraBridge {
  readonly channels: readonly BridgeChannel[];
  invoke<C extends BridgeChannel>(channel: C, payload: BridgeRequests[C]): Promise<unknown>;
  /**
   * Subscribe to the allowlisted run.event push channel (RUN_EVENT_CHANNEL in shared).
   * Payloads are { threadId, event } and are checked by chat/api.ts readRunEvent before use.
   * Returns the unsubscribe function. Optional so an older preload still loads the shell.
   */
  onRunEvent?(listener: (payload: unknown) => void): () => void;
  /**
   * Optional preload hook to open an https vendor page in the default browser, resolving to the
   * usual { ok } envelope. Today's preload (P1-B6) has none: main's window-open handler sends
   * allowlisted target=_blank links to shell.openExternal instead, so the link works either way.
   */
  openExternal?(url: string): Promise<unknown>;
  /**
   * Preload hook that writes text to the system clipboard through main (PR #34). Resolves true
   * once written; false for empty text, text over 8192 characters, or any failure. Never throws.
   * navigator.clipboard is no substitute: the Electron session denies every permission.
   * Optional so an older preload still loads the shell; without it the card says to copy by hand.
   */
  copyText?(text: string): Promise<boolean>;
}

/** Same shape as ThreadSummary in @majarra/shared. Timestamps are ISO 8601 UTC. */
export interface ThreadSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

/** Main-side codes (ipc-router.ts) plus two the renderer adds for broken or missing answers. */
export type ThreadListErrorCode = string;

export type ThreadListResult = { ok: true; threads: ThreadSummary[] } | { ok: false; code: ThreadListErrorCode };

export function getBridge(win: { majarra?: unknown } = window as { majarra?: unknown }): MajarraBridge | null {
  const candidate = win.majarra as Partial<MajarraBridge> | undefined;
  return candidate && typeof candidate.invoke === 'function' ? (candidate as MajarraBridge) : null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

function isThreadSummary(v: unknown): v is ThreadSummary {
  return (
    isRecord(v) &&
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    typeof v.createdAt === 'string' &&
    typeof v.updatedAt === 'string'
  );
}

/**
 * Read thread.list. Never throws: the answer is checked, since main is trusted for content
 * but not for shape, and a rejected call never shows its error text in the UI.
 */
export async function listThreads(bridge: MajarraBridge): Promise<ThreadListResult> {
  let answer: unknown;
  try {
    answer = await bridge.invoke('thread.list', {});
  } catch {
    return { ok: false, code: 'UNAVAILABLE' };
  }
  if (!isRecord(answer) || typeof answer.ok !== 'boolean') return { ok: false, code: 'BAD_RESPONSE' };
  if (!answer.ok) {
    const code = isRecord(answer.error) && typeof answer.error.code === 'string' ? answer.error.code : 'BAD_RESPONSE';
    return { ok: false, code };
  }
  if (!Array.isArray(answer.data) || !answer.data.every(isThreadSummary)) return { ok: false, code: 'BAD_RESPONSE' };
  const threads = [...(answer.data as ThreadSummary[])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { ok: true, threads };
}
