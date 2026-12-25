import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { fillTemplate } from '../src/galaxy/model';
import { FileViewer, keptFile } from '../src/fileview/FileViewer';
import type { FileViewRequest } from '../src/fileview/api';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import { SAMPLE_BOOK, SAMPLE_LIBRARY } from '../src/mock/sheets';

// A spreadsheet in the file viewer: the file around the grid, a bot at work in it, and what can go wrong.

const LIBRARY_ID = SAMPLE_LIBRARY[0]?.id ?? '';
const BOT = SAMPLE_BOTS[0];
const BATCH = '9c1d2e3f-4051-4262-8374-95a6b7c8d9e0';
type Fake = (channel: string, payload: Record<string, unknown>) => unknown;
const more = fillTemplate(en.sheetMore, { name: SAMPLE_BOOK.name });

async function open({ request = { libraryId: LIBRARY_ID }, fake, chat = null }: { request?: FileViewRequest; fake?: Fake; chat?: string | null } = {}) {
  const mock = createMockBridge();
  const calls: { channel: string; payload: Record<string, unknown> }[] = [];
  const bridge = {
    ...mock,
    invoke: (async (channel: string, payload: Record<string, unknown>) => {
      calls.push({ channel, payload });
      const made = fake?.(channel, payload);
      return made === undefined ? mock.invoke(channel as never, payload as never) : { ok: true, data: made };
    }) as MajarraBridge['invoke'],
  } as MajarraBridge;
  const onClose = vi.fn();
  const onFullView = vi.fn();
  const view = render(<FileViewer bridge={bridge} request={request} onClose={onClose} onFullView={onFullView} chat={chat} />);
  const grid = await screen.findByRole('grid');
  await waitFor(() => expect(grid.querySelector('[data-wait]')).toBeNull());
  const sent = (channel: string) => calls.filter((c) => c.channel === channel).map((c) => c.payload);
  return { ...view, mock, sent, grid, onClose, onFullView, user: userEvent.setup() };
}
const words = (row: number, col: number) => document.querySelector(`[role="row"][aria-rowindex="${String(row + 1)}"] [aria-colindex="${String(col + 1)}"] .sg-text`)?.textContent ?? '';
const button = (name: string) => screen.getByRole('button', { name });
const book = (over: object) => ({ ...SAMPLE_BOOK, ...over });

