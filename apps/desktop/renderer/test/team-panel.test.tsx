import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, JobView, MajarraBridge, PendingApproval } from '../src/bridge';
import { ENGINE_NAME } from '../src/bots/engineNames';
import { ChatView } from '../src/chat/ChatView';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS } from '../src/mockBridge';
import { SAMPLE_TEAM, SAMPLE_TEAM_LIVE } from '../src/mock/orchestra';
import type { LiveState, TeamLiveView } from '../src/teams/live';
import { TeamPanel } from '../src/teams/TeamPanel';
import { createWorkPanelStore, WorkPanelContext } from '../src/shell/workPanelStore';
import { askOf, one } from './helpers';
import en from '../src/i18n/en.json';

// A team at work: every role in the Team tab, what they ask at the composer, and answers to compare.

const THREAD = SAMPLE_TEAM_LIVE.threadId;
const fill = (key: keyof typeof en, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), en[key]);
const chatOf = (roleId: string) => SAMPLE_TEAM_LIVE.roles.find((r) => r.roleId === roleId)?.threadId ?? '';

/** The sample run in the middle of its work: the builder works, the writer waits for the person, the reviewer for its turn. */
function atWork(states: Partial<Record<string, LiveState>> = {}, more: Partial<TeamLiveView> = {}): TeamLiveView {
  const now: Partial<Record<string, LiveState>> = { page: 'working', words: 'needs_you', check: 'waiting', ...states };
  return {
    ...SAMPLE_TEAM_LIVE,
    status: 'running',
    roles: SAMPLE_TEAM_LIVE.roles.map((r) => {
      const state = now[r.roleId] ?? r.state;
      return state === 'waiting' ? { ...r, state, threadId: null, startedAt: null, seconds: 0 } : { ...r, state };
    }),
    ...more,
  };
}

type Bend = Partial<Record<BridgeChannel, (payload: never) => unknown>>;
const ok = (data: unknown) => ({ ok: true, data });
function bridgeOf(live: () => TeamLiveView | null, bend: Bend = {}) {
  const threads = SAMPLE_THREADS.map((x) => (x.id === THREAD ? { ...x, teamId: SAMPLE_TEAM.id } : x));
  const mock = createMockBridge({ threads, bots: SAMPLE_BOTS, messages: { [THREAD]: [{ role: 'user', text: 'Hi' }] }, reply: 'manual' });
  const listeners = new Set<(payload: unknown) => void>();
  const all: Bend = { 'team.live': () => ok({ live: live() }), ...bend };
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => {
    const bent = all[channel]?.(payload as never);
    return bent === undefined ? mock.invoke(channel, payload as never) : Promise.resolve(bent);
  });
  const bridge: MajarraBridge = {
    ...mock,
    invoke: invoke as unknown as MajarraBridge['invoke'],
    onTeamUpdated: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    bridge,
    push: (payload: unknown) => act(() => listeners.forEach((l) => l(payload))),
    calls: (channel: BridgeChannel) => invoke.mock.calls.filter(([c]) => c === channel).map(([, p]) => p),
  };
}
async function openPanel(live: TeamLiveView | null, bend?: Bend, threadId = THREAD) {
  let now = live;
  const made = bridgeOf(() => now, bend);
  const onOpenThread = vi.fn();
  render(<TeamPanel bridge={made.bridge} threadId={threadId} onOpenThread={onOpenThread} />);
  if (live) await screen.findByRole('region', { name: live.teamName });
  return { ...made, onOpenThread, user: userEvent.setup(), main: (next: TeamLiveView | null) => (now = next) };
}
const row = (name: string) => screen.getByText(name, { selector: 'b' }).closest('li') as HTMLElement;
const button = (key: keyof typeof en, role: string) => screen.getByRole('button', { name: fill(key, { role }) });

