import type { Page } from '@playwright/test';

// One conversation through the preload bridge, as the renderer will hold it: create a thread, send a
// prompt, collect the run.event pushes until the run ends, then read the stored thread back.
// Used by the FakeEngine specs (P1-Q2) and the installed-app smoke (P0-Q4).

export interface SeenEvent {
  type: string;
  seq: number;
  runId: string;
  text?: string;
  /** tool_call only: the tool's name. */
  name?: string;
  status?: string;
  code?: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface Conversation {
  events: SeenEvent[];
  messages: { role: string; text: string }[];
}

/** Create a thread, send one prompt and collect its run.event pushes until the run ends. */
export async function converse(page: Page, prompt: string): Promise<Conversation> {
  return page.evaluate(async (text) => {
    interface Res<T> {
      ok: boolean;
      data: T;
      error?: { code: string };
    }
    interface Bridge {
      invoke(channel: string, payload: unknown): Promise<unknown>;
      onRunEvent(listener: (payload: unknown) => void): () => void;
    }
    const bridge = (window as unknown as { majarra: Bridge }).majarra;
    const call = async <T>(channel: string, payload: unknown): Promise<T> => {
      const res = (await bridge.invoke(channel, payload)) as Res<T>;
      if (!res.ok) throw new Error(`${channel} failed: ${res.error?.code ?? 'unknown'}`);
      return res.data;
    };

    const thread = await call<{ id: string }>('thread.create', { title: 'P1-Q2 smoke' });
    const events: SeenEvent[] = [];
    // Subscribe before sending, so the first event cannot slip past.
    const ended = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('run did not end within 10 s')), 10_000);
      const off = bridge.onRunEvent((raw) => {
        const payload = raw as { threadId: string; event: SeenEvent };
        // Main says when the run begins; its events are what the engine did.
        if (payload.threadId !== thread.id || payload.event.type === 'run_started') return;
        events.push(payload.event);
        if (payload.event.type === 'result' || payload.event.type === 'error') {
          clearTimeout(timer);
          off();
          resolve();
        }
      });
    });
    await call('thread.send', { threadId: thread.id, text });
    await ended;
    const detail = await call<{ messages: { role: string; text: string }[] }>('thread.get', { threadId: thread.id });
    return { events, messages: detail.messages.map(({ role, text: t }) => ({ role, text: t })) };
  }, prompt);
}

export const replyText = (events: SeenEvent[]): string =>
  events.map((e) => (e.type === 'text_delta' ? (e.text ?? '') : '')).join('');
