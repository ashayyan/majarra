import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import { ReplyChips } from '../src/chat/ReplyChips';
import { stepsShown } from '../src/chat/stepsShown';
import { ToolRow } from '../src/chat/ToolRow';
import type { ThreadSummary } from '../src/bridge';
import { Message } from '../src/messages/Message';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { ReducedMotionProvider } from '../src/motion/reducedMotion';
import type { UsageRun } from '../src/usage/api';
import { sampleUsage } from '../src/usage/sampleUsage';
import en from '../src/i18n/en.json';

// UX-3: chips under finished replies, the pixel caret, tool rows and the run state line.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const BOX = 'Your message';


const emit = (bridge: MockBridge, event: Record<string, unknown>) =>
  act(() => bridge.emit({ threadId: THREAD.id, event: { runId: 'run-1', ...event } }));

const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

async function sending() {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
  render(<ChatView bridge={bridge} threadId={THREAD.id} />);
  const user = userEvent.setup();
  const box = await screen.findByRole('textbox', { name: BOX });
  await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(/Loading/));
  await user.click(box);
  await user.keyboard('go{Enter}');
  await waitFor(() => expect(bridge.sent).toHaveLength(1));
  return { bridge, user };
}

describe('reply chips', () => {
  it('shows the time under a finished reply, with every step on show its tokens too, and no price: a chat with no bot runs on a plan', async () => {
    const { bridge } = await sending();
    emit(bridge, { type: 'text_delta', seq: 0, text: 'Hello' });
    emit(bridge, { type: 'usage', seq: 1, inputTokens: 1000, outputTokens: 234, costUsd: 0.0042 });
    await nextFrame();
    expect(screen.queryByRole('list', { name: 'About this reply' })).not.toBeInTheDocument();

    emit(bridge, { type: 'result', seq: 2, status: 'completed' });
    const chips = screen.getByRole('list', { name: 'About this reply' });
    expect(within(chips).getByRole('listitem').textContent).toMatch(/\d(\.\d)? s/);
    act(() => stepsShown.set('full'));
    const items = within(chips).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('1.2K tokens');
    expect(items[1]?.textContent).toMatch(/\d(\.\d)? s/);
    expect(chips).not.toHaveTextContent('$');
  });

  it('says the price of a reply only when the person\'s own key paid for it', () => {
    stepsShown.set('full');
    const meta = { tokens: 1234, costUsd: 0.0042 };
    const { rerender } = render(<ReplyChips meta={meta} money />);
    expect(screen.getByRole('list')).toHaveTextContent('$0.004');
    rerender(<ReplyChips meta={meta} money={false} />);
    expect(screen.getByRole('list')).not.toHaveTextContent('$');
    // A backup on a plan wrote it.
    rerender(<ReplyChips meta={{ ...meta, answeredBy: { engine: 'claude', reason: 'NETWORK' } }} money />);
    expect(screen.getByRole('list')).not.toHaveTextContent('$');
  });

  it('says what a stored reply took from what main kept of its run', async () => {
    stepsShown.set('full');
    const usage = sampleUsage([THREAD.id], new Date());
    const at = Date.now();
    const run = { ...(usage.runs[THREAD.id]?.[0] as UsageRun), inputTokens: 1000, outputTokens: 234, status: 'done' as const, startedAt: new Date(at - 60_000).toISOString(), endedAt: new Date(at + 60_000).toISOString() };
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'go' }, { role: 'assistant', text: 'Old reply' }] },
      usage: { ...usage, runs: { [THREAD.id]: [run] } },
      reply: 'manual',
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const chips = await screen.findByRole('list', { name: 'About this reply' });
    expect(within(chips).getAllByRole('listitem').map((i) => i.querySelector('bdi')?.textContent)).toEqual(['1.2K tokens', '2 min 0 s', expect.stringMatching(/tok\/s$/)]);
  });

  it('shows no chips for a stored reply the engine never measured', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'assistant', text: 'Old reply' }] },
      reply: 'manual',
    });
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByText('Old reply');
    expect(screen.queryByRole('list', { name: 'About this reply' })).not.toBeInTheDocument();
  });
});

