import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BoardsScreen, type BoardTarget } from '../src/boards/BoardsScreen';
import { BoardTab } from '../src/boards/BoardTab';
import type { BoardContent } from '../src/featureRequests';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import en from '../src/i18n/en.json';
import { createMockBridge } from '../src/mockBridge';

const BOARD = 'b0a2d000-0000-4000-8000-000000000001';
const THREAD = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e01';
const words = (key: keyof typeof en, values: Record<string, string>) => en[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '');

function open(target?: BoardTarget, over: Partial<Record<BridgeChannel, unknown>> = {}) {
  const mock = createMockBridge({});
  const answers = { ...over };
  const invoke = (async (channel: BridgeChannel, payload: never) => (channel in answers ? answers[channel] : mock.invoke(channel, payload))) as MajarraBridge['invoke'];
  const bridge: MajarraBridge = { ...mock, invoke };
  const onClose = vi.fn();
  render(<BoardsScreen bridge={bridge} onClose={onClose} open={target} bots={[]} onOpenThread={vi.fn()} onNewRoutine={vi.fn()} onDraft={vi.fn()} />);
  return { bridge, mock, answers, onClose, user: userEvent.setup() };
}
const tiles = () => [...document.querySelectorAll<HTMLElement>('[data-tile]')].map((a) => within(a).getByRole('heading').textContent);
const undo = (name: string) => screen.getByRole('button', { name: words('boardUndoNamed', { step: name }) });

afterEach(() => vi.unstubAllGlobals());

