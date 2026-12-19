/**
 * Agents (owner, 2026-12-19): Goal mode in the composer, a job's plan as a tree of steps and
 * sub-steps with who does each and their helpers, the bot's checklist as a tree, and the chat's
 * helper limits. English and Arabic; copy is read from the catalogues.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { JobItemView, JobView, MajarraBridge, ThreadSummary } from '../src/bridge';
import { ChatView } from '../src/chat/ChatView';
import { TodoCard } from '../src/chat/ChatCards';
import { readLimit } from '../src/chat/HelperLimits';
import { readTodos, todoTree } from '../src/chat/todos';
import { I18nProvider, type Locale } from '../src/i18n';
import { fillTemplate } from '../src/galaxy/model';
import { readHelperLimits, readJobView } from '../src/jobs/api';
import { JobPanel } from '../src/jobs/JobPanel';
import { currentPosition, jobTree } from '../src/jobs/tree';
import type { JobState } from '../src/jobs/useJob';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import { pickChatMenu } from './chatMenuPick';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

const COPY: Record<Locale, typeof en> = { ar, en };
const THREAD = SAMPLE_THREADS[0] as ThreadSummary;
const AT = '2026-12-19T08:00:00.000Z';

const item = (position: number, over: Partial<JobItemView> = {}): JobItemView => ({
  position,
  title: `Thing ${position}`,
  evidence: { kind: 'file', path: `out/${position}.md` },
  status: 'open',
  attempts: 0,
  lastFailure: null,
  proof: null,
  needs: [],
  pays: false,
  ...over,
});

/** "Do 1 to 3": one task proved by its sub-steps, three sub-steps, and a summary. */
const TREE: JobItemView[] = [
  item(0, { title: 'Do the three things', evidence: null, by: 'helpers' }),
  item(1, { parent: 0, status: 'done', by: 'self' }),
  item(2, { parent: 0 }),
  item(3, { parent: 0 }),
  item(4, { title: 'Write the summary' }),
];

function view(over: Partial<JobView> = {}): JobView {
  return {
    id: 'job-1',
    threadId: THREAD.id,
    goal: 'Do 1, 2 and 3',
    status: 'running',
    budgetUsd: null,
    block: null,
    items: TREE,
    spentUsd: 0,
    spentEstimated: false,
    usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 },
    helpers: [
      { title: 'Look around', status: 'done', threadId: 'helper-0', costUsd: 0 },
      { title: 'Part two', status: 'running', threadId: 'helper-2', costUsd: 0, step: 2, depth: 1 },
      { title: 'Half of part two', status: 'done', threadId: 'helper-3', costUsd: 0, step: 2, depth: 2 },
    ],
    createdAt: AT,
    updatedAt: AT,
    ...over,
  };
}

const state = (job: JobView | null): JobState => ({
  job,
  busy: false,
  problem: null,
  start: () => Promise.resolve(true),
  answer: () => Promise.resolve(true),
  cancel: () => Promise.resolve(),
  clearProblem: () => undefined,
});

function watched(bridge: MockBridge) {
  const invoke = vi.fn(bridge.invoke);
  return { bridge: { ...bridge, invoke } as MockBridge, invoke };
}

function openChat(bridge: MajarraBridge, locale: Locale = 'en') {
  render(
    <I18nProvider locale={locale}>
      <ChatView bridge={bridge} threadId={THREAD.id} />
    </I18nProvider>,
  );
}

