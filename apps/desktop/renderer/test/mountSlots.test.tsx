import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import { EngineConnect } from '../src/engines/EngineConnect';
import { ENGINES } from '../src/engines/detect';
import { GodModeScreen } from '../src/godmode/GodModeScreen';
import { SettingsScreen, type SettingsGroup } from '../src/settings/SettingsScreen';
import en from '../src/i18n/en.json';

// Where each package's parts go. The parts are stand-ins here, so these tests are about the places
// and stay as they are while a package fills them; a package that is not ready shows nothing.
const on = vi.hoisted(() => ({ ready: true }));
const NONE = vi.hoisted(() => ({ list: [] as never[] }));

vi.mock('../src/godmode/ready', () => ({ get GOD_READY() { return on.ready; } }));
vi.mock('../src/teams/ready', () => ({ get TEAMS_READY() { return on.ready; } }));
vi.mock('../src/boards/ready', () => ({ get BOARDS_READY() { return on.ready; } }));
vi.mock('../src/library/ready', () => ({ get LIBRARY_READY() { return on.ready; } }));
vi.mock('../src/chat/ready', () => ({ get CHAT_READY() { return on.ready; } }));
vi.mock('../src/research/ready', () => ({ get RESEARCH_READY() { return on.ready; } }));

vi.mock('../src/boards/BoardsScreen', () => ({
  BoardsScreen: ({ open }: { open?: 'new' | { boardId: string } }) => <h2 data-testid="boards">{JSON.stringify(open ?? null)}</h2>,
}));
vi.mock('../src/library/LibraryScreen', () => ({ LibraryScreen: () => <h2 data-testid="library">library</h2> }));
vi.mock('../src/boards/BoardTab', async () => {
  const { WorkPanelSlot } = await import('../src/shell/WorkPanel');
  return { BoardTab: () => <WorkPanelSlot tab="board"><p data-testid="board-tab" /></WorkPanelSlot> };
});
vi.mock('../src/teams/TeamPanel', async () => {
  const { WorkPanelSlot } = await import('../src/shell/WorkPanel');
  return { TeamPanel: () => <WorkPanelSlot tab="team"><p data-testid="team-tab" /></WorkPanelSlot> };
});
vi.mock('../src/chat/SidePanel', async () => {
  const { WorkPanelSlot } = await import('../src/shell/WorkPanel');
  return { SidePanel: () => <WorkPanelSlot tab="side"><p data-testid="side-tab" /></WorkPanelSlot> };
});
vi.mock('../src/chat/usePlanMode', () => ({
  usePlanMode: (bridge: unknown) => (bridge ? { on: true, plan: { id: 'p', text: 'plan', status: 'draft', createdAt: '2026-12-24T09:00:00.000Z' }, setOn: () => undefined, goOn: () => undefined } : { on: false, plan: null, setOn: () => undefined, goOn: () => undefined }),
}));
vi.mock('../src/chat/PlanCard', () => ({ PlanCard: () => <p data-testid="plan-card" /> }));
vi.mock('../src/chat/PlanButton', () => ({ PlanButton: () => <span data-testid="plan-button" /> }));
vi.mock('../src/godmode/useGodReport', () => ({ useGodReport: (bridge: unknown) => (bridge ? 'session-1' : null) }));
vi.mock('../src/godmode/GodReport', () => ({ GodReport: ({ sessionId }: { sessionId: string }) => <p data-testid="god-report">{sessionId}</p> }));
vi.mock('../src/godmode/PastedKeyNotice', () => ({ PastedKeyNotice: () => <p data-testid="pasted-key" /> }));
vi.mock('../src/teams/TeamChip', () => ({ TeamChip: () => <span data-testid="team-chip" /> }));
vi.mock('../src/research/ResearchChip', () => ({ ResearchChip: ({ on: asked }: { on: boolean }) => <span data-testid="research-chip">{String(asked)}</span> }));
vi.mock('../src/chat/ChatRowMenu', () => ({ ChatRowMenu: ({ thread }: { thread: { title: string } }) => <span data-testid="row-menu">{thread.title}</span> }));
vi.mock('../src/teams/TeamCheck', () => ({
  TeamCheck: ({ minutes, onCheck }: { minutes: number; onCheck: (ok: boolean) => void }) => (
    <button type="button" data-testid="team-check" onClick={() => onCheck(false)}>
      {String(minutes)}
    </button>
  ),
}));
vi.mock('../src/engines/ToolInstall', () => ({ ToolInstall: ({ engine, action }: { engine: string; action: string }) => <p data-testid="tool-install">{`${engine} ${action}`}</p> }));
vi.mock('../src/voice/ReadAloudButton', () => ({ ReadAloudButton: ({ text }: { text: string }) => <span data-testid="read-aloud">{text}</span> }));
vi.mock('../src/chat/ReplyActions', () => ({ ReplyActions: ({ message }: { message: { id: string } }) => <span data-testid="reply-actions">{message.id}</span> }));
vi.mock('../src/research/SourceList', () => ({ SourceList: () => <p data-testid="sources" /> }));
vi.mock('../src/research/SourceMark', () => ({ SourceMark: ({ numbers }: { numbers: readonly number[] }) => <sup data-testid="cite">{numbers.join()}</sup> }));
vi.mock('../src/research/PictureResult', () => ({ PictureResult: () => <p data-testid="picture" /> }));
vi.mock('../src/teams/CompareReply', () => ({ CompareReply: () => <p data-testid="compare" /> }));
vi.mock('../src/boards/DiagramBlock', () => ({ DiagramBlock: ({ code }: { code: string }) => <p data-testid="diagram">{code}</p> }));
vi.mock('../src/chat/WhyMark', () => ({ WhyMark: ({ why }: { why: { code: string } }) => <span data-testid="why">{why.code}</span> }));
vi.mock('../src/teams/useFamilyApproval', () => ({ useFamilyApproval: ({ bridge }: { bridge: unknown }) => (bridge ? <p data-testid="family-ask" /> : null) }));
function section(id: string) {
  return () => <section data-testid={id} />;
}
vi.mock('../src/settings/ResearchKeySection', () => ({ ResearchKeySection: section('set-research') }));
vi.mock('../src/settings/PictureMakerSection', () => ({ PictureMakerSection: section('set-pictures') }));
vi.mock('../src/settings/ReadAloudSection', () => ({ ReadAloudSection: section('set-read-aloud') }));
vi.mock('../src/settings/KeysSection', () => ({ KeysSection: section('set-keys') }));
vi.mock('../src/settings/ArchivedChats', () => ({ ArchivedChats: section('set-archived') }));
vi.mock('../src/godmode/NeverRulesSection', () => ({ NeverRulesSection: section('set-never') }));
vi.mock('../src/godmode/PastSessionsSection', () => ({ PastSessionsSection: section('set-past') }));

