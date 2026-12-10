import { BRIDGE_CHANNELS, type BridgeChannel, type MajarraBridge, type ThreadSummary } from './bridge';
import type { EngineDetectResult } from './engines/detect';

/** Sample data for tests and the plain Vite dev page. Mixed Arabic and English titles on purpose. */
export const SAMPLE_THREADS: readonly ThreadSummary[] = Object.freeze([
  {
    id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01',
    title: 'خطة إطلاق النسخة الأولى',
    createdAt: '2026-12-08T09:00:00.000Z',
    updatedAt: '2026-12-10T05:40:00.000Z',
  },
  {
    id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e02',
    title: 'Fix CI on Windows runner',
    createdAt: '2026-12-09T11:20:00.000Z',
    updatedAt: '2026-12-09T18:05:00.000Z',
  },
  {
    id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e03',
    title: 'مراجعة تصميم Suhail',
    createdAt: '2026-12-07T08:15:00.000Z',
    updatedAt: '2026-12-10T06:10:00.000Z',
  },
]);

/** The FakeEngine's plain reply, split the way it streams it (two text deltas). */
export const SAMPLE_REPLY: readonly string[] = Object.freeze(['أهلًا! أنا محرك تجريبي، ', 'وهذا ردّ قصير.']);

type StoredRole = 'user' | 'assistant';

export interface MockBridgeOptions {
  threads?: readonly ThreadSummary[];
  /** Stored messages per thread id, oldest first. */
  messages?: Readonly<Record<string, readonly { role: StoredRole; text: string }[]>>;
  /** Make a channel answer with this main-side error code. */
  fail?: Partial<Record<BridgeChannel, string>>;
  /**
   * What thread.send plays back on run.event: text deltas (default SAMPLE_REPLY), then usage
   * and a completed result, stepMs apart. 'manual' plays nothing; tests call emit() instead.
   */
  reply?: 'manual' | readonly string[];
  stepMs?: number;
  /** What engine.detect answers. Default: ready, version 2.1.0. */
  detect?: EngineDetectResult;
}

export interface MockBridge extends MajarraBridge {
  onRunEvent(listener: (payload: unknown) => void): () => void;
  /** Push one run.event payload to every listener, as main would. */
  emit(payload: unknown): void;
  /** Every thread.send call, in order. */
  readonly sent: readonly { threadId: string; text: string }[];
  listenerCount(): number;
  openExternal(url: string): Promise<unknown>;
  /** Every url handed to openExternal, in order. */
  readonly opened: readonly string[];
}

interface StoredMessage {
  id: string;
  threadId: string;
  role: StoredRole;
  text: string;
  createdAt: string;
}

/**
 * Stand-in for window.majarra. Same channel list and the same { ok, data | error }
 * envelope as P0-B3's preload and router, including refusing unknown channels, plus the
 * run.event push channel P1-B4 added. Threads live in memory for the life of the mock.
 */
export function createMockBridge(options: MockBridgeOptions = {}): MockBridge {
  const threads: ThreadSummary[] = [...(options.threads ?? [])];
  const stored = new Map<string, StoredMessage[]>();
  for (const [threadId, list] of Object.entries(options.messages ?? {})) {
    stored.set(
      threadId,
      list.map((m, i) => ({ id: `${threadId}-m${i}`, threadId, role: m.role, text: m.text, createdAt: now() })),
    );
  }
  const listeners = new Set<(payload: unknown) => void>();
  const sent: { threadId: string; text: string }[] = [];
  const opened: string[] = [];
  const stepMs = options.stepMs ?? 400;
  let runs = 0;

  function now() {
    return new Date().toISOString();
  }

  function store(threadId: string, role: StoredRole, text: string): StoredMessage {
    const message = { id: crypto.randomUUID(), threadId, role, text, createdAt: now() };
    stored.set(threadId, [...(stored.get(threadId) ?? []), message]);
    const thread = threads.find((t) => t.id === threadId);
    if (thread) Object.assign(thread, { updatedAt: message.createdAt });
    return message;
  }

  function emit(payload: unknown) {
    for (const listener of [...listeners]) listener(payload);
  }

  function play(threadId: string, parts: readonly string[]) {
    runs += 1;
    const runId = `mock-run-${runs}`;
    const events: Record<string, unknown>[] = [
      ...parts.map((text) => ({ type: 'text_delta', text })),
      { type: 'usage', inputTokens: 12, outputTokens: 9 },
      { type: 'result', status: 'completed' },
    ];
    events.forEach((event, seq) => {
      setTimeout(
        () => {
          if (event.type === 'result') store(threadId, 'assistant', parts.join(''));
          emit({ threadId, event: { ...event, runId, seq } });
        },
        stepMs * (seq + 1),
      );
    });
  }

  const invoke = async (channel: BridgeChannel, payload: unknown) => {
    if (!(BRIDGE_CHANNELS as readonly string[]).includes(channel)) {
      return { ok: false, error: { code: 'UNKNOWN_CHANNEL', message: 'Channel is not allowlisted' } };
    }
    const failCode = options.fail?.[channel];
    if (failCode) return { ok: false, error: { code: failCode, message: 'Request failed' } };
    switch (channel) {
      case 'app.ping': {
        const nonce = (payload as { nonce?: string } | undefined)?.nonce ?? null;
        return { ok: true, data: { pong: true, nonce, version: '0.0.0-mock' } };
      }
      case 'engine.detect':
        return { ok: true, data: { ...(options.detect ?? { state: 'ready', version: '2.1.0' }) } };
      case 'thread.list':
        return { ok: true, data: threads.map((t) => ({ ...t })) };
      case 'thread.create': {
        const at = now();
        const thread = { id: crypto.randomUUID(), title: (payload as { title: string }).title, createdAt: at, updatedAt: at };
        threads.push(thread);
        return { ok: true, data: { ...thread } };
      }
      case 'thread.get': {
        const { threadId } = payload as { threadId: string };
        const thread = threads.find((t) => t.id === threadId);
        if (!thread) return { ok: true, data: null };
        return { ok: true, data: { ...thread, messages: [...(stored.get(threadId) ?? [])] } };
      }
      case 'thread.send': {
        const { threadId, text } = payload as { threadId: string; text: string };
        sent.push({ threadId, text });
        const message = store(threadId, 'user', text);
        const reply = options.reply ?? SAMPLE_REPLY;
        if (reply !== 'manual') play(threadId, reply);
        return { ok: true, data: message };
      }
      case 'approval.decide':
        // The approval card (P1-F2b) brings its own mock answers.
        return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Not in the mock yet' } };
    }
  };

  return Object.freeze({
    channels: BRIDGE_CHANNELS,
    invoke: invoke as MajarraBridge['invoke'],
    onRunEvent(listener: (payload: unknown) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit,
    sent,
    listenerCount: () => listeners.size,
    // Like main's https-only allowlist: anything but https is refused.
    async openExternal(url: string) {
      if (!/^https:\/\//.test(url)) return { ok: false, error: { code: 'FORBIDDEN_URL', message: 'Only https' } };
      opened.push(url);
      return { ok: true, data: null };
    },
    opened,
  });
}