describe('a spreadsheet and its file', () => {
  it('opens on its first sheet with the focus in it, and says whether it is saved', async () => {
    const { grid, user, sent } = await open();
    expect(grid).toHaveFocus();
    expect(screen.getByRole('heading', { name: SAMPLE_BOOK.name })).toBeInTheDocument();
    expect(screen.getByText(`${en.sheetKindXlsx}, ${en.sheetSaved}`)).toHaveAttribute('role', 'status');
    expect(button(en.fileViewSave)).toBeDisabled();
    await user.keyboard('{ArrowDown}{ArrowRight}4200{Enter}');
    expect(await screen.findByText(`${en.sheetKindXlsx}, ${en.sheetUnsaved}`)).toBeInTheDocument();
    await waitFor(() => expect(words(5, 2)).toBe('6,300'));
    // Save writes at once, with no question before it.
    await user.keyboard('{Control>}s{/Control}');
    expect(sent('sheets.save')).toEqual([{ token: SAMPLE_BOOK.token }]);
    expect(await screen.findByText(`${en.sheetKindXlsx}, ${en.sheetSaved}`)).toBeInTheDocument();
  });

  it('shows what is really in a cell, takes a formula there, and goes to a cell by its name', async () => {
    const { user, sent, grid } = await open();
    const at = screen.getByRole('textbox', { name: en.sheetAddress });
    await user.click(at);
    await user.clear(at);
    await user.type(at, 'c5{Enter}');
    expect(grid).toHaveFocus();
    const formula = screen.getByRole('textbox', { name: en.sheetFormula });
    expect(formula).toHaveValue('=SUM(C2:C4)');
    await user.click(formula);
    await user.clear(formula);
    await user.type(formula, '=SUM(C2:C3){Enter}');
    await waitFor(() => expect(sent('sheets.edit').at(-1)?.ops).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'C5', v: { f: 'SUM(C2:C3)' } }] }]));
    await waitFor(() => expect(words(5, 3)).toBe('4,745'));
    expect(grid).toHaveFocus();
  });

  it('lets Tab go through the formula line, and starts typing in it only with the first letter', async () => {
    const { user, sent, grid } = await open();
    const address = screen.getByRole('textbox', { name: en.sheetAddress });
    const formula = screen.getByRole('textbox', { name: en.sheetFormula });
    await user.tab({ shift: true });
    expect(formula).toHaveFocus();
    await user.tab({ shift: true });
    expect(address).toHaveFocus();
    await user.tab();
    await user.tab();
    expect(grid).toHaveFocus();
    expect(address).toHaveValue('A1');
    expect(sent('sheets.edit')).toEqual([]);
    await user.click(formula);
    await user.keyboard('s{Tab}');
    await waitFor(() => expect(sent('sheets.edit').at(-1)?.ops).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'A1', v: 'Items' }] }]));
    expect(address).toHaveValue('B1');
    expect(grid).toHaveFocus();
  });

  it('dims Undo and Redo while there is no step to take', async () => {
    const { user, sent } = await open();
    const off = () => [en.sheetUndo, en.sheetRedo].map((name) => button(name).getAttribute('aria-disabled'));
    expect(off()).toEqual(['true', 'true']);
    await user.click(button(en.sheetUndo));
    expect(sent('sheets.undo')).toEqual([]);
    await user.click(screen.getByRole('grid'));
    await user.keyboard('x{Enter}');
    await waitFor(() => expect(off()).toEqual(['false', 'true']));
    await user.click(button(en.sheetUndo));
    await waitFor(() => expect(off()).toEqual(['true', 'false']));
    expect(button(en.sheetUndo)).toHaveFocus();
  });

  it('reads the rows again when they could not be read', async () => {
    let broken = true;
    const mock = createMockBridge();
    const asked = vi.fn();
    const bridge = {
      ...mock,
      invoke: (async (channel: string, payload: Record<string, unknown>) => {
        if (channel !== 'sheets.rows') return mock.invoke(channel as never, payload as never);
        asked();
        return broken ? { ok: false, error: { code: 'INTERNAL' } } : mock.invoke(channel as never, payload as never);
      }) as MajarraBridge['invoke'],
    } as MajarraBridge;
    const user = userEvent.setup();
    render(<FileViewer bridge={bridge} request={{ libraryId: LIBRARY_ID }} onClose={vi.fn()} chat={null} />);
    const again = await screen.findByRole('button', { name: en.retry });
    const before = asked.mock.calls.length;
    broken = false;
    await user.click(again);
    await waitFor(() => expect(words(2, 1)).toBe('Rent'));
    expect(asked.mock.calls.length).toBeGreaterThan(before);
    expect(screen.queryByRole('button', { name: en.retry })).toBeNull();
  });

  it('keeps the words of a refused change until they are copied', async () => {
    const { user, mock } = await open({ fake: (channel) => (channel === 'sheets.edit' ? { ok: false, problem: 'changed' } : undefined) });
    await user.keyboard('A long name{Enter}{ArrowDown}{ArrowDown}');
    const said = await screen.findByRole('alert');
    expect(said).toHaveTextContent(en.sheetMoved);
    expect(said).toHaveTextContent('A long name');
    await user.click(button(en.sheetCopyMine));
    await waitFor(() => expect(mock.copied).toEqual(['A long name']));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    ['gone', 'The file is not there any more. Save a copy to keep your changes.', [en.fileViewSaveAs]],
    ['changed', 'The file changed on the disk. Save a copy, or use the new file.', [en.sheetSaveAgain, en.fileViewSaveAs, en.sheetDiscard]],
    ['open_elsewhere', undefined, [en.sheetSaveAgain, en.fileViewSaveAs]],
    ['unwritable', undefined, [en.fileViewSaveAs]],
  ] as const)('says why it was not saved (%s) and what to do next', async (problem, detail, steps) => {
    const { user } = await open({ fake: (channel) => (channel === 'sheets.save' ? { ok: false, problem, ...(detail && { detail }) } : undefined) });
    await user.keyboard('x{Enter}{Control>}s{/Control}');
    const said = await screen.findByRole('alert');
    expect(said).toHaveTextContent(detail ?? (problem === 'unwritable' ? en.sheetUnwritable : en.sheetOpenElsewhere));
    const bar = said.parentElement as HTMLElement;
    expect(within(bar).getAllByRole('button').map((b) => b.textContent).filter(Boolean)).toEqual(steps);
  });

  it('asks before the file on the PC goes back to how it was, or takes the place of the changes', async () => {
    const { user, sent } = await open({ fake: (channel) => (channel === 'sheets.save' ? { ok: false, problem: 'changed' } : undefined) });
    await user.click(button(more));
    await user.click(screen.getByRole('menuitem', { name: en.sheetOriginal }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(en.sheetOriginalAsk);
    expect(button(en.fileViewKeepEditing)).toHaveFocus();
    await user.click(button(en.fileViewKeepEditing));
    expect(sent('sheets.resolve')).toEqual([]);
    await user.click(screen.getByRole('grid'));
    await user.keyboard('x{Enter}{Control>}s{/Control}');
    await user.click(await screen.findByRole('button', { name: en.sheetDiscard }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: en.sheetDiscard }));
    await waitFor(() => expect(sent('sheets.resolve')).toEqual([{ token: SAMPLE_BOOK.token, action: 'discard' }]));
    expect(await screen.findByText(en.sheetDiscardDone)).toBeInTheDocument();
  });

  it('offers what was not saved last time before anything is changed', async () => {
    const { user, sent } = await open({ fake: (channel) => (channel === 'fileView.open' ? { ok: true, file: { token: SAMPLE_BOOK.token, name: SAMPLE_BOOK.name, format: 'sheet', bytes: 9, text: '', canSave: true, savesAs: false, book: book({ draftKept: true }) } } : undefined) });
    expect(screen.getByText(en.sheetDraft)).toBeInTheDocument();
    expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
    await user.click(button(en.sheetDraftUse));
    await waitFor(() => expect(sent('sheets.resolve')).toEqual([{ token: SAMPLE_BOOK.token, action: 'mine' }]));
  });

  it('settles cells that were changed on both sides, one by one or all at once', async () => {
    const clashes = [
      { sheet: 'December', at: 'B2', mine: '4,000', theirs: '4,200' },
      { sheet: 'December', at: 'C3', mine: '745', theirs: '' },
    ];
    let left = clashes;
    const { user, sent } = await open({
      fake: (channel, p) => {
        if (channel === 'fileView.open') return { ok: true, file: { token: SAMPLE_BOOK.token, name: SAMPLE_BOOK.name, format: 'sheet', bytes: 9, text: '', canSave: true, savesAs: false, book: book({ dirty: true, clashes }) } };
        if (channel !== 'sheets.resolve') return undefined;
        left = p.cells ? left.slice(1) : [];
        return { ok: true, touched: 1, book: book({ rev: 9 - left.length, dirty: true, clashes: left }) };
      },
    });
    const bar = screen.getByRole('region', { name: en.sheetClashTitle });
    expect(bar).toHaveTextContent('B2 in December: you have 4,000, the file has 4,200.');
    await user.click(within(bar).getByRole('button', { name: en.sheetShow }));
    expect(screen.getByRole('textbox', { name: en.sheetAddress })).toHaveValue('B2');
    await user.click(within(bar).getByRole('button', { name: en.sheetClashTheirs }));
    await waitFor(() => expect(screen.getByRole('region', { name: en.sheetClashTitle })).toHaveTextContent('C3 in December: you have 745, the file has nothing.'));
    expect(sent('sheets.resolve')).toEqual([{ token: SAMPLE_BOOK.token, action: 'theirs', cells: [{ sheet: 'December', at: 'B2' }] }]);
    await user.click(button(en.sheetClashMine));
    await waitFor(() => expect(screen.queryByRole('region', { name: en.sheetClashTitle })).toBeNull());
  });

  it('settles all of them at once', async () => {
    const clashes = ['B2', 'B3', 'B4'].map((at) => ({ sheet: 'December', at, mine: '1', theirs: '2' }));
    const { user, sent } = await open({ fake: (channel) => (channel === 'fileView.open' ? { ok: true, file: { token: SAMPLE_BOOK.token, name: SAMPLE_BOOK.name, format: 'sheet', bytes: 9, text: '', canSave: true, savesAs: false, book: book({ dirty: true, clashes }) } } : undefined) });
    await user.click(button(en.sheetClashAllMine));
    await waitFor(() => expect(sent('sheets.resolve')).toEqual([{ token: SAMPLE_BOOK.token, action: 'mine' }]));
  });
});

