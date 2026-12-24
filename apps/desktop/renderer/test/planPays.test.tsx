import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import { showsMoney } from '../src/usage/engineKinds';

const bot = (engine: string) => ({ ...(SAMPLE_BOTS[0] as (typeof SAMPLE_BOTS)[number]), engine: engine as 'claude' });
const job = (threadId: string) => ({
  id: 'job-1', threadId, goal: 'Launch the site', status: 'running' as const, budgetUsd: null, block: null, items: [], spentUsd: 0.5, spentEstimated: false,
  usage: { inputTokens: 1000, outputTokens: 200, workMs: 60_000, runs: 2 }, helpers: [], createdAt: '2026-12-20T09:00:00.000Z', updatedAt: '2026-12-20T09:05:00.000Z',
});

/** What Plan in the work panel says a finished run and a job used, for a chat with a bot on `engine`. */
async function used(options: MockBridgeOptions, member?: string) {
  const first = SAMPLE_THREADS[0];
  if (!first) throw new Error('no sample chat');
  const thread = { ...first, ...(member && { botId: member }) };
  const bridge = createMockBridge({ threads: [thread], reply: 'manual', ...options });
  bridge.setJob(job(thread.id) as unknown as Parameters<typeof bridge.setJob>[0]);
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await user.click((await screen.findAllByRole('button', { name: new RegExp(`^${thread.title}`) })).at(-1) as HTMLElement);
  await screen.findByRole('heading', { name: thread.title });
  await user.click(screen.getByRole('textbox', { name: en.chatPromptLabel }));
  await user.keyboard('go{Enter}');
  await waitFor(() => expect(bridge.sent).toHaveLength(1));
  const emit = (event: Record<string, unknown>) => act(() => bridge.emit({ threadId: thread.id, event: { runId: 'run-1', ...event } }));
  emit({ seq: 0, type: 'text_delta', text: 'Done.' });
  emit({ seq: 1, type: 'usage', inputTokens: 1840, outputTokens: 412, costUsd: 0.0186 });
  emit({ seq: 2, type: 'result', status: 'completed' });
  await user.click(await screen.findByRole('button', { name: en.workPanel }));
  const run = await screen.findByRole('group', { name: en.runPanelUsage });
  await waitFor(() => expect(run).toHaveTextContent('2,252'));
  return { run: run.textContent ?? '', job: (await screen.findByText('Launch the site')).closest('.job')?.textContent ?? '' };
}

describe('a plan pays: the work panel shows no money', () => {
  it('for a bot on a plan, neither its run nor its job says a price', async () => {
    const claude = bot('claude');
    const said = await used({ bots: [claude] }, claude.id);
    expect(said.run).not.toContain('$');
    expect(said.job).not.toContain('$');
  });

  it('for a chat with no bot, which runs on the plan too', async () => {
    const said = await used({});
    expect(said.run).not.toContain('$');
  });

  it('for a bot on your own key, both do', async () => {
    const keyed = bot('openai');
    const said = await used({ bots: [keyed] }, keyed.id);
    expect(said.run).toContain('$0.019');
    expect(said.job).toContain('$0.50');
  });

  it('a room shows money only when every member runs on a key', () => {
    expect(showsMoney(['openai', 'gemini'], true)).toBe(true);
    expect(showsMoney(['claude', 'ollama'], true)).toBe(false);
    expect(showsMoney(['claude', 'openai'], true)).toBe(false);
    expect(showsMoney([], true)).toBeUndefined();
  });
});