describe('the Team tab', () => {
  it('opens once by itself for a team that Majarra closed on, with the way to go on', async () => {
    window.localStorage.clear();
    const store = createWorkPanelStore();
    const live = atWork({ page: 'stopped', words: 'stopped' }, { status: 'interrupted' });
    render(
      <WorkPanelContext value={{ store, chat: THREAD, covered: false, onlyAsked: false }}>
        <TeamPanel bridge={bridgeOf(() => live).bridge} threadId={THREAD} />
      </WorkPanelContext>,
    );
    await waitFor(() => expect(store.get().chats.get(THREAD)).toEqual({ open: true, tab: 'team' }));
    expect(within(store.host('team')).getByRole('button', { name: en.teamLiveGoOn })).toBeEnabled();
    act(() => store.close(THREAD));
    act(() => store.once(`team-cut:${String(live.teamRunId)}`, THREAD, 'team'));
    expect(store.get().chats.get(THREAD)?.open).toBe(false);
  });

  it('shows every step with each role\'s state, engine and time, and a helper under its role', async () => {
    await openPanel(atWork());
    const steps = within(screen.getByRole('list', { name: en.teamRoles }));
    expect(steps.getAllByText(en.teamSideBySide)).toHaveLength(1);
    expect(row('Planner')).toHaveTextContent(`${en.teamStatusDone}42 s${ENGINE_NAME.claude}`);
    expect(row('Writer')).toHaveTextContent(en.botStateWaiting);
    expect(row('Reviewer')).toHaveTextContent(en.teamStateWaiting);
    expect(within(row('Page builder')).getByRole('list', { name: fill('teamLiveHelpersOf', { role: 'Page builder' }) })).toHaveTextContent('Look up the old colours');
    expect(screen.getByText(`${en.teamLiveSentBackOne}.`)).toBeInTheDocument();
  });

  it('draws a planet only for a role that a bot plays', async () => {
    const bot = SAMPLE_BOTS[1];
    const team = { ...SAMPLE_TEAM, roles: SAMPLE_TEAM.roles.map((r) => (r.id === 'page' ? { ...r, botId: bot?.id } : r)) };
    await openPanel(atWork(), { 'team.list': () => ok({ teams: [team] }) });
    // The bot's role and the helper under it are its planet, the other roles are not.
    const page = row(SAMPLE_TEAM_LIVE.roles.find((r) => r.roleId === 'page')?.label ?? '');
    await waitFor(() => expect(page.querySelectorAll('.planet')).toHaveLength(2));
    expect(page.querySelector('.planet')).toHaveAttribute('data-color', bot?.avatar);
    expect(document.querySelectorAll('.planet')).toHaveLength(2);
    expect(screen.getAllByRole('img', { name: en.botStateWaiting })[0]).toHaveClass('role-mark');
  });

  describe('a turn that ended', () => {
    const goal = (status: JobView['status']): JobView => ({
      id: 'job-1',
      threadId: THREAD,
      goal: 'Open the shop',
      status,
      budgetUsd: null,
      block: null,
      items: [],
      spentUsd: 0,
      spentEstimated: false,
      usage: { inputTokens: 0, outputTokens: 0, workMs: 0, runs: 0 },
      helpers: [],
      createdAt: '2026-12-13T09:00:00.000Z',
      updatedAt: '2026-12-13T09:05:00.000Z',
    });
    const said = async (status: JobView['status'] | null, live: TeamLiveView) => {
      await openPanel(live, { 'job.get': () => ok(status && goal(status)) });
      return screen.getAllByRole('status')[0] as HTMLElement;
    };
    const midway = atWork({ page: 'done', words: 'done', check: 'waiting' }, { status: 'done' });

    it('is not called done while its goal waits for the person or goes on', async () => {
      const line = await said('blocked', midway);
      expect(line).toHaveTextContent(en.teamTurnDone);
      await waitFor(() => expect(line).toHaveTextContent(en.teamGoalWaits));
      expect(screen.getByText(en.teamGoalWaits)).toHaveAttribute('data-needs-you');
    });

    it('says that the goal goes on', async () => {
      const line = await said('running', midway);
      await waitFor(() => expect(line).toHaveTextContent(en.teamGoalOn));
    });

    it('is done only when every role is, and no goal is open', async () => {
      const every = atWork({ page: 'done', words: 'done', check: 'done' }, { status: 'done' });
      expect(await said('done', every)).toHaveTextContent(new RegExp(`^${en.teamStatusDone}$`));
    });

    it('with roles that had no turn it is the turn that is done', async () => {
      expect(await said(null, midway)).toHaveTextContent(new RegExp(`^${en.teamTurnDone}$`));
    });
  });

  it('is not there in a chat with no team and no helpers', async () => {
    const { calls } = await openPanel(null);
    await waitFor(() => expect(calls('team.live')).toHaveLength(1));
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('the planned and the used model both show when they differ', async () => {
    await openPanel(atWork());
    expect(row('Page builder')).toHaveTextContent(ENGINE_NAME.codex);
    expect(row('Page builder')).toHaveTextContent(fill('teamLivePlanned', { planned: ENGINE_NAME.claude }));
    expect(row('Planner')).not.toHaveTextContent('You picked');
  });

  it('follows what main pushes, and only for this chat', async () => {
    const { push } = await openPanel(atWork());
    push({ ...atWork({ page: 'failed' }), threadId: SAMPLE_THREADS[1]?.id });
    push({ nonsense: true });
    expect(row('Page builder')).toHaveTextContent(en.botStateThinking);
    push(atWork({ page: 'done', check: 'working' }));
    expect(row('Page builder')).toHaveTextContent(en.teamStatusDone);
    expect(row('Reviewer')).toHaveTextContent(en.botStateThinking);
  });

  it('a missed event is repaired by team.live on focus', async () => {
    const { main } = await openPanel(atWork());
    main(atWork({ words: 'done', page: 'done', check: 'working' }));
    expect(row('Writer')).toHaveTextContent(en.botStateWaiting);
    fireEvent.focus(window);
    await waitFor(() => expect(row('Writer')).toHaveTextContent(en.teamStatusDone));
  });

  it('Stop on one role leaves the others working', async () => {
    const { user, calls, push } = await openPanel(atWork(), { 'run.cancel': () => ok({ cancelled: true }) });
    await user.click(button('teamLiveStop', 'Page builder'));
    expect(calls('run.cancel')).toEqual([{ threadId: chatOf('page') }]);
    expect(await screen.findByText(fill('teamLiveStopped', { role: 'Page builder' }))).toBeInTheDocument();
    push(atWork({ page: 'stopped' }));
    expect(screen.queryByRole('button', { name: fill('teamLiveStop', { role: 'Page builder' }) })).not.toBeInTheDocument();
    expect(button('teamLiveStop', 'Writer')).toBeEnabled();
  });

  it('passes words on to one role, and keeps them when they did not arrive', async () => {
    let outcome = 'approval_pending';
    const note = { id: 'n', text: 'Use blue' };
    const { user, calls } = await openPanel(atWork(), { 'thread.queue.steer': () => ok({ outcome, note, runId: null, reason: null, queued: [] }) });
    await user.click(button('teamLiveSteer', 'Page builder'));
    await user.keyboard('Use blue{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(fill('teamLiveToldAsk', { role: 'Page builder' }));
    expect(screen.getByRole('textbox', { name: fill('teamLiveSteer', { role: 'Page builder' }) })).toHaveValue('Use blue');
    outcome = 'steered';
    await user.keyboard('{Enter}');
    expect(await screen.findByText(fill('teamLiveTold', { role: 'Page builder' }))).toBeInTheDocument();
    expect(calls('thread.queue.steer').at(-1)).toEqual({ threadId: chatOf('page'), text: 'Use blue' });
    expect(button('teamLiveSteer', 'Page builder')).toHaveFocus();
  });

  it('the panel is reachable and named by keyboard', async () => {
    const { user, onOpenThread } = await openPanel(atWork());
    const names: (string | null)[] = [];
    for (let i = 0; i < 8; i++) {
      await user.tab();
      names.push(document.activeElement?.getAttribute('aria-label') ?? null);
    }
    const says = (key: keyof typeof en, role: string) => fill(key, { role });
    expect(names).toEqual([
      says('teamLiveOpen', 'Planner'),
      says('teamLiveSteer', 'Page builder'),
      says('teamLiveStop', 'Page builder'),
      says('teamLiveOpen', 'Page builder'),
      says('teamLiveOpen', 'Look up the old colours'),
      says('teamLiveSteer', 'Writer'),
      says('teamLiveStop', 'Writer'),
      says('teamLiveOpen', 'Writer'),
    ]);
    await user.keyboard('{Enter}');
    expect(onOpenThread).toHaveBeenCalledWith(chatOf('words'));
    // In the chat of a role the way back is there too.
    expect(screen.queryByRole('button', { name: en.teamLiveTop })).not.toBeInTheDocument();
  });

  it('goes back to the team from the chat of a role', async () => {
    const { user, onOpenThread, push } = await openPanel(atWork(), {}, chatOf('page'));
    await user.click(screen.getByRole('button', { name: en.teamLiveTop }));
    expect(onOpenThread).toHaveBeenCalledWith(THREAD);
    push(atWork({ page: 'done' }));
    expect(row('Page builder')).toHaveTextContent(en.teamStatusDone);
  });

  it('goes on with a run that ended before its steps did', async () => {
    let fail = true;
    const { user, calls, push } = await openPanel(atWork({ words: 'limit', page: 'done' }, { status: 'budget' }), { 'team.continue': () => (fail ? { ok: false, error: { code: 'GONE', message: 'x' } } : ok({ runId: 'r' })) });
    expect(screen.getByText(en.teamStatusBudget)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.teamLiveGoOn }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.teamLiveGoOnFailed);
    fail = false;
    await user.click(screen.getByRole('button', { name: en.teamLiveGoOn }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(calls('team.continue').at(-1)).toEqual({ teamRunId: SAMPLE_TEAM_LIVE.teamRunId });
    push(atWork());
    expect(screen.queryByRole('button', { name: en.teamLiveGoOn })).not.toBeInTheDocument();
  });
});

describe('what a role asks', () => {
  it('a role\'s approval shows in the team\'s chat and the draft and cursor stay', async () => {
    const ask: PendingApproval = { approvalId: 'a1', runId: 'r1', toolCallId: 'c1', tool: 'Bash', summary: 'npm install', risk: 'medium', threadId: chatOf('words'), roleLabel: 'Writer' };
    let waiting: PendingApproval[] = [];
    const { bridge, push, calls } = bridgeOf(() => atWork(), {
      'approval.listPending': ((p: { family?: true }) => ok({ approvals: p.family ? waiting : [] })) as never,
      'approval.decide': () => {
        waiting = [];
        return ok({ approvalId: 'a1', decision: 'approved' });
      },
    });
    render(<ChatView bridge={bridge} threadId={THREAD} />);
    await screen.findByRole('list', { name: en.chatMessages });
    const user = userEvent.setup();
    const box = screen.getByRole('textbox', { name: en.msgFromYou });
    await user.type(box, 'Half a thought');
    waiting = [ask];
    push(atWork());
    const card = await screen.findByRole('region', { name: askOf('Bash', 'Writer') });
    expect(card).toHaveTextContent('npm install');
    expect(box).toHaveValue('Half a thought');
    expect(box).toHaveFocus();

    await user.click(one(card, '.btn-primary'));
    await waitFor(() => expect(screen.queryByText('npm install')).not.toBeInTheDocument());
    expect(calls('approval.decide')).toEqual([{ approvalId: 'a1', decision: 'approve' }]);
    expect(box).toHaveFocus();
    expect(box).toHaveValue('Half a thought');
  });
});

describe('answers to compare', () => {
  const roles = SAMPLE_TEAM_LIVE.roles.slice(1, 3).map((r, i) => ({ ...r, stage: 0, state: 'done' as const, label: `Answer ${String(i + 1)}`, used: { engine: i === 0 ? 'claude' : 'openai', model: null } }));
  const live: TeamLiveView = { ...SAMPLE_TEAM_LIVE, style: 'compare', status: 'done', roles, helpers: [], sentBack: 0 };
  const said = (text: string) => ok({ id: 'x', title: 'x', messages: [{ id: 'm', threadId: 'x', role: 'assistant', text, createdAt: '2026-12-24T09:02:00.000Z' }], hasMore: false });
  async function openCompare(bend: Bend = {}) {
    const chat = { id: THREAD, title: 'Compare', teamId: SAMPLE_TEAM.id, hasMore: false };
    const messages = [
      { id: 'm1', threadId: THREAD, role: 'user', text: 'Name it', createdAt: '2026-12-24T09:00:00.000Z' },
      { id: 'm2', threadId: THREAD, role: 'assistant', text: 'Both', createdAt: '2026-12-24T09:05:00.000Z', why: { code: 'team', detail: 'Compare answers' } },
    ];
    let team: string | undefined = SAMPLE_TEAM.id;
    const made = bridgeOf(() => live, {
      'thread.get': ((p: { threadId: string }) => (p.threadId === THREAD ? ok({ ...chat, teamId: team, messages }) : said(p.threadId === chatOf('page') ? 'Call it **Nova**' : 'Call it Orbit'))) as never,
      'team.keep': () => {
        team = undefined;
        return ok({ id: THREAD, title: 'Compare' });
      },
      ...bend,
    });
    render(<ChatView bridge={made.bridge} threadId={THREAD} />);
    const region = await screen.findByRole('region', { name: en.teamCompareTitle });
    return { ...made, region: within(region), user: userEvent.setup() };
  }

  it('keep shows the kept answer and turns the chip into the model', async () => {
    const { region, user, calls } = await openCompare();
    expect(await region.findByText('Nova')).toBeInTheDocument();
    expect(await region.findByText('Call it Orbit')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: fill('teamChip', { name: SAMPLE_TEAM.name }) })).toBeInTheDocument();
    await user.click(region.getByRole('button', { name: fill('teamKeepNamed', { name: 'Answer 2' }) }));
    expect(await region.findByText(en.teamKept)).toBeInTheDocument();
    expect(region.getByRole('status')).toHaveTextContent(fill('teamKeptSay', { name: 'Answer 2', engine: ENGINE_NAME.openai }));
    expect(calls('team.keep')).toEqual([{ teamRunId: live.teamRunId, roleId: 'words' }]);
    expect(region.queryByRole('button', { name: new RegExp(en.teamKeep) })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: en.teamOff })).not.toBeInTheDocument());
  });

  it('says when an answer could not be kept, and lets the person try again', async () => {
    const { region, user } = await openCompare({ 'team.live': () => ok({ live: { ...live, teamRunId: '0c4e0000-0000-4000-8000-000000000999' } }), 'team.keep': () => ({ ok: false, error: { code: 'X', message: 'x' } }) });
    await user.click(region.getByRole('button', { name: fill('teamKeepNamed', { name: 'Answer 1' }) }));
    expect(await region.findByRole('alert')).toHaveTextContent(en.teamKeepFailed);
    expect(region.getByRole('button', { name: fill('teamKeepNamed', { name: 'Answer 1' }) })).toBeInTheDocument();
  });
});