function entry(from: string) {
  return (ctx: { setResearch: (now: boolean) => void }) => [
    { id: from, icon: 'open' as const, label: `${from} entry`, run: () => (from === 'research' ? ctx.setResearch(true) : undefined) },
  ];
}
vi.mock('../src/sheets/plus', () => ({ sheetPlus: entry('sheet') }));
vi.mock('../src/teams/plus', () => ({ teamPlus: entry('team') }));
vi.mock('../src/chat/plus', () => ({ promptPlus: entry('prompt') }));
vi.mock('../src/research/plus', () => ({ researchPlus: entry('research') }));
vi.mock('../src/godmode/useParked', () => ({
  useParked: (bridge: unknown, threads: readonly { id: string }[]) => (bridge && threads[1] ? [{ threadId: threads[1].id, botId: null, line: 'Sign in to the host', kind: 'plan', since: Date.now() }] : NONE.list),
}));
vi.mock('../src/chat/usePlanDrafts', () => ({
  usePlanDrafts: (bridge: unknown, threads: readonly { id: string }[]) => (bridge && threads[2] ? [{ threadId: threads[2].id, botId: null, line: 'Read the plan', kind: 'plan', since: Date.now() }] : NONE.list),
}));

beforeEach(() => {
  on.ready = true;
});

const thread = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];