describe('the list', () => {
  it('opens a board, and Escape or Back goes to the list and then to the chat', async () => {
    const { user, onClose } = open();
    expect(screen.getByRole('heading', { name: en.boardTitle })).toHaveFocus();
    await user.click(await screen.findByRole('button', { name: /^Shop at a glance/ }));
    expect(await screen.findByRole('heading', { name: 'Shop at a glance' })).toHaveFocus();
    expect(tiles()).toEqual(['This month', 'Sales by month', 'How an order moves', 'To do']);
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('heading', { name: en.boardTitle })).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('makes a new board, and says when its name is taken', async () => {
    const { user } = open('new');
    const name = await screen.findByRole('textbox', { name: en.boardName });
    expect(name).toHaveFocus();
    await user.type(name, 'shop at a glance{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(en.boardProblemNameTaken);
    await user.clear(name);
    await user.type(name, 'Winter{Enter}');
    expect(await screen.findByRole('heading', { name: 'Winter' })).toBeInTheDocument();
    expect(screen.getByText(en.boardEmpty)).toBeInTheDocument();
  });

  it('brings a removed board back', async () => {
    const { user } = open();
    await user.click(await screen.findByText(words('boardRemovedList', { n: '1' })));
    await user.click(screen.getByRole('button', { name: words('boardRestoreNamed', { name: 'Old numbers' }) }));
    expect(await screen.findByRole('button', { name: /^Old numbers/ })).toBeInTheDocument();
  });

  it('says how to begin when there is no board, and offers to read again when it could not', async () => {
    const { answers, user } = open(undefined, { 'board.list': { ok: false, error: { code: 'INTERNAL', message: '' } } });
    await screen.findByText(en.boardListFailed);
    answers['board.list'] = { ok: true, data: { boards: [], removed: [] } };
    await user.click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByText(en.boardNone)).toBeInTheDocument();
  });
});

describe('a board', () => {
  it('is renamed and undone by the keyboard, and removed at once with a way back', async () => {
    const { user } = open({ boardId: BOARD });
    await user.click(await screen.findByRole('button', { name: words('boardMoreFor', { name: 'Shop at a glance' }) }));
    await user.click(screen.getByRole('menuitem', { name: en.boardRename }));
    const name = screen.getByRole('textbox', { name: en.boardName });
    await user.clear(name);
    await user.type(name, 'The shop{Enter}');
    expect(await screen.findByRole('heading', { name: 'The shop' })).toBeInTheDocument();
    expect(undo('Rename the board')).toBeInTheDocument();
    await user.keyboard('{Control>}z{/Control}');
    expect(await screen.findByRole('heading', { name: 'Shop at a glance' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: words('boardMoreFor', { name: 'Shop at a glance' }) }));
    await user.click(screen.getByRole('menuitem', { name: en.boardRemove }));
    expect(await screen.findByText(words('boardWasRemoved', { name: 'Shop at a glance' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.boardRestore }));
    expect(await screen.findByRole('heading', { name: 'Shop at a glance' })).toBeInTheDocument();
    expect(tiles()).toHaveLength(4);
  });

  it('takes a note that is written in place', async () => {
    const { user } = open({ boardId: BOARD });
    await user.click(await screen.findByRole('button', { name: en.boardAdd }));
    await user.click(screen.getByRole('button', { name: en.boardAddNote }));
    const field = await screen.findByRole('textbox', { name: en.boardNoteText });
    expect(field).toHaveFocus();
    await user.type(field, 'Call the **printer**');
    await user.click(screen.getByRole('heading', { name: 'Shop at a glance' }));
    const note = await screen.findByText('printer');
    expect(note.tagName).toBe('STRONG');
    await waitFor(() => expect(undo(`Edit ${en.boardKindNote}`)).toBeInTheDocument());
  });

  it('keeps a note that could not be saved, until it is saved after all or copied', async () => {
    const { user, answers } = open({ boardId: BOARD });
    await user.click(await screen.findByRole('button', { name: en.boardAdd }));
    await user.click(screen.getByRole('button', { name: en.boardAddNote }));
    await user.type(await screen.findByRole('textbox', { name: en.boardNoteText }), 'Call the printer');
    answers['board.change'] = { ok: true, data: { ok: false, problem: 'failed' } };
    await user.click(screen.getByRole('heading', { name: 'Shop at a glance' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.boardProblemFailed);
    // What is done next does not take the words away.
    delete answers['board.change'];
    await user.click(screen.getByRole('button', { name: words('boardMoreFor', { name: 'To do' }) }));
    await user.click(screen.getByRole('menuitem', { name: en.boardRemove }));
    await screen.findByText(words('boardWasRemoved', { name: 'To do' }));
    await user.click(screen.getByRole('button', { name: en.memoryClose }));
    await user.click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByText('Call the printer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.retry })).toBeNull();
  });

  it('hands back a name that is taken, to copy', async () => {
    const { user, mock, answers } = open({ boardId: BOARD });
    const rename = async (name: string) => {
      await user.click(await screen.findByRole('button', { name: words('boardMoreFor', { name: 'Shop at a glance' }) }));
      await user.click(screen.getByRole('menuitem', { name: en.boardRename }));
      await user.clear(screen.getByRole('textbox', { name: en.boardName }));
      await user.type(screen.getByRole('textbox', { name: en.boardName }), `${name}{Enter}`);
    };
    answers['board.rename'] = { ok: true, data: { ok: false, problem: 'name_taken' } };
    await rename('The shop');
    expect(await screen.findByRole('alert')).toHaveTextContent(en.boardProblemNameTaken);
    expect(screen.queryByRole('button', { name: en.retry })).toBeNull();
    await user.click(screen.getByRole('button', { name: en.boardCopyMine }));
    expect(await screen.findByText(en.boardCopied)).toBeInTheDocument();
    expect(mock.copied).toEqual(['The shop']);
    answers['board.rename'] = { ok: true, data: { ok: false, problem: 'failed' } };
    await rename('Our shop');
    await screen.findByText(en.boardProblemFailed);
    delete answers['board.rename'];
    await user.click(screen.getByRole('button', { name: en.retry }));
    expect(await screen.findByRole('heading', { name: 'Our shop' })).toBeInTheDocument();
  });

  it('shows its name from the card, and says that it is being read, while main takes its time', async () => {
    let answer: (value: unknown) => void = () => undefined;
    const { user, mock, answers } = open();
    const card = await screen.findByRole('button', { name: /^Shop at a glance/ });
    answers['board.get'] = new Promise((done) => (answer = done));
    await user.click(card);
    expect(screen.getByRole('heading', { name: 'Shop at a glance' })).toHaveFocus();
    expect(screen.getByText(en.boardReading)).toHaveAttribute('role', 'status');
    const real = await mock.invoke('board.get', { boardId: BOARD });
    await act(async () => answer(real));
    expect(await screen.findByText('318')).toBeInTheDocument();
    expect(screen.queryByText(en.boardReading)).toBeNull();
  });

  it('an open board follows board.changed', async () => {
    const { mock } = open({ boardId: BOARD });
    await screen.findByText('318');
    const content: BoardContent = { kind: 'numbers', items: [{ label: 'Orders', value: '402' }] };
    await act(() => mock.invoke('board.keep', { board: { id: BOARD }, threadId: THREAD, tiles: [{ name: 'This month', content, view: {} }], over: 'b0a2d000-0000-4000-8000-000000000101' }));
    expect(await screen.findByText('402')).toBeInTheDocument();
    expect(screen.queryByText('318')).not.toBeInTheDocument();
  });

  it('that is gone says so and leads back to the list', async () => {
    const { user } = open({ boardId: 'b0a2d000-0000-4000-8000-0000000000ff' });
    await screen.findByText(en.boardProblemGone);
    await user.click(screen.getByRole('button', { name: en.boardAll }));
    expect(await screen.findByRole('button', { name: /^Shop at a glance/ })).toBeInTheDocument();
  });

  it('twelve tiles at 390px read in order, in one column that says why it is one', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(358);
    const { mock, bridge } = open('new');
    const made = (await mock.invoke('board.create', { name: 'Twelve' })) as { data: { board: { id: string } } };
    // Added from the last place to the first: what is higher, then what is nearer the start, comes first.
    for (let n = 11; n >= 0; n--)
      await mock.invoke('board.change', { boardId: made.data.board.id, changes: [{ op: 'add', name: `Tile ${String(n)}`, content: { kind: 'note', text: '' }, place: { x: (n % 3) * 4, y: Math.floor(n / 3) * 4, w: 4, h: 4 } }] });
    const { unmount } = render(<BoardsScreen bridge={bridge} onClose={vi.fn()} open={{ boardId: made.data.board.id }} bots={[]} onOpenThread={vi.fn()} onNewRoutine={vi.fn()} onDraft={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Twelve' });
    expect(tiles()).toEqual(Array.from({ length: 12 }, (_, n) => `Tile ${String(n)}`));
    expect(screen.getByText(en.boardOneColumn)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: words('boardMove', { name: 'Tile 0' }) })).not.toBeInTheDocument();
    unmount();
    vi.restoreAllMocks();
  });
});

describe('the Board tab of a chat', () => {
  it('shows the board the chat last kept to, and gives it the main surface', async () => {
    const onOpenBoard = vi.fn();
    render(<BoardTab bridge={createMockBridge({})} threadId={THREAD} onOpenBoard={onOpenBoard} />);
    expect(await screen.findByRole('heading', { name: 'Shop at a glance' })).toBeInTheDocument();
    expect(tiles()).toHaveLength(4);
    expect(screen.queryByRole('button', { name: words('boardMove', { name: 'To do' }) })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: en.boardOpenFull }));
    expect(onOpenBoard).toHaveBeenCalledWith({ boardId: BOARD });
  });

  it('is not there for a chat that filled no board, until it keeps something', async () => {
    const mock = createMockBridge({});
    const other = '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e02';
    const { container } = render(<BoardTab bridge={mock} threadId={other} />);
    await act(async () => {
      await mock.invoke('board.list', {});
    });
    expect(container).toBeEmptyDOMElement();
    await act(() => mock.invoke('board.keep', { board: { name: 'New one' }, threadId: other, tiles: [{ name: 'A', content: { kind: 'note', text: 'x' }, view: {} }] }));
    expect(await screen.findByRole('heading', { name: 'New one' })).toBeInTheDocument();
  });
});
