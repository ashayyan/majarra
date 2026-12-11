import { Profiler } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { parseMarkdown } from '../src/messages/markdown';

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

/** The mock bridge with invoke spied on, so reportPaint calls can be counted. */
function spiedBridge() {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
  const invoke = vi.fn(mock.invoke);
  const bridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] } as MockBridge;
  const paints = () => invoke.mock.calls.filter(([channel]) => channel === 'run.reportPaint').map(([, p]) => p);
  return { bridge, paints };
}

const emit = (bridge: MockBridge, runId: string, event: Record<string, unknown>) =>
  bridge.emit({ threadId: THREAD.id, event: { runId, ...event } });

/** Let one animation frame run, with React's work flushed. */
const nextFrame = () => act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));

async function sendPrompt(text = 'سؤال') {
  const user = userEvent.setup();
  await user.click(screen.getByRole('textbox', { name: 'رسالتك' }));
  await user.keyboard(`${text}{Enter}`);
}

describe('ChatView streaming (P1.5-F1)', () => {
  it('commits many deltas that arrive within one frame once, on the next frame', async () => {
    const { bridge } = spiedBridge();
    let commits = 0;
    render(
      <Profiler id="chat" onRender={() => commits++}>
        <ChatView bridge={bridge} threadId={THREAD.id} />
      </Profiler>,
    );
    await screen.findByText('ما فيه رسائل بعد. اكتب أول رسالة تحت.');
    await sendPrompt();
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await nextFrame();

    const before = commits;
    // Each delta is its own IPC message, so each gets its own act (React work flushed after each).
    for (let seq = 0; seq < 200; seq++) act(() => emit(bridge, 'run-1', { type: 'text_delta', seq, text: 'ب' }));
    expect(commits).toBe(before);
    expect(screen.queryByText('ب'.repeat(200))).not.toBeInTheDocument();

    await nextFrame();
    expect(commits).toBe(before + 1);
    expect(screen.getAllByRole('article').at(-1)).toHaveTextContent('ب'.repeat(200));
  });

  it('shows the end of a run at once, with every delta before it', async () => {
    const { bridge } = spiedBridge();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByText('ما فيه رسائل بعد. اكتب أول رسالة تحت.');
    await sendPrompt();
    act(() => {
      emit(bridge, 'run-1', { type: 'text_delta', seq: 0, text: 'تم ' });
      emit(bridge, 'run-1', { type: 'text_delta', seq: 1, text: 'الرد.' });
      emit(bridge, 'run-1', { type: 'result', seq: 2, status: 'completed' });
    });
    const last = screen.getAllByRole('article').at(-1);
    expect(last).toHaveTextContent('تم الرد.');
    expect(last).toHaveAttribute('aria-busy', 'false');
  });

  it('reports the first painted text of a run once, and again for the next run', async () => {
    const { bridge, paints } = spiedBridge();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByText('ما فيه رسائل بعد. اكتب أول رسالة تحت.');
    await sendPrompt();

    act(() => emit(bridge, 'run-1', { type: 'text_delta', seq: 0, text: 'أول' }));
    await nextFrame();
    await waitFor(() => expect(paints()).toEqual([{ runId: 'run-1' }]));
    for (let seq = 1; seq < 5; seq++) {
      act(() => emit(bridge, 'run-1', { type: 'text_delta', seq, text: ' ثم' }));
      await nextFrame();
    }
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 5, status: 'completed' }));
    await nextFrame();
    await nextFrame();
    expect(paints()).toEqual([{ runId: 'run-1' }]);

    await sendPrompt('ثانية');
    act(() => emit(bridge, 'run-2', { type: 'text_delta', seq: 0, text: 'رد ثاني' }));
    await nextFrame();
    await waitFor(() => expect(paints()).toEqual([{ runId: 'run-1' }, { runId: 'run-2' }]));
  });

  it('never reports a paint for a run with no text', async () => {
    const { bridge, paints } = spiedBridge();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByText('ما فيه رسائل بعد. اكتب أول رسالة تحت.');
    await sendPrompt();
    act(() => {
      emit(bridge, 'run-1', { type: 'text_delta', seq: 0, text: '' });
      emit(bridge, 'run-1', { type: 'usage', seq: 1, inputTokens: 3, outputTokens: 0 });
    });
    await nextFrame();
    act(() => emit(bridge, 'run-1', { type: 'result', seq: 2, status: 'completed' }));
    await nextFrame();
    await nextFrame();
    await new Promise((r) => setTimeout(r, 20));
    expect(paints()).toEqual([]);
  });

  it('renders a long streamed reply the same as the finished message', async () => {
    const { bridge } = spiedBridge();
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    await screen.findByText('ما فيه رسائل بعد. اكتب أول رسالة تحت.');
    await sendPrompt();
    const text = Array.from({ length: 30 }, (_, i) =>
      i % 3 === 0 ? `## قسم ${i}\nفقرة **${i}** مع Visual Studio.` : i % 3 === 1 ? `- بند ${i}\n- item ${i}` : `\`\`\`ts\nconst x${i} = 1;\n\nlet y;\n\`\`\``,
    ).join('\n\n');
    let seq = 0;
    for (let at = 0; at < text.length; at += 9) {
      act(() => emit(bridge, 'run-1', { type: 'text_delta', seq: seq++, text: text.slice(at, at + 9) }));
      if (seq % 7 === 0) await nextFrame();
    }
    await nextFrame();
    const streamed = (screen.getAllByRole('article').at(-1) as HTMLElement).innerHTML;
    act(() => emit(bridge, 'run-1', { type: 'result', seq, status: 'completed' }));
    const finished = screen.getAllByRole('article').at(-1) as HTMLElement;
    expect(finished.querySelectorAll('[data-block]')).toHaveLength(parseMarkdown(text).length);
    // Same blocks, same markup; only the caret (streaming) differs.
    expect(finished.innerHTML).toBe(streamed.replace('<span class="msg-caret" data-motion="blink" aria-hidden="true"></span>', ''));
  });
});
