import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { fillTemplate } from '../src/galaxy/model';
import en from '../src/i18n/en.json';
import { LibraryScreen } from '../src/library/LibraryScreen';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import { SAMPLE_BOOK, SAMPLE_LIBRARY } from '../src/mock/sheets';
import { sheetPlus } from '../src/sheets/plus';
import type { PlusContext } from '../src/chat/PlusMenu';

// The library: what the bots made, by day, and what can be done with it.

const [SHEET, DOC, , PICTURE] = SAMPLE_LIBRARY;
const more = (name: string) => fillTemplate(en.libraryMore, { name });
const row = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`) });

function setup({ fail = () => false, bots = SAMPLE_BOTS }: { fail?: (channel: string) => boolean; bots?: typeof SAMPLE_BOTS } = {}) {
  const mock = createMockBridge();
  const calls: { channel: string; payload: Record<string, unknown> }[] = [];
  const bridge = {
    ...mock,
    invoke: ((channel: BridgeChannel, payload: never) => {
      calls.push({ channel, payload });
      return fail(channel) ? Promise.reject(new Error('no')) : mock.invoke(channel, payload);
    }) as MajarraBridge['invoke'],
  } as MajarraBridge;
  const props = { onClose: vi.fn(), onOpenThread: vi.fn(), onOpenBoard: vi.fn() };
  const view = render(<LibraryScreen bridge={bridge} bots={bots} {...props} />);
  return { ...props, ...view, bridge, mock, user: userEvent.setup(), sent: (channel: string) => calls.filter((c) => c.channel === channel).map((c) => c.payload) };
}

beforeEach(() => vi.useRealTimers());

describe('the library', () => {
  it('lists what was made by day, each with its kind, its bot and its chat', async () => {
    setup();
    const sheet = await row('Budget.xlsx');
    expect(sheet).toHaveTextContent(en.librarySheet);
    expect(sheet).toHaveTextContent(SAMPLE_BOTS.find((b) => b.id === SHEET?.botId)?.name ?? en.libraryBotGone);
    expect(screen.getAllByRole('heading', { level: 3 }).length).toBeGreaterThan(1);
    expect(await row('Shop at a glance')).toHaveTextContent(en.libraryBoard);
    expect(screen.getByRole('heading', { name: en.libraryTitle })).toHaveFocus();
  });

  it('says You for a board the person made, in a tab that is named after both', async () => {
    const mock = createMockBridge();
    const own = { ...SAMPLE_LIBRARY.find((i) => i.source === 'board'), title: 'My own board', botId: null, threadId: null };
    const invoke = ((channel: BridgeChannel, payload: never) =>
      channel === 'library.list' ? Promise.resolve({ ok: true, data: { items: [own], more: false } }) : mock.invoke(channel, payload)) as MajarraBridge['invoke'];
    render(<LibraryScreen bridge={{ ...mock, invoke }} bots={SAMPLE_BOTS} onClose={vi.fn()} onOpenThread={vi.fn()} onOpenBoard={vi.fn()} />);
    expect(await row('My own board')).toHaveTextContent(`${en.libraryBoard} ${en.boardYou}`);
    expect(screen.getByRole('tab', { name: 'Made in Majarra' })).toBeInTheDocument();
  });

  it('shows a new sheet from a bot without a reload', async () => {
    const { mock } = setup();
    await row('Budget.xlsx');
    await act(async () => void (await mock.invoke('sheets.create', { threadId: SHEET?.threadId ?? null, name: 'Prices' })));
    expect(await row('Prices.xlsx')).toBeInTheDocument();
  });

  it('opens a sheet over the whole surface and comes back to its row', async () => {
    const { user } = setup();
    await user.click(await row('Budget.xlsx'));
    expect(await screen.findByRole('grid')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.memoryClose }));
    expect(await row('Budget.xlsx')).toHaveFocus();
  });

  it('says that changes that were not saved are kept, and opens them again', async () => {
    const { user } = setup();
    await user.click(await row('Budget.xlsx'));
    await screen.findByRole('grid');
    await waitFor(() => expect(document.querySelector('[data-wait]')).toBeNull());
    await user.keyboard('x{Enter}');
    await screen.findByText(`${en.sheetKindXlsx}, ${en.sheetUnsaved}`);
    await user.click(screen.getByRole('button', { name: en.memoryClose }));
    expect(await screen.findByText(fillTemplate(en.sheetLeft, { name: 'Budget.xlsx' }))).toHaveAttribute('role', 'status');
    await user.click(screen.getByRole('button', { name: en.sheetLeftOpen }));
    expect(await screen.findByRole('grid')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.memoryClose }));
  });

  it('says the same when the person leaves by another way than Close', async () => {
    const leave = async () => {
      const { user, unmount } = setup();
      await user.click(await row('Budget.xlsx'));
      await screen.findByRole('grid');
      await waitFor(() => expect(document.querySelector('[data-wait]')).toBeNull());
      await user.keyboard('x{Enter}');
      await screen.findByText(`${en.sheetKindXlsx}, ${en.sheetUnsaved}`);
      unmount();
    };
    await leave();
    const back = setup();
    expect(await screen.findByText(fillTemplate(en.sheetLeft, { name: 'Budget.xlsx' }))).toHaveAttribute('role', 'status');
    expect(await row('Budget.xlsx')).toBeInTheDocument();
    await back.user.click(screen.getByRole('button', { name: en.sheetDismiss }));
    back.unmount();
    // Seen to, it is not said again.
    const again = setup();
    await row('Budget.xlsx');
    expect(screen.queryByRole('button', { name: en.sheetLeftOpen })).toBeNull();
    again.unmount();
    await leave();
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: en.sheetLeftOpen }));
    expect(await screen.findByRole('grid')).toBeInTheDocument();
  });

  it('opens a board where boards are', async () => {
    const { user, onOpenBoard } = setup();
    await user.click(await row('Shop at a glance'));
    expect(onOpenBoard).toHaveBeenCalledWith({ boardId: expect.any(String) as unknown });
  });

  it('finds by name and words, kind and bot, and says so when nothing fits', async () => {
    const { user, sent } = setup();
    await row('Budget.xlsx');
    await user.type(screen.getByRole('searchbox', { name: en.libraryFind }), 'zebra');
    expect(await screen.findByText(fillTemplate(en.libraryNoMatch, { text: 'zebra' }))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.libraryClear }));
    expect(await row('Budget.xlsx')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: en.libraryKind }), 'sheet');
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Shop at a glance/ })).toBeNull());
    await user.selectOptions(screen.getByRole('combobox', { name: en.libraryBot }), SAMPLE_BOTS[1]?.id ?? '');
    expect(await screen.findByText(en.libraryNoneSuch)).toBeInTheDocument();
    expect(sent('library.list').at(-1)).toEqual({ kind: 'sheet', botId: SAMPLE_BOTS[1]?.id });
  });

  it('says where a missing file was made and offers to forget it', async () => {
    const { user, sent } = setup();
    const missing = await row('shop-front.png');
    expect(missing).toHaveTextContent(en.libraryMissing);
    await user.click(missing);
    const about = screen.getByRole('group', { name: en.libraryMissing });
    expect(about).toHaveTextContent(/shop-front\.png was made by .* on 20 Dec 2026\./);
    await user.click(within(about).getByRole('button', { name: en.libraryForget }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^shop-front\.png/ })).toBeNull());
    expect(sent('library.act')).toEqual([{ id: PICTURE?.id, action: 'forget' }]);
  });

  it('asks before a file goes to the Recycle Bin, and keeps the rest of the actions in the menu', async () => {
    const { user, sent } = setup();
    await row('Budget.xlsx');
    const menu = async (name: string, item: string) => {
      await user.click(screen.getByRole('button', { name: more(name) }));
      await user.click(screen.getByRole('menuitem', { name: item }));
    };
    await menu('Budget.xlsx', en.libraryReveal);
    expect(await screen.findByText(fillTemplate(en.libraryRevealed, { name: 'Budget.xlsx' }))).toBeInTheDocument();
    await menu('Budget.xlsx', en.libraryTrash);
    const ask = screen.getByRole('alertdialog');
    expect(sent('library.act')).toHaveLength(1);
    await user.click(within(ask).getByRole('button', { name: en.libraryTrash }));
    expect(await screen.findByText(fillTemplate(en.libraryTrashed, { name: 'Budget.xlsx' }))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Budget\.xlsx/ })).toBeNull();
    expect(DOC?.kept).toBe(true);
    await user.click(screen.getByRole('button', { name: more('Launch plan.docx') }));
    expect(screen.queryByRole('menuitem', { name: en.libraryKeep })).toBeNull();
  });

  it('a list that failed can be read again, and never reads as empty', async () => {
    let down = true;
    const { user } = setup({ fail: (channel) => down && channel === 'library.list' });
    expect(await screen.findByText(en.libraryLoadFailed)).toBeInTheDocument();
    expect(screen.queryByText(en.libraryEmpty)).toBeNull();
    down = false;
    await user.click(screen.getByRole('button', { name: en.retry }));
    expect(await row('Budget.xlsx')).toBeInTheDocument();
  });

  it('starts a new spreadsheet that is in no file yet', async () => {
    const { user, sent } = setup();
    await user.click(await screen.findByRole('button', { name: en.sheetNewFile }));
    expect(await screen.findByRole('grid')).toBeInTheDocument();
    expect(sent('sheets.create')).toEqual([{ threadId: null, name: en.sheetNewFile }]);
    expect(screen.getByText(`${en.sheetKindXlsx}, ${en.sheetNoFile}`)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.sheetSaveTo })).toBeEnabled();
  });

  it('shows the file a chat gave the whole surface to, and closes back to that chat', async () => {
    const { bridge, rerender, onClose, user, onOpenBoard, onOpenThread } = setup();
    await row('Budget.xlsx');
    rerender(<LibraryScreen bridge={bridge} bots={SAMPLE_BOTS} onClose={onClose} onOpenBoard={onOpenBoard} onOpenThread={onOpenThread} file={{ libraryId: SHEET?.id ?? '' }} />);
    expect(await screen.findByRole('grid')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.memoryClose }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('New spreadsheet in the plus menu', () => {
  const plus = (threadId: string | null) => {
    const mock = createMockBridge();
    const openFile = vi.fn();
    const [entry] = sheetPlus({ bridge: mock, threadId, openFile } as unknown as PlusContext);
    expect(entry?.label).toBe(en.sheetNewFile);
    entry?.run();
    return openFile;
  };
  it("makes a file in the chat's folder, or one that is saved later in a new chat", async () => {
    const inChat = plus(SHEET?.threadId ?? '');
    await waitFor(() => expect(inChat).toHaveBeenCalledWith({ threadId: SHEET?.threadId, path: `${en.sheetNewFile}.xlsx` }));
    const loose = plus(null);
    await waitFor(() => expect(loose).toHaveBeenCalledWith({ book: expect.objectContaining({ savesAs: true, kind: SAMPLE_BOOK.kind }) as unknown }));
  });
});
