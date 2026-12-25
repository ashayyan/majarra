import { describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import type { JobItemView, JobView } from '../src/bridge';
import { GoalBar } from '../src/chat/GoalBar';
import { goalResult, ResultCard } from '../src/chat/ResultCard';
import { useGoalEnd } from '../src/chat/useGoalEnd';
import { MessageToolsContext } from '../src/messages/messageTools';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_THREADS } from '../src/mockBridge';

const THREAD = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];
const item = (position: number, over: Partial<JobItemView> = {}): JobItemView => ({
  position, title: `Part ${position + 1}`, evidence: { kind: 'file', path: `site/${position}.md` }, status: 'open', attempts: 0, lastFailure: null, proof: null, needs: [], pays: false, ...over,
});
const done = (position: number, over: Partial<JobItemView> = {}) => item(position, { status: 'done', attempts: 1, proof: 'there', ...over });
const goal = (over: Partial<JobView> = {}): JobView => ({
  id: 'job-1', threadId: THREAD.id, goal: 'Northlight is live', status: 'running', budgetUsd: null, block: null, items: [done(0), item(1), item(2)], spentUsd: 0, spentEstimated: false,
  usage: { inputTokens: 1, outputTokens: 1, workMs: 1000, runs: 1 }, helpers: [], createdAt: '2026-12-20T09:00:00.000Z', updatedAt: '2026-12-20T09:05:00.000Z', ...over,
});

async function openChat(job: JobView, options: Parameters<typeof createMockBridge>[0] = {}) {
  const mock = createMockBridge({ threads: [THREAD], reply: 'manual', messages: { [THREAD.id]: [{ role: 'user', text: 'Build it' }, { role: 'assistant', text: 'On it' }] }, ...options });
  const invoke = vi.fn(mock.invoke);
  const bridge = { ...mock, invoke };
  bridge.setJob(job);
  const user = userEvent.setup();
  render(<App bridge={bridge} />);
  await user.click((await screen.findAllByRole('button', { name: new RegExp(`^${THREAD.title}`) })).at(-1) as HTMLElement);
  await screen.findByText('On it');
  return { bridge, user };
}
const bar = () => screen.findByRole('button', { name: new RegExp(`^${en.goalBarLabel}`) });

describe('the goal over the message box', () => {
  it('says the step it is on and which one of how many', () => {
    render(<GoalBar job={goal()} asked={false} open={false} onToggle={() => {}} />);
    expect(screen.getByRole('button')).toHaveTextContent(/Part 2\s+Step 2 of 3/);
  });

  it('says its question when that is answered in the plan, not when it is asked right below', () => {
    const blocked = goal({ status: 'blocked', block: { kind: 'decision', question: 'Which photo?' } });
    const { rerender } = render(<GoalBar job={blocked} asked={false} open={false} onToggle={() => {}} />);
    expect(screen.getByRole('button')).toHaveTextContent(new RegExp(`Which photo\\?\\s+${en.jobStatusBlocked}\\s+Step 2 of 3`));
    rerender(<GoalBar job={blocked} asked open={false} onToggle={() => {}} />);
    expect(screen.getByRole('button')).toHaveTextContent(/Part 2\s+Step 2 of 3/);
    expect(screen.getByRole('button')).not.toHaveTextContent(en.jobStatusBlocked);
  });

  it('never says it is planning while a question waits, also before there are steps', () => {
    const blocked = goal({ status: 'blocked', items: [], block: { kind: 'decision', question: 'Which notes?' } });
    const { rerender } = render(<GoalBar job={blocked} asked={false} open={false} onToggle={() => {}} />);
    expect(screen.getByRole('button')).toHaveTextContent(new RegExp(`Which notes\\?\\s+${en.jobStatusBlocked}$`));
    rerender(<GoalBar job={blocked} asked open={false} onToggle={() => {}} />);
    expect(screen.getByRole('button')).toHaveTextContent(blocked.goal);
  });

  it('stands on the step its question is about', () => {
    render(<GoalBar job={goal({ status: 'blocked', block: { kind: 'purchase', question: 'Buy it?', position: 2 } })} asked open={false} onToggle={() => {}} />);
    expect(screen.getByRole('button')).toHaveTextContent(/Part 3\s+Step 3 of 3/);
  });

  it('says it is planning before there are steps', () => {
    render(<GoalBar job={goal({ status: 'planning', items: [] })} asked={false} open={false} onToggle={() => {}} />);
    expect(screen.getByRole('button')).toHaveTextContent(en.jobStatusPlanning);
  });

  it('opens the plan and puts it away', async () => {
    const { user } = await openChat(goal());
    // A plan opens the panel by itself once; put away, the bar brings it back.
    const goalBar = await bar();
    await waitFor(() => expect(goalBar).toHaveAttribute('aria-expanded', 'true'));
    await user.click(goalBar);
    expect(goalBar).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Enter}');
    expect(goalBar).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('tab', { name: en.workTabPlan, selected: true })).toBeInTheDocument();
  });
});

