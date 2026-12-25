import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { Steps } from '../src/chat/Steps';
import { stepsShown } from '../src/chat/stepsShown';
import { createToolDetails, PRINTED_MAX } from '../src/chat/toolDetails';
import type { ToolEntry } from '../src/chat/chatState';
import { StepsSection } from '../src/settings/StepsSection';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';
import en from '../src/i18n/en.json';

vi.mock('../src/chat/ready', () => ({ CHAT_READY: true }));

const running: ToolEntry = { toolCallId: 'c1', name: 'Bash', input: { command: 'npm test' }, state: 'running' };
const read: ToolEntry = { toolCallId: 'c0', name: 'Read', input: { file_path: 'a.md' }, state: 'done' };
const details = () => createToolDetails(() => Promise.resolve({ ok: false as const, code: 'X' }));

beforeEach(() => {
  localStorage.clear();
  stepsShown.set('quiet');
});

describe('what a command prints', () => {
  it('comes live in its opened step, the last 4,000 characters of it', async () => {
    const kept = details();
    const user = userEvent.setup();
    render(<Steps tools={[running]} approvals={[]} details={kept} />);
    await user.click(screen.getByRole('button'));
    act(() => kept.hear('c1', 'first line\n'));
    expect(screen.getByLabelText(en.toolPrints)).toHaveTextContent('first line');
    act(() => kept.hear('c1', 'x'.repeat(PRINTED_MAX)));
    const box = screen.getByLabelText(en.toolPrintsLast);
    expect(box.textContent).toHaveLength(PRINTED_MAX);
    expect(box).not.toHaveTextContent('first line');
  });

  it('follows its end, unless the person scrolled up', async () => {
    const kept = details();
    render(<Steps tools={[running]} approvals={[]} details={kept} />);
    await userEvent.setup().click(screen.getByRole('button'));
    act(() => kept.hear('c1', 'one\n'));
    const box = screen.getByLabelText(en.toolPrints);
    let tall = 500;
    Object.defineProperty(box, 'scrollHeight', { get: () => tall });
    Object.defineProperty(box, 'clientHeight', { value: 100 });
    act(() => kept.hear('c1', 'two\n'));
    expect(box.scrollTop).toBe(500);
    box.scrollTop = 40;
    act(() => void box.dispatchEvent(new Event('scroll')));
    tall = 600;
    act(() => kept.hear('c1', 'three\n'));
    expect(box.scrollTop).toBe(40);
    box.scrollTop = 500;
    act(() => void box.dispatchEvent(new Event('scroll')));
    act(() => kept.hear('c1', 'four\n'));
    expect(box.scrollTop).toBe(600);
  });

  it('reaches the step from main, by its call', async () => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    let tell: (payload: unknown) => void = () => undefined;
    const bridge: MajarraBridge = { ...mock, onToolOutput: (listener) => ((tell = listener as typeof tell), () => undefined) };
    const thread = SAMPLE_THREADS[1] as ThreadSummary;
    render(<ChatView bridge={bridge} threadId={thread.id} />);
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: en.chatPromptLabel }), 'Go{Enter}');
    act(() => mock.emit({ threadId: thread.id, event: { runId: 'run-1', type: 'tool_call', seq: 0, toolCallId: 'c1', name: 'Bash', input: { command: 'npm test' } } }));
    await user.click(await screen.findByRole('button', { name: /npm test/ }));
    act(() => tell({ threadId: thread.id, runId: 'run-1', toolCallId: 'c1', chunk: '12 passed' }));
    expect(await screen.findByLabelText(en.toolPrints)).toHaveTextContent('12 passed');
  });
});

describe('Settings, how much of the steps shows', () => {
  it('Quiet folds them into one line; Full keeps them open, with what a command prints', async () => {
    const kept = details();
    kept.hear('c1', 'building');
    const user = userEvent.setup();
    render(
      <>
        <StepsSection />
        <Steps tools={[read, running]} approvals={[]} details={kept} />
      </>,
    );
    expect(screen.queryByRole('list', { name: en.toolsLabel })).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: en.stepsFull }));
    expect(screen.getByRole('list', { name: en.toolsLabel })).toBeInTheDocument();
    expect(screen.getByLabelText(en.toolPrints)).toHaveTextContent('building');
  });

  it('leaves a step the person folded as it is', async () => {
    stepsShown.set('full');
    const kept = details();
    const user = userEvent.setup();
    const { unmount } = render(<Steps tools={[read, running]} approvals={[]} details={kept} />);
    await user.click(screen.getByRole('button', { expanded: true, name: /2/ }));
    unmount();
    render(<Steps tools={[read, running]} approvals={[]} details={kept} />);
    expect(screen.queryByRole('list', { name: en.toolsLabel })).not.toBeInTheDocument();
  });
});