describe('a bot at work in the open sheet', () => {
  it('shows its change as it lands, names the bot, and takes it back on request', async () => {
    const { mock, user, sent, grid } = await open();
    const over = { rev: 8, dirty: true };
    act(() => mock.emitPush('files.changed', { kind: 'book', token: SAMPLE_BOOK.token, book: book(over), by: BOT?.id, batch: BATCH, touched: 20 }));
    act(() => mock.emitPush('files.changed', { kind: 'book', token: SAMPLE_BOOK.token, book: book({ ...over, rev: 9 }), by: BOT?.id, batch: BATCH, touched: 4 }));
    expect(await screen.findByText(fillTemplate(en.sheetBotCells, { bot: BOT?.name ?? '', n: '24' }))).toHaveAttribute('role', 'status');
    // The rows are read again, and the person stays where they were.
    expect(grid).toHaveFocus();
    expect(sent('sheets.rows').length).toBeGreaterThan(1);
    await user.click(button(en.sheetShow));
    await waitFor(() => expect(screen.getByRole('textbox', { name: en.sheetAddress })).toHaveValue('C4'));
    await user.click(button(en.sheetUndoOne));
    await waitFor(() => expect(sent('sheets.undo')).toEqual([{ token: SAMPLE_BOOK.token, botBatch: BATCH }, { token: SAMPLE_BOOK.token, botBatch: BATCH }]));
    await waitFor(() => expect(screen.queryByRole('button', { name: en.sheetUndoOne })).toBeNull());
  });
});

