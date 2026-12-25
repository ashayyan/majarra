import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
import { BoardsScreen } from '../src/boards/BoardsScreen';
import type { BridgeChannel, BridgeRequests, MajarraBridge } from '../src/bridge';
import type { BoardContent } from '../src/featureRequests';
import en from '../src/i18n/en.json';
import { useKeymap } from '../src/keymap/useKeymap';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';

const BOARD = 'b0a2d000-0000-4000-8000-000000000001';
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const TILE = (n: number) => `b0a2d000-0000-4000-8000-00000000010${String(n)}`;
const words = (key: keyof typeof en, values: Record<string, string>) => en[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '');
/** The width the grid takes before it knows its own, in columns. */
const COLUMN = (1000 + 12) / 12;

async function open(over: Partial<Record<BridgeChannel, unknown>> = {}) {
  const mock = createMockBridge({});
  const answers = { ...over };
  const calls: { channel: BridgeChannel; payload: unknown }[] = [];
  const invoke = (async (channel: BridgeChannel, payload: never) => {
    calls.push({ channel, payload });
    return channel in answers ? answers[channel] : mock.invoke(channel, payload);
  }) as MajarraBridge['invoke'];
  const copyText = vi.fn(async () => true);
  const on = { close: vi.fn(), thread: vi.fn(), routine: vi.fn(), draft: vi.fn() };
  const App = () => {
    useKeymap(() => false);
    return <BoardsScreen bridge={{ ...mock, invoke, copyText }} onClose={on.close} open={{ boardId: BOARD }} bots={SAMPLE_BOTS} onOpenThread={on.thread} onNewRoutine={on.routine} onDraft={on.draft} />;
  };
  render(<App />);
  await screen.findByRole('heading', { name: 'Shop at a glance' });
  return { mock, answers, on, copyText, user: userEvent.setup(), changes: () => calls.filter((c) => c.channel === 'board.change').map((c) => (c.payload as BridgeRequests['board.change']).changes) };
}
const tile = (name: string) => screen.getByRole('group', { name });
const at = (name: string) => (tile(name).closest('[data-tile]') as HTMLElement).dataset.place;
const menu = async (user: ReturnType<typeof userEvent.setup>, name: string, item: keyof typeof en) => {
  await user.click(within(tile(name)).getByRole('button', { name: words('boardMoreFor', { name }) }));
  await user.click(within(tile(name)).getByRole('menuitem', { name: en[item] }));
};
/** What a bot does to a tile while the person looks at it. */
const botUpdates = (mock: MajarraBridge, n: number, name: string, content: BoardContent) =>
  act(() => mock.invoke('board.keep', { board: { id: BOARD }, threadId: THREAD, tiles: [{ name, content, view: {} }], over: TILE(n) }));
const rows = (...sales: number[]): BoardContent => ({ kind: 'data', columns: ['Month', 'Sales', 'Costs'], rows: sales.map((s, i) => [`M${String(i)}`, s, 1]) });
const drag = (el: Element, dx: number, dy: number, release = true) => {
  const event = { button: 0, pointerId: 1, clientX: 300, clientY: 300 };
  fireEvent.pointerDown(el, event);
  fireEvent.pointerMove(window, { ...event, clientX: 300 + dx / 2, clientY: 300 + dy / 2 });
  fireEvent.pointerMove(window, { ...event, clientX: 300 + dx, clientY: 300 + dy });
  if (release) fireEvent.pointerUp(window, { ...event, clientX: 300 + dx, clientY: 300 + dy });
};