describe('job view as a tree', () => {
  it('reads sub-steps, who does them, helpers per step and Goal mode, and refuses a bad owner', () => {
    const read = readJobView({ ...view(), persist: true });
    expect(read?.persist).toBe(true);
    expect(read?.items[0]).toMatchObject({ evidence: null, by: 'helpers' });
    expect(read?.items[2]).toMatchObject({ parent: 0 });
    expect(read?.helpers[2]).toMatchObject({ step: 2, depth: 2 });
    expect(readJobView(view({ items: [item(0, { by: 'someone' as never })] }))).toBeNull();
    expect(readJobView({ ...view(), helpers: [{ title: 'x', status: 'done', threadId: 'h', costUsd: 0, depth: 3 }] })).toBeNull();
    expect(readJobView({ ...view(), persist: 'yes' })).toBeNull();
  });

  it('builds the tree and finds the step main works next: a sub-step before its task', () => {
    const tree = jobTree(TREE);
    expect(tree.map((n) => [n.item.position, n.children.map((c) => c.item.position)])).toEqual([
      [0, [1, 2, 3]],
      [4, []],
    ]);
    expect(currentPosition({ items: TREE })).toBe(2);
    // A step naming a later or missing task stands at the top.
    expect(jobTree([item(0, { parent: 3 }), item(1, { parent: 1 })]).map((n) => n.item.position)).toEqual([0, 1]);
  });

  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: shows each task's sub-steps, who does them and each step's helpers, with a way to open their chats`, async () => {
      const copy = COPY[locale];
      const opened: string[] = [];
      const user = userEvent.setup();
      render(
        <I18nProvider locale={locale}>
          <JobPanel state={state(view({ persist: true }))} formOpen={false} onFormClose={() => undefined} draft="" onOpenThread={(id) => opened.push(id)} />
        </I18nProvider>,
      );
      const sub = screen.getByRole('list', { name: fillTemplate(copy.agentsSubtasksLabel, { title: 'Do the three things' }) });
      expect(within(sub).getAllByRole('listitem').filter((li) => li.classList.contains('job-item'))).toHaveLength(3);
      expect(screen.getByText(fillTemplate(copy.agentsSubtasksProve, { done: '1', total: '3' }))).toBeInTheDocument();
      // Planned for helpers, and a step whose turn started some.
      expect(screen.getAllByText(copy.agentsByHelpers)).toHaveLength(2);
      expect(screen.getByText(copy.agentsByBot)).toBeInTheDocument();
      expect(screen.getByText(copy.agentsGoalModeOnJob)).toBeInTheDocument();
      // Step 3 (position 2) is the one being worked, and its helpers, a nested one too, sit under it.
      const stepHelpers = screen.getByRole('list', { name: copy.agentsStepHelpers });
      expect(within(stepHelpers).getAllByRole('listitem')).toHaveLength(2);
      expect(stepHelpers.closest('.job-item')).toHaveAttribute('data-state', 'jobItemCurrent');
      // A helper from planning stays in the job's own list.
      expect(within(screen.getByRole('list', { name: copy.jobHelpersLabel })).getAllByRole('listitem')).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: fillTemplate(copy.agentsOpenHelperNamed, { title: 'Half of part two' }) }));
      expect(opened).toEqual(['helper-3']);
    });
  }

  it('without a way to open chats, helpers show with no button', () => {
    render(
      <I18nProvider locale="en">
        <JobPanel state={state(view())} formOpen={false} onFormClose={() => undefined} draft="" />
      </I18nProvider>,
    );
    expect(screen.queryByRole('button', { name: en.agentsOpenHelper })).toBeNull();
    expect(screen.queryByText(en.agentsGoalModeOnJob)).toBeNull();
  });
});

describe("the bot's checklist as a tree", () => {
  it('reads sub-steps from numbering or indent, never more than one level below the item before', () => {
    const list = readTodos('TodoWrite', {
      todos: [
        { content: '1. Do the three things', status: 'in_progress' },
        { content: '1.1 First', status: 'completed' },
        { content: '1.2 Second', status: 'in_progress' },
        { content: '    deep jump', status: 'pending' },
        { content: '2. Sum up', status: 'pending' },
        { content: '3.1.1.1 Too deep', status: 'pending' },
      ],
    });
    expect(list?.items.map((i) => i.level)).toEqual([0, 1, 1, 2, 0, 1]);
    const tree = todoTree(list?.items ?? []);
    expect(tree.map((n) => [n.item.text, n.children.map((c) => c.item.text)])).toEqual([
      ['1. Do the three things', ['1.1 First', '1.2 Second']],
      ['2. Sum up', ['3.1.1.1 Too deep']],
    ]);
    expect(tree[0]?.children[1]?.children.map((c) => c.item.text)).toEqual(['deep jump']);
  });

  it('a card shows a task with its sub-steps in a list of their own', () => {
    const list = readTodos('update_plan', { plan: [{ step: 'Build it', status: 'inProgress' }, { step: '  Write the page', status: 'completed' }] });
    if (!list) throw new Error('no list');
    render(
      <I18nProvider locale="ar">
        <TodoCard list={list} />
      </I18nProvider>,
    );
    const sub = screen.getByRole('list', { name: fillTemplate(ar.agentsSubtasksLabel, { title: 'Build it' }) });
    expect(within(sub).getByText('Write the page')).toBeInTheDocument();
  });
});

describe('Goal mode in the composer', () => {
  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: one press turns it on, and Send starts a goal from the message with goal mode kept on`, async () => {
      const copy = COPY[locale];
      const { bridge, invoke } = watched(createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', jobs: [] }));
      openChat(bridge, locale);
      const user = userEvent.setup();
      const toggle = await screen.findByRole('button', { name: copy.agentsGoalMode });
      expect(toggle).toHaveAttribute('aria-pressed', 'false');
      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText(copy.agentsGoalModeOn)).toBeInTheDocument();
      await user.type(screen.getByRole('textbox', { name: copy.chatPromptLabel }), 'Do 1, 2 and 3');
      await user.click(screen.getByRole('button', { name: copy.agentsGoalSend }));
      await waitFor(() => expect(invoke).toHaveBeenCalledWith('job.start', { threadId: THREAD.id, goal: 'Do 1, 2 and 3', persist: true }));
      expect(invoke).not.toHaveBeenCalledWith('thread.send', expect.anything());
      // The goal is under way: the panel shows it, the box is empty and the toggle steps aside.
      expect(await screen.findByText(copy.agentsGoalModeOnJob)).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: copy.chatPromptLabel })).toHaveValue('');
      expect(screen.queryByRole('button', { name: copy.agentsGoalMode })).toBeNull();
    });
  }

  it('off, Send sends a message as before', async () => {
    const { bridge, invoke } = watched(createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', jobs: [] }));
    openChat(bridge);
    const user = userEvent.setup();
    await screen.findByRole('button', { name: en.agentsGoalMode });
    await user.type(screen.getByRole('textbox', { name: en.chatPromptLabel }), 'hello');
    await user.click(screen.getByRole('button', { name: en.chatSend }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('thread.send', expect.objectContaining({ threadId: THREAD.id })));
    expect(invoke).not.toHaveBeenCalledWith('job.start', expect.anything());
  });

  it('is not offered while a goal is in progress', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', jobs: [view()] });
    openChat(bridge);
    await screen.findByRole('region', { name: en.jobHeading });
    expect(screen.queryByRole('button', { name: en.agentsGoalMode })).toBeNull();
    act(() => bridge.setJob(view({ status: 'done', updatedAt: new Date(Date.now() + 60_000).toISOString() })));
    expect(await screen.findByRole('button', { name: en.agentsGoalMode })).toBeInTheDocument();
  });
});