describe('a filter, the sheets and the sum', () => {
  it('shows only the rows that fit, edits them by their own number, and shows every row again', async () => {
    const { user, sent } = await open();
    await user.click(button(fillTemplate(en.sheetColumnMore, { name: 'A' })));
    await user.click(screen.getByRole('menuitem', { name: fillTemplate(en.sheetFilterBy, { name: 'A' }) }));
    const dialog = screen.getByRole('dialog', { name: fillTemplate(en.sheetFilterBy, { name: 'A' }) });
    expect(dialog).toHaveTextContent('Item');
    await user.click(await within(dialog).findByRole('button', { name: en.sheetFilterNobody }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Ads/ }));
    await user.click(within(dialog).getByRole('button', { name: en.sheetFilterApply }));
    expect(await screen.findByText(fillTemplate(en.sheetShowing, { n: '1', count: '4' }))).toBeInTheDocument();
    await waitFor(() => expect(words(2, 1)).toBe('Ads'));
    expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['1', '4']);
    await user.keyboard('{ArrowDown}Adverts{Enter}');
    await waitFor(() => expect(sent('sheets.edit').at(-1)?.ops).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'A4', v: 'Adverts' }] }]));
    await user.click(button(en.sheetShowAll));
    await waitFor(() => expect(words(2, 1)).toBe('Rent'));
    expect(words(4, 1)).toBe('Adverts');
  });

  it('keeps the rows of a filtered list, and every word typed in it, until it is filtered again', async () => {
    const { user, sent } = await open();
    await user.click(button(fillTemplate(en.sheetColumnMore, { name: 'A' })));
    await user.click(screen.getByRole('menuitem', { name: fillTemplate(en.sheetFilterBy, { name: 'A' }) }));
    const dialog = screen.getByRole('dialog');
    await user.click(await within(dialog).findByRole('button', { name: en.sheetFilterNobody }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Ads/ }));
    await user.click(within(dialog).getByRole('checkbox', { name: /Boxes/ }));
    await user.click(within(dialog).getByRole('button', { name: en.sheetFilterApply }));
    await waitFor(() => expect(words(2, 1)).toBe('Boxes'));
    await user.keyboard('{ArrowDown}Bags{Enter}');
    await waitFor(() => expect(sent('sheets.edit')).toHaveLength(1));
    await user.keyboard('Adverts{Enter}');
    await waitFor(() => expect(sent('sheets.edit').map((p) => p.ops)).toEqual([[{ op: 'set', sheet: 'December', cells: [{ at: 'A3', v: 'Bags' }] }], [{ op: 'set', sheet: 'December', cells: [{ at: 'A4', v: 'Adverts' }] }]]));
    await waitFor(() => expect([words(2, 1), words(3, 1)]).toEqual(['Bags', 'Adverts']));
  });

  it('stays on its row in a filtered list when a bot adds one that fits above it', async () => {
    const { user, sent, mock } = await open();
    await user.click(button(fillTemplate(en.sheetColumnMore, { name: 'B' })));
    await user.click(screen.getByRole('menuitem', { name: fillTemplate(en.sheetFilterBy, { name: 'B' }) }));
    await user.type(screen.getByRole('textbox', { name: en.sheetFilterMin }), '1000');
    await user.click(screen.getByRole('button', { name: en.sheetFilterApply }));
    await waitFor(() => expect(words(3, 1)).toBe('Ads'));
    await user.keyboard('{ArrowDown}{ArrowDown}1999');
    await act(async () => void (await mock.invoke('sheets.edit', { token: SAMPLE_BOOK.token, base: 9, by: BOT?.id, ops: [{ op: 'insert', sheet: 'December', axis: 'row', at: 2, count: 1 }, { op: 'set', sheet: 'December', cells: [{ at: 'B2', v: 2000 }] }] } as never)));
    await waitFor(() => expect(words(2, 2)).toBe('2,000'));
    expect(await screen.findByRole('textbox', { name: 'B5' })).toHaveValue('1999');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(sent('sheets.edit').at(-1)?.ops).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'B5', v: 1999 }] }]));
    await waitFor(() => expect(words(4, 2)).toBe('1,999'));
  });

  it('says at once that what is typed has lost its row, and hands the words back after Enter', async () => {
    const { user, mock } = await open();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}1999');
    await act(async () => void (await mock.invoke('sheets.edit', { token: SAMPLE_BOOK.token, base: 1000, ops: [{ op: 'delete', sheet: 'December', axis: 'row', at: 4, count: 1 }] })));
    expect(await screen.findByText(en.sheetEditMoved)).toHaveAttribute('role', 'alert');
    await user.keyboard('{Enter}');
    expect(screen.queryByText(en.sheetEditMoved)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(`${en.sheetMoved}1999`);
  });

  it('finds words in the sheet with Ctrl and F, goes from one to the next and round again', async () => {
    const { user, grid, sent } = await open();
    await user.keyboard('{Control>}f{/Control}');
    const field = screen.getByRole('searchbox', { name: en.sheetFind });
    const place = () => screen.getByRole('textbox', { name: en.sheetAddress });
    expect(field).toHaveFocus();
    await user.keyboard('00');
    expect(await screen.findByText(fillTemplate(en.sheetFindCount, { n: '1', count: '5' }))).toHaveAttribute('role', 'status');
    expect(place()).toHaveValue('B2');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(place()).toHaveValue('C2'));
    await user.click(button(en.sheetFindBack));
    await user.click(button(en.sheetFindBack));
    await waitFor(() => expect(place()).toHaveValue('B5'));
    expect(screen.getByText(fillTemplate(en.sheetFindCount, { n: '5', count: '5' }))).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, 'nobody');
    expect(await screen.findByText(en.sheetFindNone)).toBeInTheDocument();
    expect(button(en.sheetFindNext)).toHaveAttribute('aria-disabled', 'true');
    expect(sent('sheets.find').at(-1)).toMatchObject({ sheet: 'December', view: null, find: 'nobody', way: 'here' });
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(grid).toHaveFocus();
  });

  it('adds, renames and deletes a sheet, and gives a deleted one back', async () => {
    const { user, sent } = await open();
    await user.click(button(en.sheetAddSheet));
    const added = await screen.findByRole('tab', { name: 'Sheet3', selected: true });
    await user.dblClick(added);
    await user.keyboard('January{Enter}');
    expect(await screen.findByRole('tab', { name: 'January', selected: true })).toBeInTheDocument();
    await user.click(button(fillTemplate(en.sheetSheetMore, { name: 'January' })));
    await user.click(screen.getByRole('menuitem', { name: en.sheetDeleteSheet }));
    expect(await screen.findByText(fillTemplate(en.sheetDeleted, { name: 'January' }))).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'January' })).toBeNull();
    await user.click(button(en.sheetUndoOne));
    expect(await screen.findByRole('tab', { name: 'January' })).toBeInTheDocument();
    expect(sent('sheets.edit').flatMap((p) => p.ops as { op: string }[]).map((o) => o.op)).toEqual(['addSheet', 'renameSheet', 'deleteSheet']);
  });

  it('adds up what is chosen', async () => {
    const { user } = await open();
    await user.keyboard('{ArrowDown}{ArrowRight}{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    expect(screen.getByText(fillTemplate(en.sheetSum, { n: '6,100' }))).toBeInTheDocument();
    expect(screen.getByText(fillTemplate(en.sheetAverage, { n: '2,033.3333' }))).toBeInTheDocument();
    expect(screen.getByText(fillTemplate(en.sheetCount, { n: '3' }))).toBeInTheDocument();
  });
});