describe("a goal's yes or no at the message box", () => {
  it('names the amount on the button and sends the answer', async () => {
    const { bridge, user } = await openChat(goal({ status: 'blocked', block: { kind: 'purchase', question: 'Buy northlight.studio?', prepared: 'northlight.studio, 1 year, $11.28', position: 1 } }));
    const card = await screen.findByRole('region', { name: 'Buy northlight.studio?' });
    expect(card.closest('.chat-dock')).not.toBeNull();
    expect(card).toHaveTextContent('northlight.studio, 1 year, $11.28');
    await user.click(within(card).getByRole('button', { name: en.jobPurchaseAllowFor.replace('{amount}', '$11.28') }));
    await waitFor(() => expect(bridge.invoke).toHaveBeenCalledWith('job.answer', { jobId: 'job-1', text: en.jobPurchaseAllowText, approve: true }));
  });
});

describe('the end of a goal', () => {
  it('is the last page it put up, else the last file it wrote', () => {
    expect(goalResult(goal({ items: [done(0), done(1, { evidence: { kind: 'site', url: 'https://northlight.example/' } }), done(2)] }))).toEqual({ kind: 'site', url: 'https://northlight.example/' });
    expect(goalResult(goal({ items: [done(0), done(1), item(2)] }))).toEqual({ kind: 'file', path: 'site/1.md' });
    expect(goalResult(goal({ items: [done(0, { evidence: { kind: 'check', name: 'tests' } })] }))).toBeNull();
  });

  it('shows the thing itself and opens it', async () => {
    const openFile = vi.fn();
    const site = goal({ status: 'done', items: [done(0, { evidence: { kind: 'site', url: 'https://northlight.example/' } })] });
    const { rerender } = render(<ResultCard bridge={null} job={site} />);
    expect(screen.getByRole('link', { name: en.goalResultOpenSite })).toHaveAttribute('href', 'https://northlight.example/');
    rerender(
      <MessageToolsContext.Provider value={{ openFile }}>
        <ResultCard bridge={null} job={goal({ status: 'done', items: [done(0), done(1)] })} />
      </MessageToolsContext.Provider>,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: en.goalResultOpenFile }));
    expect(openFile).toHaveBeenCalledWith('site/1.md');
  });

  it('comes at the end of the chat when the goal ends, and later words go under it', async () => {
    const { bridge } = await openChat(goal());
    await bar();
    act(() => bridge.setJob(goal({ status: 'done', items: [done(0), done(1), done(2)], updatedAt: '2026-12-20T10:00:00.000Z' })));
    const card = await screen.findByRole('region', { name: 'Northlight is live' });
    const row = card.closest('li') as HTMLElement;
    expect(row.previousElementSibling).toHaveTextContent('On it');
    expect(screen.queryByRole('button', { name: new RegExp(`^${en.goalBarLabel}`) })).toBeNull();
    const user = userEvent.setup();
    await user.type(screen.getByRole('textbox', { name: en.chatPromptLabel }), 'Thanks{Enter}');
    await waitFor(() => expect((screen.getByRole('region', { name: 'Northlight is live' }).closest('li') as HTMLElement).nextElementSibling).toHaveTextContent('Thanks'));
  });

  it('keeps its place when the chat is read again and its messages have the names main gave them', () => {
    const over = goal({ status: 'done', updatedAt: '2026-12-20T10:00:00.000Z' });
    const here = [{ id: 'run-1', role: 'assistant' as const, text: 'Done.' }];
    const main = [
      { id: 'm1', role: 'user' as const, text: 'Step', at: '2026-12-20T09:58:00.000Z' },
      { id: 'm2', role: 'assistant' as const, text: 'Done.', at: '2026-12-20T09:59:00.000Z' },
      { id: 'm3', role: 'user' as const, text: 'Thanks', at: '2026-12-20T10:01:00.000Z' },
    ];
    const { result, rerender } = renderHook(({ job, messages }) => useGoalEnd(job, messages, true), { initialProps: { job: goal(), messages: here as Parameters<typeof useGoalEnd>[1] } });
    rerender({ job: over, messages: here });
    expect(result.current).toEqual({ jobId: 'job-1', after: 'run-1' });
    rerender({ job: over, messages: main });
    expect(result.current).toEqual({ jobId: 'job-1', after: 'm2' });
  });
});