describe('pixel caret', () => {
  const streamingCaret = (reduced?: boolean) => {
    const message = <Message role="assistant" text="Hi" streaming />;
    const { container } = render(
      reduced === undefined ? message : <ReducedMotionProvider reduced={reduced}>{message}</ReducedMotionProvider>,
    );
    return container.querySelector('.msg-caret');
  };

  it('blinks in steps while a reply streams', () => {
    expect(streamingCaret()).toHaveAttribute('data-motion', 'blink');
  });

  it('holds still as a static block when motion is reduced', () => {
    expect(streamingCaret(true)).toHaveAttribute('data-motion', 'still');
  });

  it('stands right after the last word, wherever that is', () => {
    const at = (text: string) => {
      const { container, unmount } = render(<Message role="assistant" text={text} streaming />);
      const caret = container.querySelector('.msg-caret');
      const found = [caret?.parentElement?.className, caret?.previousSibling?.textContent, caret?.nextSibling ?? null];
      unmount();
      return found;
    };
    expect(at('One\nTwo words')).toEqual(['msg-line', 'Two words', null]);
    expect(at('- a\n- b')).toEqual(['msg-line', 'b', null]);
    expect(at('Said:\n> quoted')).toEqual(['msg-line', 'quoted', null]);
    // Code is in colours, each word on its own.
    expect(at('```ts\nconst a = 1;')).toEqual(['', ';', null]);
  });

  it('is gone once the reply is finished', () => {
    const { container } = render(<Message role="assistant" text="Hi" />);
    expect(container.querySelector('.msg-caret')).toBeNull();
  });
});

describe('tool row', () => {
  it('starts collapsed with what it does, its target and its status, in words', () => {
    render(<ToolRow name="Bash" input={{ command: 'pnpm test' }} status="running" />);
    const toggle = screen.getByRole('button', { name: /^Running a command/ });
    expect(toggle).not.toHaveTextContent('Bash');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('pnpm test');
    expect(toggle).toHaveTextContent('Running');
    // P1.5-F2: the input is laid out only once the row is opened.
    expect(screen.queryByText(/"command"/)).toBeNull();
  });

  it('opens and closes from the keyboard', async () => {
    const user = userEvent.setup();
    render(<ToolRow name="Read" input={{ file_path: 'src/app.ts' }} status="done" />);
    const toggle = screen.getByRole('button', { name: /^Read a file/ });
    expect(toggle).toHaveTextContent(en.toolDone);
    await user.tab();
    expect(toggle).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const panel = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
    expect(panel).toBeVisible();
    expect(panel).toHaveTextContent('"file_path": "src/app.ts"');
    // The engine's own name for it is here, for whoever wants to know exactly.
    expect(panel).toHaveTextContent(`${en.toolInput} Read`);
    await user.keyboard(' ');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(panel).not.toBeVisible();
  });

  it('says each status in words', () => {
    const cases = [
      ['waiting', en.toolWaiting],
      ['denied', 'Denied'],
      ['stopped', 'Stopped'],
    ] as const;
    for (const [status, words] of cases) {
      const { unmount } = render(<ToolRow name="shell" input="dir" status={status} />);
      expect(screen.getByRole('button')).toHaveTextContent(words);
      unmount();
    }
  });
});

describe('tool rows and run state line in the thread', () => {
  it('follows the run: thinking, the tool, waiting for approval, then writing', async () => {
    const { bridge } = await sending();
    expect(screen.getByRole('status')).toHaveTextContent('The bot is thinking');

    emit(bridge, { type: 'tool_call', seq: 0, toolCallId: 'tc-1', name: 'Bash', input: { command: 'dir' } });
    expect(screen.getByRole('status')).toHaveTextContent('Running a command…');
    const steps = screen.getByRole('list', { name: 'Steps the bot took' });
    expect(within(steps).getByRole('button', { name: /Running a command/ })).toHaveTextContent('Running');

    emit(bridge, {
      type: 'approval_request',
      seq: 1,
      approvalId: 'ap-1',
      toolCallId: 'tc-1',
      tool: 'shell',
      summary: 'dir',
      risk: 'high',
    });
    expect(screen.getByRole('status')).toHaveTextContent('The bot is waiting for your approval');
    expect(within(steps).getByRole('button', { name: /Wants to run this command/ })).toHaveTextContent(en.toolWaiting);

    emit(bridge, { type: 'text_delta', seq: 2, text: 'Done.' });
    await nextFrame();
    expect(screen.getByRole('status')).toHaveTextContent('The bot is writing');
    emit(bridge, { type: 'result', seq: 3, status: 'completed' });
    const stored = screen.getByRole('list', { name: 'Steps the bot took' });
    expect(within(stored).getByRole('button', { name: /^A command/ })).toHaveTextContent(en.stepExpired);
    expect(screen.getByRole('status')).toHaveTextContent('Reply received');
  });

  it('shows the run line with the work mark turning beside it', async () => {
    await sending();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(en.runThinking);
    expect(status.closest('.run-line')?.querySelector('.work-mark[data-state="working"]')).not.toBeNull();
  });
});