describe('a formula without a result', () => {
  const cells = [
    { t: '#NAME?', k: 'e', f: 'SUMM(A1:A2)', x: { word: 'SUMM', kind: 'function', like: 'SUM' } },
    { t: '#DIV/0!', k: 'e', f: 'A1/0' },
    { t: '', k: 's', f: 'AGGREGATE(9,6,A1:A2)', m: 'stale', x: { word: 'AGGREGATE', kind: 'excel' } },
    { t: '7', k: 'n', f: '3+4' },
  ];

  it('says why in words, under the sheet and with the formula line', async () => {
    const { user, grid } = await open({ fake: (channel) => (channel === 'sheets.rows' ? { rev: 3, total: 1, rows: [{ n: 1, cells }] } : undefined) });
    const formula = screen.getByRole('textbox', { name: en.sheetFormula });
    const why = 'Majarra does not know the function SUMM. Did you mean SUM?';
    await waitFor(() => expect(formula).toHaveAccessibleDescription(why));
    expect(grid.querySelector('[data-active]')).toHaveAttribute('title', why);
    await user.keyboard('{ArrowRight}');
    expect(formula).toHaveAccessibleDescription(en.sheetWhyDivide);
    await user.keyboard('{ArrowRight}');
    expect(formula).toHaveAccessibleDescription(fillTemplate(en.sheetWhyExcel, { word: 'AGGREGATE' }));
    await user.keyboard('{ArrowRight}');
    expect(formula).toHaveAccessibleDescription('');
    // While it is typed again, the old reason says nothing.
    await user.keyboard('{Home}{F2}');
    expect(screen.queryByText(why)).toBeNull();
  });
});