describe('moving a tile', () => {
  it('by its head: neighbours make room, and one drag is one step', async () => {
    const { changes } = await open();
    drag(within(tile('Sales by month')).getByRole('heading'), 6 * COLUMN, 0);
    await waitFor(() => expect(changes()).toHaveLength(1));
    // The dragged tile comes first: main names the step after it.
    expect(changes()[0]?.[0]).toEqual({ op: 'place', tileId: TILE(2), place: { x: 6, y: 3, w: 6, h: 8 } });
    expect(at('Sales by month')).toBe('6,3,6,8');
    expect(at('How an order moves')).not.toBe('6,3,6,8');
    expect(await screen.findByRole('button', { name: words('boardUndoNamed', { step: 'Move Sales by month' }) })).toBeEnabled();
  });

  it('by its corner it gets another size', async () => {
    const { changes } = await open();
    drag(tile('To do').querySelector('.tile-corner') as Element, 2 * COLUMN, 80);
    await waitFor(() => expect(changes()[0]?.[0]).toEqual({ op: 'place', tileId: TILE(4), place: { x: 0, y: 11, w: 8, h: 6 } }));
  });

  it("a bot's update during a drag does not move the tile", async () => {
    const { mock, changes } = await open();
    drag(within(tile('Sales by month')).getByRole('heading'), 6 * COLUMN, 0, false);
    const held = tile('Sales by month').closest('[data-tile]') as HTMLElement;
    const style = held.getAttribute('style');
    await botUpdates(mock, 2, 'Sales by month', rows(1, 2));
    // Its new rows are there, and it is still under the pointer.
    await waitFor(() => expect(within(tile('Sales by month')).getByRole('group', { name: /Sales by month/ })).toBeInTheDocument());
    expect(held.getAttribute('style')).toBe(style);
    fireEvent.pointerUp(window, { pointerId: 1, clientX: 300 + 6 * COLUMN, clientY: 300 });
    await waitFor(() => expect(changes()[0]?.[0]).toMatchObject({ tileId: TILE(2), place: { x: 6, y: 3 } }));
    await waitFor(() => expect(document.querySelectorAll('.viz-bar')).toHaveLength(4));
  });

  it('Escape during a drag puts it back and saves nothing', async () => {
    const { changes, on } = await open();
    drag(within(tile('Sales by month')).getByRole('heading'), 6 * COLUMN, 0, false);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(at('Sales by month')).toBe('0,3,6,8');
    expect(changes()).toHaveLength(0);
    expect(on.close).not.toHaveBeenCalled();
  });

  it('pick up, move, drop and undo by keyboard', async () => {
    const { user, changes, on } = await open();
    const move = () => within(tile('Sales by month')).getByRole('button', { name: words('boardMove', { name: 'Sales by month' }) });
    move().focus();
    await user.keyboard('{Enter}');
    expect(move()).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(at('Sales by month')).toBe('2,3,6,8');
    expect(screen.getByText(words('boardPlaceSaid', { column: '3', row: '4', w: '6', h: '8' }))).toBeInTheDocument();
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(at('Sales by month')).toBe('2,3,5,8');
    expect(changes()).toHaveLength(0);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(changes()).toHaveLength(1));
    expect(changes()[0]?.[0]).toMatchObject({ op: 'place', place: { x: 2, y: 3, w: 5, h: 8 } });
    expect(move()).toHaveFocus();
    await screen.findByRole('button', { name: words('boardUndoNamed', { step: 'Resize Sales by month' }) });
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(at('Sales by month')).toBe('0,3,6,8'));

    await user.keyboard('{Enter}{ArrowDown}');
    expect(at('Sales by month')).not.toBe('0,3,6,8');
    await user.keyboard('{Escape}');
    expect(at('Sales by month')).toBe('0,3,6,8');
    expect(changes()).toHaveLength(1);
    expect(on.close).not.toHaveBeenCalled();
  });

  it('by buttons on the tile, without a drag', async () => {
    const { user, changes } = await open();
    await user.click(within(tile('To do')).getByRole('button', { name: words('boardMove', { name: 'To do' }) }));
    await user.click(screen.getByRole('button', { name: en.boardMoveRight }));
    await user.click(screen.getByRole('button', { name: en.boardWider }));
    await user.click(screen.getByRole('button', { name: en.boardDrop }));
    await waitFor(() => expect(changes()[0]?.[0]).toMatchObject({ tileId: TILE(4), place: { x: 1, w: 7 } }));
  });
});