async function openApp(options: MockBridgeOptions = {}) {
  const mock = createMockBridge({ threads: SAMPLE_THREADS, bots: SAMPLE_BOTS, ...options });
  const invoke = vi.fn(mock.invoke);
  const user = userEvent.setup();
  render(<App bridge={{ ...mock, invoke }} />);
  const list = await screen.findByRole('list', { name: en.threadsNav });
  return { user, list, invoke };
}
async function openChat(options: MockBridgeOptions = {}) {
  const app = await openApp(options);
  await app.user.click(within(app.list).getByRole('button', { name: new RegExp(thread.title) }));
  await screen.findByRole('heading', { level: 2, name: thread.title });
  return app;
}
const reply = { role: 'assistant' as const, text: 'It rained [1].\n\n```mermaid\ngraph TD\n```', why: { code: 'short_message', detail: 'haiku' } };
const places = () => within(screen.getByRole('navigation', { name: en.sideNav })).getAllByRole('button').map((b) => b.textContent);
const panel = () => screen.getByRole('complementary', { name: en.workPanel, hidden: true });

describe('places of the packages', () => {
  it('puts Boards and Library between Routines and Connected apps, and opens them', async () => {
    const { user } = await openApp();
    await waitFor(() => expect(places()).toContain(en.routinesNav));
    const at = places().indexOf(en.routinesNav);
    expect(places().slice(at, at + 4)).toEqual([en.routinesNav, en.boardTitle, en.libraryTitle, en.connTitle]);
    await user.click(screen.getByRole('button', { name: en.boardTitle }));
    expect(await screen.findByTestId('boards')).toHaveTextContent('null');
    await user.click(screen.getByRole('button', { name: en.libraryTitle }));
    expect(await screen.findByTestId('library')).toBeInTheDocument();
  });

  it('has them in the palette, with New board', async () => {
    const { user } = await openApp();
    await user.keyboard('{Control>}k{/Control}');
    const rows = () => screen.getAllByRole('option').map((o) => o.textContent);
    expect(rows()).toEqual(expect.arrayContaining([en.boardTitle, en.libraryTitle, en.boardNew]));
    expect(rows()).not.toContain(en.cmdDocuments);
    await user.click(screen.getByRole('option', { name: en.boardNew }));
    expect(await screen.findByTestId('boards')).toHaveTextContent('"new"');
  });

  it('gives a chat row its menu, and lists plans that wait and parked steps under Needs you', async () => {
    const { list } = await openApp();
    expect(within(list).getAllByTestId('row-menu')).toHaveLength(SAMPLE_THREADS.length);
    const needs = within(await screen.findByRole('list', { name: en.sideNeedsYou }));
    expect(needs.getByRole('button', { name: /Sign in to the host/ })).toBeInTheDocument();
    expect(needs.getByRole('button', { name: /Read the plan/ })).toBeInTheDocument();
  });

  it('has a team, a board and a side tab in the work panel, in the order of the list', async () => {
    const { user } = await openChat();
    await user.click(screen.getByRole('button', { name: en.workPanelNeedsYou }));
    expect(within(panel()).getAllByRole('tab').map((tab) => tab.textContent)).toEqual([en.workTabPlan, en.teamTab, en.boardTab, en.chatSideTab]);
  });

  it('shows the plan draft over the God mode report in the Plan tab, and starts no goal in plan mode', async () => {
    await openChat();
    const card = within(panel()).getByTestId('plan-card');
    const report = within(panel()).getByTestId('god-report');
    expect(report).toHaveTextContent('session-1');
    expect(card.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: en.agentsGoalMode })).not.toBeInTheDocument();
  });

  it('puts the chips, the pasted key notice and what the family asks at the composer', async () => {
    await openChat();
    const box = screen.getByRole('textbox').closest('form') as HTMLElement;
    for (const id of ['team-chip', 'plan-button', 'research-chip', 'pasted-key']) expect(within(box).getByTestId(id), id).toBeInTheDocument();
    expect(screen.getByTestId('family-ask').parentElement).toBe(box.parentElement);
  });

  it('adds what the packages offer to the plus menu, and Web research to the next message only', async () => {
    const { user, invoke } = await openChat();
    await user.click(screen.getByRole('button', { name: en.chatPlusMenu }));
    const labels = screen.getAllByRole('menuitem').map((e) => e.textContent);
    expect(labels.filter((l) => l?.includes('entry'))).toEqual(['sheet entry', 'team entry', 'prompt entry', 'research entry']);
    await user.click(screen.getByRole('menuitem', { name: 'research entry' }));
    expect(screen.getByTestId('research-chip')).toHaveTextContent('true');
    await user.type(screen.getByRole('textbox'), 'What is new?{Enter}');
    await waitFor(() => expect(invoke).toHaveBeenCalledWith('thread.send', { threadId: thread.id, text: 'What is new?', research: true }));
  });

  it('puts actions, sources and marks on a reply, and draws a diagram block', async () => {
    await openChat({ messages: { [thread.id]: [reply] } });
    const log = await screen.findByRole('list', { name: en.chatMessages });
    await waitFor(() => expect(within(log).getByTestId('reply-actions')).toHaveTextContent(`${thread.id}-m0`));
    for (const id of ['read-aloud', 'sources', 'picture', 'compare']) expect(within(log).getByTestId(id), id).toBeInTheDocument();
    expect(within(log).getByTestId('cite')).toHaveTextContent('1');
    expect(within(log).getByTestId('diagram')).toHaveTextContent('graph TD');
    expect(within(log).getByTestId('why')).toHaveTextContent('short_message');
  });

  it('puts the new settings in their groups', () => {
    const at: readonly (readonly [SettingsGroup, readonly string[]])[] = [
      ['general', ['set-keys', 'set-archived']],
      ['ask', ['set-read-aloud']],
      ['bots', ['set-never', 'set-past']],
      ['accounts', ['set-research', 'set-pictures']],
    ];
    const bridge = createMockBridge();
    for (const [group, ids] of at) {
      const { unmount } = render(<SettingsScreen bridge={bridge} onClose={() => undefined} startOn={group} />);
      const shown = screen.getByRole('tabpanel');
      for (const id of ids) expect(within(shown).getByTestId(id), id).toBeInTheDocument();
      unmount();
    }
  });

  it('offers to install or update a tool where it is missing or old', () => {
    const show = (state: 'not_installed' | 'unsupported_version' | 'signed_out') =>
      render(<EngineConnect bridge={createMockBridge()} engine={ENGINES.claude} status={{ kind: 'detected', result: { state } }} onRecheck={() => undefined} />);
    const first = show('not_installed');
    expect(screen.getByTestId('tool-install')).toHaveTextContent('claude install');
    first.unmount();
    const second = show('unsupported_version');
    expect(screen.getByTestId('tool-install')).toHaveTextContent('claude update');
    second.unmount();
    show('signed_out');
    expect(screen.queryByTestId('tool-install')).not.toBeInTheDocument();
  });

  it('checks the team before God mode can start', async () => {
    const user = userEvent.setup();
    render(<GodModeScreen bridge={createMockBridge()} threadId={thread.id} botId={null} onClose={() => undefined} />);
    await user.type(screen.getAllByRole('textbox').at(-1) as HTMLElement, en.godPhrase);
    expect(screen.getByRole('button', { name: en.godOn })).toBeEnabled();
    expect(screen.getByTestId('team-check')).toHaveTextContent('60');
    await user.click(screen.getByTestId('team-check'));
    expect(screen.getByRole('button', { name: en.godOn })).toBeDisabled();
  });

  it('shows nothing of a package that is not ready', async () => {
    on.ready = false;
    const { user } = await openChat({ messages: { [thread.id]: [reply] } });
    await screen.findByText(/It rained/);
    expect(screen.getByText(/It rained/)).toHaveTextContent('It rained [1].');
    const known = ['row-menu', 'plan-card', 'plan-button', 'god-report', 'pasted-key', 'team-chip', 'research-chip', 'family-ask', 'reply-actions', 'read-aloud', 'sources', 'picture', 'compare', 'cite', 'diagram', 'why', 'board-tab', 'team-tab', 'side-tab'];
    for (const id of known) expect(screen.queryByTestId(id), id).not.toBeInTheDocument();
    expect(places()).not.toContain(en.boardTitle);
    expect(places()).not.toContain(en.libraryTitle);
    expect(screen.queryByRole('button', { name: /Sign in to the host/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.chatPlusMenu }));
    expect(screen.queryByText(en.chatPlusTools)).not.toBeInTheDocument();
    await user.keyboard('{Escape}{Control>}k{/Control}');
    const rows = screen.getAllByRole('option').map((o) => o.textContent);
    expect(rows).toContain(en.cmdDocuments);
    for (const row of [en.boardTitle, en.boardNew, en.libraryTitle]) expect(rows).not.toContain(row);
  });
});