describe('closing', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('keeps unsaved edits, says so, and lets go of the book', async () => {
    const { user, onClose } = await open();
    await user.keyboard('x{Enter}');
    await screen.findByText(`${en.sheetKindXlsx}, ${en.sheetUnsaved}`);
    await user.click(button(en.memoryClose));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onClose).toHaveBeenCalledWith({ name: SAMPLE_BOOK.name, request: { libraryId: LIBRARY_ID } });
  });

  it('closes the book once when it goes, and leaves one that is shared alone', async () => {
    const first = await open();
    first.unmount();
    await waitFor(() => expect(first.sent('sheets.close')).toEqual([{ token: SAMPLE_BOOK.token }]));
    const shared = await open({ request: { book: { ...SAMPLE_BOOK, kind: 'xlsx', clashes: [], notes: [], tabs: SAMPLE_BOOK.tabs.map((x) => ({ ...x, merges: [], lock: null })) }, shared: true } });
    shared.unmount();
    expect(shared.sent('sheets.close')).toEqual([]);
  });

  it('asks first when the sheet is in no file yet, and keeps it open while its chat is away', async () => {
    const mock = createMockBridge();
    const made = (await mock.invoke('sheets.create', { threadId: null, name: 'Notes' })) as { data: { book: { token: string } } };
    const request = { book: { ...made.data.book } } as FileViewRequest;
    const onClose = vi.fn();
    const user = userEvent.setup();
    const show = () => render(<FileViewer bridge={mock} request={request} onClose={onClose} chat="c1" />);
    const view = show();
    await user.keyboard('x{Enter}');
    await waitFor(() => expect(keptFile('c1')).toBe(request));
    view.unmount();
    show();
    await waitFor(() => expect(words(1, 1)).toBe('x'));
    await user.click(button(en.memoryClose));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(en.fileViewConfirmClose);
    expect(button(en.fileViewKeepEditing)).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(button(en.fileViewDiscard));
    expect(onClose).toHaveBeenCalledWith(undefined);
    expect(keptFile('c1')).toBeNull();
  });

  it('gives the open book the whole surface', async () => {
    const { user, onFullView } = await open();
    await user.click(button(en.sheetFullView));
    expect(onFullView).toHaveBeenCalledWith({ book: expect.objectContaining({ token: SAMPLE_BOOK.token }) as unknown, shared: true });
  });
});