describe('helper limits', () => {
  it('reads whole numbers in range only', () => {
    expect(readLimit(' 12 ', 50)).toBe(12);
    for (const bad of ['', '0', '51', '2.5', '-1', 'ten']) expect(readLimit(bad, 50)).toBeNull();
    expect(readHelperLimits({ perTask: 16, parallel: 3 })).toEqual({ perTask: 16, parallel: 3 });
    expect(readHelperLimits({ perTask: 16, parallel: 9 })).toBeNull();
    expect(readHelperLimits({ perTask: 16, parallel: 3, more: 1 })).toBeNull();
  });

  for (const locale of ['en', 'ar'] as const) {
    it(`${locale}: opens from the chat menu with the defaults, saves new limits, and refuses out of range`, async () => {
      const copy = COPY[locale];
      const { bridge, invoke } = watched(createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' }));
      openChat(bridge, locale);
      const user = userEvent.setup();
      await screen.findByRole('button', { name: copy.chatMore });
      await pickChatMenu(user, copy.chatMore, copy.agentsHelpersOpen);
      const form = screen.getByRole('form', { name: copy.agentsHelpersTitle });
      const perTask = within(form).getByRole('spinbutton', { name: copy.agentsHelpersPerTask });
      const parallel = within(form).getByRole('spinbutton', { name: copy.agentsHelpersParallel });
      await waitFor(() => expect(perTask).toHaveValue(16));
      expect(parallel).toHaveValue(3);
      await user.clear(perTask);
      await user.type(perTask, '40');
      await user.clear(parallel);
      await user.type(parallel, '9');
      await user.click(within(form).getByRole('button', { name: copy.agentsHelpersSave }));
      expect(within(form).getByRole('alert')).toHaveTextContent(fillTemplate(copy.agentsHelpersInvalid, { perTask: '50', parallel: '8' }));
      await user.clear(parallel);
      await user.type(parallel, '6');
      await user.click(within(form).getByRole('button', { name: copy.agentsHelpersSave }));
      await waitFor(() => expect(invoke).toHaveBeenCalledWith('thread.setHelpers', { threadId: THREAD.id, limits: { perTask: 40, parallel: 6 } }));
      expect(await within(form).findByText(copy.agentsHelpersSaved)).toBeInTheDocument();
      await user.click(within(form).getByRole('button', { name: copy.agentsHelpersReset }));
      await waitFor(() => expect(invoke).toHaveBeenCalledWith('thread.setHelpers', { threadId: THREAD.id, limits: null }));
      await waitFor(() => expect(perTask).toHaveValue(16));
    });
  }
});
