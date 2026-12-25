import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ToolEntry } from '../src/chat/chatState';
import { MessageActions } from '../src/chat/MessageActions';
import { Steps, toolStatus } from '../src/chat/Steps';
import { createToolDetails } from '../src/chat/toolDetails';
import en from '../src/i18n/en.json';
import { one, readSrc } from './helpers';

const tool = (n: number, over: Partial<ToolEntry> = {}): ToolEntry => ({ toolCallId: `t${n}`, name: 'Read', input: { file_path: `src/${n}.ts` }, state: 'done', ...over });
const show = (tools: ToolEntry[], ms?: number, details = createToolDetails(() => Promise.resolve({ ok: false as const, code: 'X' }))) => ({
  details,
  ...render(<Steps tools={tools} approvals={[]} details={details} ms={ms} />),
});

describe('the steps of a reply', () => {
  it('fold into one line with how many there were and how long it took', () => {
    show([tool(1), tool(2), tool(3)], 664_000);
    expect(screen.getByRole('button', { name: 'Worked for 11 min 4 s, 3 actions' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('src/1.ts')).toBeNull();
  });

  it('say only how many when nobody measured the time', () => {
    show([tool(1), tool(2)]);
    expect(screen.getByRole('button', { name: '2 actions' })).toBeInTheDocument();
  });

  it('say on the folded line that some were not run', () => {
    show([tool(1, { denied: true }), tool(2)]);
    expect(screen.getByRole('button', { name: '2 actions, 1 not run' })).toBeInTheDocument();
  });

  it('a step a Never rule stopped was not run, and says why when the rule is not known any more', async () => {
    const stopped: Partial<ToolEntry> = { state: 'stopped', denied: true, never: { ruleId: null } };
    const { unmount } = show([tool(1, stopped), tool(2)]);
    expect(screen.getByRole('button', { name: '2 actions, 1 not run' })).toBeInTheDocument();
    unmount();
    show([tool(1, stopped)]);
    expect(screen.getByText(en.toolNever)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.toolNeverOpen })).toBeNull();
  });

  it('a stored step that waits says so, by the question of its own run, whatever came after it', () => {
    const asks = { runId: 'r1', approvalId: 'a1', toolCallId: 'c1', tool: 'Bash', summary: 'dir', risk: 'high', failures: 0, passed: false, promptId: null, restored: true } as const;
    const stored = (over: Partial<ToolEntry> = {}) => tool(1, { storedId: 't1', live: { runId: 'r1', toolCallId: 'c1' }, state: 'done', ...over });
    // The reply it is under goes by the message's id, not the run's.
    expect(toolStatus(stored(), 'message-1', [{ ...asks, status: 'pending' }])).toBe('waiting');
    expect(toolStatus(stored({ state: 'running' }), 'message-1', [{ ...asks, status: 'sending' }])).toBe('waiting');
    expect(toolStatus(stored({ state: 'running' }), 'message-1', [{ ...asks, status: 'approved' }])).toBe('running');
    expect(toolStatus(stored(), 'message-1', [{ ...asks, status: 'approved' }])).toBe('allowed');
    expect(toolStatus(stored(), 'message-1', [{ ...asks, status: 'denied' }])).toBe('denied');
    expect(toolStatus(stored(), 'message-1', [{ ...asks, runId: 'r2', status: 'pending' }])).toBe('done');
    // Its run is over: a question that is still on the page is not one any more.
    expect(toolStatus(stored({ state: 'stopped' }), 'message-1', [{ ...asks, status: 'pending' }])).toBe('stopped');
    expect(toolStatus(tool(1, { state: 'stopped', denied: true, unanswered: true }), null, [])).toBe('expired');
  });

  it('open and close from the keyboard, each step in words', async () => {
    const user = userEvent.setup();
    show([tool(1), tool(2, { name: 'Bash', input: { command: 'pnpm build' } })]);
    await user.tab();
    const head = screen.getByRole('button', { name: '2 actions' });
    expect(head).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(head).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('list', { name: en.toolsLabel });
    expect(within(list).getAllByRole('button').map((b) => b.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      `Read a file src/1.ts ${en.toolDone}`,
      `Ran a command pnpm build ${en.toolDone}`,
    ]);
    await user.keyboard(' ');
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list', { name: en.toolsLabel })).toBeNull();
  });

  it('say the step it is on while it works', () => {
    show([tool(1), tool(2, { name: 'Bash', input: { command: 'pnpm build' }, state: 'running' })]);
    const head = screen.getByRole('button');
    expect(head).toHaveTextContent(/Running a command\s+pnpm build/);
    expect(head).toHaveTextContent('2 actions');
  });

  it('one step needs no folding', () => {
    show([tool(1)]);
    expect(screen.getByRole('button', { name: /^Read a file/ })).toHaveTextContent('src/1.ts');
    expect(screen.queryByText(/actions/)).toBeNull();
  });

  it('stay open when the log takes them off the page and brings them back', async () => {
    const { unmount, details } = show([tool(1), tool(2)]);
    await userEvent.setup().click(screen.getByRole('button', { name: '2 actions' }));
    unmount();
    show([tool(1), tool(2)], undefined, details);
    expect(screen.getByRole('button', { name: '2 actions' })).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('what can be done with a message', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('copies its words and says so', async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    render(<MessageActions text="**Hello**" money={false} />);
    await user.click(screen.getByRole('button', { name: en.chatCopyOne }));
    expect(write).toHaveBeenCalledWith('**Hello**');
    expect(await screen.findByText(en.chatCopied)).toBeInTheDocument();
  });

  it('says when it could not copy', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('no'));
    render(<MessageActions text="Hello" money={false} />);
    await user.click(screen.getByRole('button', { name: en.chatCopyOne }));
    await waitFor(() => expect(screen.getByText(en.chatCopyFailed)).toBeInTheDocument());
  });

  it('is out of the way until the message is pointed at or it has the focus, and never without a pointer', () => {
    const css = readSrc('src/styles/chat.css');
    expect(css).toMatch(/\.msg-actions \{[^}]*opacity: 0;/);
    expect(css).toMatch(/\.chat-row:hover > \.msg-actions,[^{]*\.msg-actions:focus-within,[^{]*\{\s*opacity: 1;/);
    expect(css).toMatch(/@media \(hover: none\) \{\s*\.msg-actions \{\s*opacity: 1;/);
    render(<MessageActions text="Hello" money={false} onEdit={() => {}} />);
    expect(within(one<HTMLElement>(document, '.msg-actions')).getAllByRole('button')).toHaveLength(2);
  });
});