describe('a sheet that cannot be changed all the way', () => {
  it('explains itself', async () => {
    await open({ fake: (channel) => (channel === 'fileView.open' ? { ok: true, file: { token: SAMPLE_BOOK.token, name: SAMPLE_BOOK.name, format: 'sheet', bytes: 9, text: '', canSave: true, savesAs: false, book: book({ tabs: SAMPLE_BOOK.tabs.map((x) => ({ ...x, lock: 'protected', hiddenRows: 3 })), notes: ['functions_kept'] }) } } : undefined) });
    const note = screen.getByText(new RegExp(en.sheetLockProtected));
    expect(note).toHaveTextContent(en.sheetNoteFunctions);
    expect(note).toHaveTextContent(fillTemplate(en.sheetHiddenRows, { n: '3' }));
  });

  it('opens a CSV with every tool the old table had: headings, rows, columns and their order', async () => {
    const { user, sent } = await open({ request: { root: 'work', path: 'Cities.csv' } });
    const ops = () => sent('sheets.edit').at(-1)?.ops;
    const menu = async (item: string) => {
      fireEvent.contextMenu(document.querySelector('[role="row"][aria-rowindex="3"] [aria-colindex="2"]') as HTMLElement, { clientX: 60, clientY: 70 });
      await user.click(await screen.findByRole('menuitem', { name: item }));
    };
    expect(screen.queryByRole('button', { name: en.sheetAddSheet })).toBeNull();
    await menu(en.sheetSortA);
    // The first row reads as headings, so it stays first: main tells that from the rows.
    await waitFor(() => expect(ops()).toEqual([{ op: 'sort', sheet: 'Cities', col: 1, row: 2, dir: 'asc' }]));
    await waitFor(() => expect(words(2, 1)).toBe('Jeddah'));
    await user.click(button(fillTemplate(en.sheetMore, { name: 'Cities.csv' })));
    await user.click(screen.getByRole('menuitem', { name: en.sheetHeadsOff }));
    await menu(en.sheetSortZ);
    await waitFor(() => expect(ops()).toEqual([{ op: 'sort', sheet: 'Cities', col: 1, row: 2, dir: 'desc', firstRow: 'data' }]));
    await menu(en.sheetInsertBelow);
    await waitFor(() => expect(ops()).toEqual([{ op: 'insert', sheet: 'Cities', axis: 'row', at: 3, count: 1 }]));
    await menu(en.sheetInsertAfter);
    await waitFor(() => expect(ops()).toEqual([{ op: 'insert', sheet: 'Cities', axis: 'col', at: 2, count: 1 }]));
    await menu(fillTemplate(en.sheetDeleteRow, { name: '2' }));
    await waitFor(() => expect(ops()).toEqual([{ op: 'delete', sheet: 'Cities', axis: 'row', at: 2, count: 1 }]));
    await menu(fillTemplate(en.sheetDeleteCol, { name: 'A' }));
    await waitFor(() => expect(ops()).toEqual([{ op: 'delete', sheet: 'Cities', axis: 'col', at: 1, count: 1 }]));
  });
});