describe('new data', () => {
  it('Refresh shows it is running and the tile keeps its old rows until new ones come', async () => {
    const { user, mock } = await open();
    await menu(user, 'Sales by month', 'boardRefresh');
    expect(await within(tile('Sales by month')).findByText(en.boardRefreshing)).toBeInTheDocument();
    expect(document.querySelectorAll('.viz-bar')).toHaveLength(8);
    await botUpdates(mock, 2, 'Sales by month', rows(5, 6, 7));
    await waitFor(() => expect(document.querySelectorAll('.viz-bar')).toHaveLength(6));
    expect(within(tile('Sales by month')).queryByText(en.boardRefreshing)).not.toBeInTheDocument();
  });

  it('a run that ends without new data says so, with its chat', async () => {
    const { user, mock, on } = await open();
    await menu(user, 'Sales by month', 'boardRefresh');
    await within(tile('Sales by month')).findByText(en.boardRefreshing);
    act(() => mock.emit({ threadId: THREAD, event: { type: 'result', status: 'completed', runId: 'r1', seq: 3 } }));
    expect(await screen.findByText(words('boardRefreshNothing', { name: 'Sales by month' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.boardOpenChat }));
    expect(on.thread).toHaveBeenCalledWith(THREAD);
  });

  it('no_tools says what to do instead', async () => {
    const { user } = await open({ 'board.refresh': { ok: true, data: { started: [], refused: [{ tileId: TILE(2), problem: 'no_tools' }] } } });
    await menu(user, 'Sales by month', 'boardRefresh');
    expect(await screen.findByText(en.boardProblemNoTools)).toBeInTheDocument();
  });

  it('Keep it fresh hands the routine editor the same words, then links the routine it made', async () => {
    const { user, on, mock, changes } = await open();
    await menu(user, 'Sales by month', 'boardFresh');
    const start = on.routine.mock.calls[0]?.[0] as { name: string; prompt: string; botId: string };
    expect(start).toMatchObject({ name: words('boardFreshName', { name: 'Sales by month' }), botId: SAMPLE_BOTS[0]?.id });
    expect(start.prompt).toBe(`Refresh these tiles on board ${BOARD} with new data: ${TILE(2)}. Look at each with boards__look first, keep its columns, then save it with boards__draw.`);
    const made = (await mock.invoke('routine.create', { botId: start.botId, name: start.name, prompt: start.prompt, schedule: { kind: 'cron', expr: '7 9 * * *' } } as never)) as { data: { id: string } };
    // The editor closed, and the focus comes back to the board.
    act(() => {
      (document.activeElement as HTMLElement).blur();
      within(tile('Sales by month')).getByRole('button', { name: words('boardMoreFor', { name: 'Sales by month' }) }).focus();
    });
    await waitFor(() => expect(changes().at(-1)).toEqual([{ op: 'routine', tileId: TILE(2), routineId: made.data.id }]));
  });
});

describe('what a tile holds', () => {
  it('a chart is changed on the board, as one undoable step', async () => {
    const { user, changes } = await open();
    await user.click(within(tile('Sales by month')).getByRole('button', { name: en.vizChange }));
    await user.click(screen.getByRole('radio', { name: en.vizAsLine }));
    await waitFor(() => expect(changes()[0]).toEqual([expect.objectContaining({ op: 'view', tileId: TILE(2), view: expect.objectContaining({ as: 'line' }) as unknown })]));
    expect(document.querySelectorAll('.viz-bar')).toHaveLength(0);
  });

  it("changed shows the bot's version and keeps the person's text to copy", async () => {
    const { user, answers, mock, copyText } = await open();
    await user.dblClick(screen.getByRole('button', { name: /^Pack, / }));
    await user.type(screen.getByRole('textbox', { name: en.boardRenameBox }), ' it well');
    // The bot was there first, and its push did not come through yet.
    answers['board.change'] = { ok: true, data: { ok: false, problem: 'changed' } };
    await botUpdates(mock, 3, 'How an order moves', { kind: 'diagram', nodes: [{ id: 'order', label: 'Order', shape: 'box' }, { id: 'send', label: 'Send', shape: 'box' }], links: [] });
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('button', { name: /^Send, / })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pack/ })).not.toBeInTheDocument();
    expect(screen.getByText(words('boardChangedFirst', { name: 'How an order moves' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.boardCopyMine }));
    expect(copyText).toHaveBeenCalledWith(expect.stringMatching(/Pack.* it well/));
  });

  it("undoing past a bot's update asks first", async () => {
    const { user, answers } = await open();
    answers['board.undo'] = { ok: true, data: { ok: false, problem: 'changed' } };
    await user.click(screen.getByRole('button', { name: words('boardUndoNamed', { step: 'Move Sales by month' }) }));
    expect(await screen.findByText(en.boardUndoOver)).toBeInTheDocument();
    delete answers['board.undo'];
    await user.click(screen.getByRole('button', { name: en.boardUndoAnyway }));
    await waitFor(() => expect(at('Sales by month')).toBe('0,15,6,8'));
  });

  it('a tile that is removed goes at once, with Undo beside the words', async () => {
    const { user } = await open();
    await menu(user, 'To do', 'boardRemove');
    expect(screen.queryByRole('group', { name: 'To do' })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: en.boardUndo }));
    expect(await screen.findByRole('group', { name: 'To do' })).toBeInTheDocument();
  });

  it('the focus goes to the next tile when one is removed, and to the title when none is left', async () => {
    const { user } = await open();
    const order = [...document.querySelectorAll<HTMLElement>('[data-tile]')].map((el) => el.getAttribute('aria-label') ?? '');
    const button = (name: string) => within(tile(name)).getByRole('button', { name: words('boardMoreFor', { name }) });
    await menu(user, order[1] ?? '', 'boardRemove');
    await waitFor(() => expect(button(order[2] ?? '')).toHaveFocus());
    // The last one has none after it.
    await menu(user, order[3] ?? '', 'boardRemove');
    await waitFor(() => expect(button(order[2] ?? '')).toHaveFocus());
    // From its full size it goes the same way.
    await menu(user, order[0] ?? '', 'boardOpenTile');
    await user.click(await screen.findByRole('button', { name: words('boardMoreFor', { name: order[0] ?? '' }) }));
    await user.click(screen.getByRole('menuitem', { name: en.boardRemove }));
    await waitFor(() => expect(button(order[2] ?? '')).toHaveFocus());
    await menu(user, order[2] ?? '', 'boardRemove');
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Shop at a glance' })).toHaveFocus());
  });

  it('opens at full size, and Escape goes back to the board', async () => {
    const { user, on } = await open();
    await menu(user, 'How an order moves', 'boardOpenTile');
    expect(await screen.findByRole('heading', { name: 'How an order moves' })).toHaveFocus();
    expect(document.querySelector('[data-tile]')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pack, / })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('group', { name: 'How an order moves' })).toBeInTheDocument();
    expect(on.close).not.toHaveBeenCalled();
  });

  it('Ask about this starts a chat with its name in the words', async () => {
    const { user, on } = await open();
    await menu(user, 'Sales by month', 'boardAsk');
    expect(on.draft).toHaveBeenCalledWith(words('boardAskDraft', { tile: 'Sales by month', board: 'Shop at a glance' }));
  });

  it("a bot's page runs only after Show, and a sheet says it cannot be shown", async () => {
    const { mock, user } = await open({ 'viz.frame': { ok: true, data: { url: 'majarra-viz://x/' } } });
    await act(() =>
      mock.invoke('board.change', {
        boardId: BOARD,
        changes: [
          { op: 'add', name: 'Game', content: { kind: 'page', html: '<b>hi</b>' } },
          { op: 'add', name: 'Prices', content: { kind: 'sheet', libraryId: 'b0a2d000-0000-4000-8000-0000000000aa' } },
        ],
      }),
    );
    const page = await screen.findByRole('group', { name: 'Game' });
    expect(page.querySelector('iframe')).toBeNull();
    await user.click(within(page).getByRole('button', { name: en.vizHtmlShow }));
    await waitFor(() => expect(page.querySelector('iframe')).toHaveAttribute('sandbox', 'allow-scripts'));
    expect(await within(tile('Prices')).findByRole('alert')).toHaveTextContent(en.fileViewGone);
  });
});

it('axe finds nothing on a board', async () => {
  await open();
  const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } });
  expect(result.violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
});