describe('two lists on one sheet', () => {
  const two = (mock: MajarraBridge, col: number) =>
    mock.invoke('sheets.edit', {
      token: SAMPLE_BOOK.token,
      base: 3,
      ops: [{ op: 'set', sheet: 'December', cells: [['Pets', 'Age'], ['Tom', 9], ['Rex', 4]].flatMap((line, r) => line.map((v, c) => ({ at: `${'ABCDEFG'[col + c] ?? ''}${String(r + (col === 0 ? 7 : 1))}`, v }))) }],
    });
  const sortAt = async (user: ReturnType<typeof userEvent.setup>, at: string, item: string) => {
    const address = screen.getByRole('textbox', { name: en.sheetAddress });
    await user.clear(address);
    await user.type(address, `${at}{Enter}{Shift>}{F10}{/Shift}`);
    await user.click(await screen.findByRole('menuitem', { name: item }));
  };

  it('sorts the one that was clicked, says which rows, and takes it back', async () => {
    const { user, mock } = await open();
    await act(async () => void (await two(mock, 0)));
    await waitFor(() => expect(words(9, 1)).toBe('Rex'));
    await sortAt(user, 'B8', en.sheetSortLow);
    const said = fillTemplate(en.sheetSorted, { from: '8', to: '9' });
    expect(await screen.findByText(said)).toHaveAttribute('role', 'status');
    await waitFor(() => expect([words(2, 1), words(5, 1), words(7, 1), words(8, 1), words(9, 1)]).toEqual(['Rent', 'Total', 'Pets', 'Rex', 'Tom']));
    await user.click(button(en.sheetUndoOne));
    await waitFor(() => expect(words(8, 1)).toBe('Tom'));
    expect(screen.queryByText(said)).toBeNull();
  });

  it('says that the cells beside a list stayed, and stops saying it after another change', async () => {
    const { user, mock, grid } = await open();
    await act(async () => void (await two(mock, 4)));
    await waitFor(() => expect(words(3, 5)).toBe('Rex'));
    await sortAt(user, 'F2', en.sheetSortLow);
    const said = fillTemplate(en.sheetSortedBeside, { from: '2', to: '3', name: 'E:F' });
    expect(await screen.findByText(said)).toBeInTheDocument();
    await waitFor(() => expect([words(2, 1), words(2, 5), words(3, 5)]).toEqual(['Rent', 'Rex', 'Tom']));
    // Its Undo would take back this one instead.
    grid.focus();
    await user.keyboard('7{Enter}');
    await waitFor(() => expect(screen.queryByText(said)).toBeNull());
  });

  it.each([
    ['data', '1', en.sheetSortedFirst],
    ['headings', '1', en.sheetSortedUnder],
  ] as const)('says that a first row that might be either was taken for %s', async (first, n, line) => {
    const { user } = await open({ fake: (channel) => (channel === 'sheets.edit' ? { ok: true, book: SAMPLE_BOOK, touched: 4, sorted: [{ range: first === 'data' ? 'A1:C4' : 'A2:C4', beside: false, first }] } : undefined) });
    await sortAt(user, 'B2', en.sheetSortLow);
    expect(await screen.findByText(`${fillTemplate(en.sheetSorted, { from: first === 'data' ? '1' : '2', to: '4' })} ${fillTemplate(line, { n })}`)).toHaveAttribute('role', 'status');
  });

  it('says why nothing was sorted when a whole column is named', async () => {
    const detail = 'Column A runs through more than one list: A1:C5 and A7:B9. Choose a cell in the one to sort.';
    const { user, sent } = await open({ fake: (channel) => (channel === 'sheets.edit' ? { ok: false, problem: 'bad_op', detail } : undefined) });
    await user.click(button(en.sheetColumnMore.replace('{name}', 'A')));
    await user.click(await screen.findByRole('menuitem', { name: en.sheetSortZ }));
    expect(await screen.findByText(detail)).toBeInTheDocument();
    expect(sent('sheets.edit').at(-1)?.ops).toEqual([{ op: 'sort', sheet: 'December', col: 1, dir: 'desc' }]);
  });
});
