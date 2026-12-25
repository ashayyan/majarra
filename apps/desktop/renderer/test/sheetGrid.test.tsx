import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import type { SheetOp } from '../src/featureRequests';
import { endHeld } from '../src/keymap/escapeOrder';
import { createMockBridge, SAMPLE_BOTS } from '../src/mockBridge';
import { SAMPLE_BOOK } from '../src/mock/sheets';
import { readBook, type SheetBook } from '../src/sheets/api';
import { SheetGrid } from '../src/sheets/SheetGrid';
import { useBook } from '../src/sheets/useBook';
import { useSheetGrid } from '../src/sheets/useSheetGrid';
import en from '../src/i18n/en.json';

// The grid by itself, on the mock's own book: every key, the clipboard, and what a drag sends.

const BOOK = readBook(SAMPLE_BOOK) as SheetBook;
const GUTTER = 42;
/** The middle of a cell on the screen: a row is 28 px high, a column 100 px wide, the first one 180. */
const spot = (row: number, col: number) => ({ clientX: GUTTER + (col === 1 ? 90 : 230 + (col - 2) * 100), clientY: 28 * row + 14 });

/** The clipboard of an event; jsdom has none. */
function clipboard(text = '') {
  let held = text;
  return { setData: (_: string, next: string) => void (held = next), getData: () => held };
}
/** An answer that comes when the test says so. */
function later() {
  let resolve: (value: unknown) => void = () => undefined;
  const promise = new Promise<unknown>((done) => (resolve = done));
  return { promise, resolve };
}

type Call = { channel: string; payload: Record<string, unknown> };
type Fake = (channel: string, payload: Record<string, unknown>) => unknown;

function Harness({ bridge, book: opened, view, readOnly }: { bridge: MajarraBridge; book: SheetBook; view?: { id: string; total: number } | undefined; readOnly?: boolean | undefined }) {
  const { book, edit, undo } = useBook(bridge, opened);
  const [why, setWhy] = useState<string | null>(null);
  const [lost, setLost] = useState<{ words: string; why: string } | null>(null);
  const [tab] = book.tabs;
  if (!tab) throw new Error('no sheet');
  const grid = useSheetGrid({ bridge, book, tab, view: view ?? null, onChange: edit, onProblem: setWhy, onLost: setLost, ...(readOnly && { readOnly }) });
  return (
    <div
      onKeyDown={(e) => {
        if (e.ctrlKey && e.key === 'z') void undo();
        if (e.ctrlKey && e.key === 'y') void undo({ redo: true });
      }}
    >
      <SheetGrid grid={grid} label="Budget" onFilter={() => undefined} />
      <p role="status">{why}</p>
      {lost && <p role="alert">{`${lost.words}: ${lost.why}`}</p>}
      <output aria-label="rows">{String(grid.reach.rows)}</output>
    </div>
  );
}

async function open({ book = BOOK, fake, view, readOnly }: { book?: SheetBook; fake?: Fake; view?: { id: string; total: number }; readOnly?: boolean } = {}) {
  const mock = createMockBridge();
  const calls: Call[] = [];
  const bridge = {
    ...mock,
    invoke: (async (channel: string, payload: Record<string, unknown>) => {
      calls.push({ channel, payload });
      const made = fake?.(channel, payload);
      return made === undefined ? mock.invoke(channel as never, payload as never) : made;
    }) as MajarraBridge['invoke'],
  } as MajarraBridge;
  render(<Harness bridge={bridge} book={book} view={view} readOnly={readOnly} />);
  const grid = screen.getByRole('grid', { name: 'Budget' });
  act(() => grid.focus());
  const ops = () => calls.filter((c) => c.channel === 'sheets.edit').map((c) => c.payload.ops);
  /** A bot changes the book while the person is in it. */
  const bot = (...made: SheetOp[]) => act(async () => void (await mock.invoke('sheets.edit', { token: BOOK.token, base: 1_000, by: SAMPLE_BOTS[0]?.id, ops: made } as never)));
  return { mock, calls, ops, grid, bot, user: userEvent.setup() };
}

/** Where the grid says it is: its active cell's own row and column. */
const at = () => {
  const grid = screen.getByRole('grid');
  const cell = document.getElementById(grid.getAttribute('aria-activedescendant') ?? '');
  return cell && `${String(Number(cell.closest('[role="row"]')?.getAttribute('aria-rowindex')) - 1)}:${String(Number(cell.getAttribute('aria-colindex')) - 1)}`;
};
const cell = (row: number, col: number) => document.querySelector(`[role="row"][aria-rowindex="${String(row + 1)}"] [role="gridcell"][aria-colindex="${String(col + 1)}"]`) as HTMLElement;
const words = (row: number, col: number) => cell(row, col).querySelector('.sg-text')?.textContent ?? '';
const ready = () => waitFor(() => expect(words(2, 1)).toBe('Rent'));

describe('moving in a sheet', () => {
  it('has one stop, on the active cell, and the arrows move it', async () => {
    const { user, grid } = await open();
    await ready();
    expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(0);
    expect(at()).toBe('1:1');
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowRight}');
    expect(at()).toBe('3:2');
    await user.keyboard('{ArrowUp}{ArrowLeft}{ArrowLeft}{ArrowUp}{ArrowUp}');
    expect(at()).toBe('1:1');
    await user.keyboard('{Enter}');
    expect(at()).toBe('2:1');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(at()).toBe('1:1');
  });

  it('jumps with Page, Home, End and Ctrl', async () => {
    const { user } = await open();
    await ready();
    await user.keyboard('{PageDown}');
    const page = Number(at()?.split(':')[0]);
    expect(page).toBeGreaterThan(10);
    await user.keyboard('{PageUp}{ArrowDown}{End}');
    expect(at()).toBe('2:3');
    await user.keyboard('{Home}');
    expect(at()).toBe('2:1');
    await user.keyboard('{Control>}{End}{/Control}');
    expect(at()).toBe('5:3');
    // Under the headings, which are held in view.
    await user.keyboard('{Control>}{Home}{/Control}');
    expect(at()).toBe('2:1');
    await user.keyboard('{Control>}{ArrowDown}{ArrowRight}{/Control}');
    expect(at()).toBe('5:3');
  });

  it('extends the choice with Shift, and chooses lines and everything', async () => {
    const { user } = await open();
    await ready();
    const chosen = () => document.querySelectorAll('[role="gridcell"][aria-selected="true"]').length;
    await user.keyboard('{Shift>}{ArrowDown}{ArrowRight}{/Shift}');
    expect(chosen()).toBe(4);
    expect(at()).toBe('1:1');
    await user.keyboard('{Escape}');
    expect(chosen()).toBe(1);
    await user.keyboard('{Shift>} {/Shift}');
    expect(document.querySelector('[role="rowheader"][data-whole]')).toHaveTextContent('1');
    await user.keyboard('{Control>} {/Control}');
    expect(document.querySelector('[role="columnheader"][data-col][data-whole]')).toHaveTextContent('A');
    await user.keyboard('{Control>}a{/Control}');
    expect(document.querySelector('[data-corner]')).toHaveAttribute('data-whole');
  });

  it('keeps the active cell in the page, however far it is from the screen', async () => {
    const book = { ...BOOK, tabs: [{ ...(BOOK.tabs[0] as SheetBook['tabs'][number]), rows: 50_000, cols: 20 }] };
    const page: Fake = (channel, p) =>
      channel === 'sheets.rows'
        ? { ok: true, data: { rev: 3, total: 50_000, rows: Array.from({ length: Number(p.count) }, (_, i) => ({ n: Number(p.from) + i, cells: Array.from({ length: Math.min(20, Number(p.cols)) }, (_, c) => ({ t: `${String(Number(p.from) + i)}.${String(c + 1)}`, k: 's' })) })) } }
        : undefined;
    const { user, calls } = await open({ book, fake: page });
    await waitFor(() => expect(words(2, 1)).toBe('2.1'));
    expect(screen.getByRole('grid')).toHaveAttribute('aria-rowcount', '50051');
    await user.keyboard('{Control>}{End}{/Control}');
    expect(at()).toBe('50000:20');
    await waitFor(() => expect(words(50_000, 20)).toBe('50000.20'));
    expect(screen.getAllByRole('row').length).toBeLessThanOrEqual(80);
    expect(calls.filter((c) => c.channel === 'sheets.rows').every((c) => c.payload.count === 200)).toBe(true);
  });
});

describe('typing in a sheet', () => {
  it('replaces with the first letter, and shows the value at once', async () => {
    const hold = later();
    const { user, ops } = await open({ fake: (channel) => (channel === 'sheets.edit' ? hold.promise : undefined) });
    await ready();
    await user.keyboard('{ArrowDown}{ArrowRight}42{Enter}');
    expect(ops()).toEqual([[{ op: 'set', sheet: 'December', cells: [{ at: 'B2', v: 42 }] }]]);
    // Main has not answered yet.
    expect(words(2, 2)).toBe('42');
    expect(at()).toBe('3:2');
    expect(screen.getByRole('grid')).toHaveFocus();
    // A refusal puts the old value back, says why, and keeps the words that were typed.
    hold.resolve({ ok: true, data: { ok: false, problem: 'changed' } });
    expect(await screen.findByRole('alert')).toHaveTextContent(`42: ${en.sheetMoved}`);
    expect(words(2, 2)).toBe('4,000');
  });

  it('opens the cell again with the words in it when they are refused', async () => {
    const detail = 'The formula in B2 cannot be read: =SUM(B3';
    const { user, ops } = await open({ fake: (channel) => (channel === 'sheets.edit' ? { ok: true, data: { ok: false, problem: 'bad_op', detail } } : undefined) });
    await ready();
    await user.keyboard('{ArrowDown}{ArrowRight}=SUM(B3{Enter}');
    expect(await screen.findByRole('textbox', { name: 'B2' })).toHaveValue('=SUM(B3');
    expect(screen.getByRole('textbox', { name: 'B2' })).toHaveFocus();
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent(detail);
    expect(at()).toBe('2:2');
    // Left for another cell, it does not pull the person back, and the words are not lost either.
    fireEvent.pointerDown(cell(4, 1), { ...spot(4, 1), button: 0 });
    fireEvent.pointerUp(window);
    expect(await screen.findByRole('alert')).toHaveTextContent(`=SUM(B3: ${detail}`);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(at()).toBe('4:1');
    expect(ops()).toHaveLength(2);
  });

  it('opens what is there with F2 or a double press, and Escape leaves it', async () => {
    const { user, ops, grid } = await open();
    await ready();
    await user.keyboard('{Control>}{End}{/Control}{F2}');
    expect(screen.getByRole('textbox', { name: 'C5' })).toHaveValue('=SUM(C2:C4)');
    // The arrows move the caret here.
    await user.keyboard('{ArrowLeft}x{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(ops()).toEqual([]);
    fireEvent.pointerDown(cell(2, 1), { ...spot(2, 1), button: 0 });
    fireEvent.pointerUp(window);
    fireEvent.doubleClick(cell(2, 1), spot(2, 1));
    expect(within(grid).getByRole('textbox', { name: 'A2' })).toHaveValue('Rent');
  });

  it('moves on with Enter, Tab and the arrows, and Enter after Tabs starts the next row', async () => {
    const { user } = await open();
    await ready();
    await user.keyboard('{Control>}{End}{/Control}{Home}{ArrowDown}Gifts{Tab}200{Tab}150{Enter}');
    expect(at()).toBe('7:1');
    expect([words(6, 1), words(6, 2), words(6, 3)]).toEqual(['Gifts', '200', '150']);
    await user.keyboard('Food{ArrowRight}');
    expect(at()).toBe('7:2');
    await user.keyboard('5{Shift>}{Tab}{/Shift}');
    expect(at()).toBe('7:1');
  });

  it('does not take the Enter of an input method for its own', async () => {
    const { ops, user } = await open();
    await ready();
    await user.keyboard('{ArrowDown}a');
    const field = screen.getByRole('textbox', { name: 'A2' });
    fireEvent.compositionStart(field);
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    expect(screen.getByRole('textbox', { name: 'A2' })).toBeInTheDocument();
    expect(ops()).toEqual([]);
    fireEvent.compositionEnd(field);
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(ops()).toHaveLength(1));
  });

  it('clears with Delete and fills every chosen cell with Ctrl and Enter', async () => {
    const { user, ops } = await open();
    await ready();
    await user.keyboard('{ArrowDown}{ArrowRight}{Shift>}{ArrowRight}{/Shift}{Delete}');
    expect(ops().at(-1)).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'B2', v: null }, { at: 'C2', v: null }] }]);
    await waitFor(() => expect(words(2, 2)).toBe(''));
    await user.keyboard('7{Control>}{Enter}{/Control}');
    expect(ops().at(-1)).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'B2', v: 7 }, { at: 'C2', v: 7 }] }]);
  });

  it('takes the cells that are pressed into a formula', async () => {
    const { user } = await open();
    await ready();
    await user.keyboard('{Control>}{End}{/Control}{ArrowDown}=SUM(');
    fireEvent.pointerDown(cell(2, 3), { ...spot(2, 3), button: 0 });
    fireEvent.pointerMove(window, spot(4, 3));
    fireEvent.pointerUp(window);
    expect(screen.getByRole('textbox', { name: 'C6' })).toHaveValue('=SUM(C2:C4');
    await user.keyboard(')*2{Enter}');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('is only to look at when it is read only', async () => {
    const { user, ops } = await open({ readOnly: true });
    await ready();
    expect(screen.getByRole('grid')).toHaveAttribute('aria-readonly', 'true');
    await user.keyboard('x{Delete}{F2}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(ops()).toEqual([]);
  });
});

describe('a bot at work in the same rows', () => {
  const insert = { op: 'insert', sheet: 'December', axis: 'row', at: 2, count: 1 } as const;

  it('leaves what is typed on its own cell when a row comes in above it', async () => {
    const { user, ops, bot } = await open();
    await ready();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}{ArrowRight}1999');
    await bot(insert);
    expect(screen.getByRole('textbox', { name: 'C5' })).toHaveValue('1999');
    expect(at()).toBe('5:3');
    await user.keyboard('{Enter}');
    expect(ops()).toEqual([[{ op: 'set', sheet: 'December', cells: [{ at: 'C5', v: 1999 }] }]]);
    await waitFor(() => expect([words(4, 3), words(5, 3)]).toEqual(['745', '1,999']));
  });

  it('keeps the choice on its cells as rows and columns come and go, but not for what the person does', async () => {
    const { user, bot } = await open();
    await ready();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowRight}');
    await bot(insert, { op: 'insert', sheet: 'December', axis: 'col', at: 1, count: 2 });
    expect(at()).toBe('4:4');
    await bot({ op: 'delete', sheet: 'December', axis: 'row', at: 2, count: 1 }, { op: 'move', sheet: 'December', axis: 'row', from: 3, count: 1, to: 2 });
    expect(at()).toBe('2:4');
    await bot({ op: 'insert', sheet: 'Notes', axis: 'row', at: 1, count: 1 });
    expect(at()).toBe('2:4');
    fireEvent.contextMenu(cell(2, 4), spot(2, 4));
    await user.click(await screen.findByRole('menuitem', { name: en.sheetInsertAbove }));
    // The new row is what the person asked for, and where they are.
    await waitFor(() => expect(words(2, 4)).toBe(''));
    expect(at()).toBe('2:4');
  });

  it.each([
    ['its row is gone', { op: 'delete', sheet: 'December', axis: 'row', at: 4, count: 1 }],
    ['the rows are in another order', { op: 'sort', sheet: 'December', col: 1, dir: 'desc', header: true }],
  ] as const)('writes in no other cell when %s, and keeps the words', async (_, op) => {
    const { user, bot } = await open();
    await ready();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowRight}{ArrowRight}1999');
    await bot(op as SheetOp);
    // Later moves that can be followed do not make up for it.
    await bot(insert);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(`1999: ${en.sheetMoved}`);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(document.querySelector('.sg')).not.toHaveTextContent('1,999');
  });

  it("does not write over a bot's value when nothing was typed", async () => {
    const { user, ops, bot } = await open();
    await ready();
    await user.keyboard('{ArrowDown}{ArrowRight}{F2}');
    await bot({ op: 'set', sheet: 'December', cells: [{ at: 'B2', v: 4100 }] });
    await user.keyboard('{Enter}');
    expect(ops()).toEqual([]);
    await waitFor(() => expect(words(2, 2)).toBe('4,100'));
  });
});

describe('the clipboard and undo', () => {
  it('pastes three by three cells as one change, which one undo takes back', async () => {
    const { user, ops, calls } = await open();
    await ready();
    await user.keyboard('{Control>}{End}{/Control}{Home}{ArrowDown}');
    await user.paste('a\tb\tc\n1\t2\t3\n4\t5%\t=A7');
    expect(ops()).toHaveLength(1);
    const [set] = ops()[0] as { cells: unknown[] }[];
    expect(set?.cells).toHaveLength(9);
    await waitFor(() => expect(words(7, 2)).toBe('2'));
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(words(7, 2)).toBe(''));
    expect(calls.filter((c) => c.channel === 'sheets.undo').map((c) => c.payload)).toEqual([{ token: BOOK.token }]);
    await user.keyboard('{Control>}y{/Control}');
    await waitFor(() => expect(words(7, 2)).toBe('2'));
  });

  it('copies as Excel does, and a formula goes along to its new place', async () => {
    const { user, ops, grid } = await open();
    await ready();
    await user.keyboard('{Control>}{End}{/Control}');
    const held = clipboard();
    fireEvent.copy(grid, { clipboardData: held });
    expect(held.getData()).toBe('6,065');
    await user.keyboard('{ArrowRight}');
    fireEvent.paste(grid, { clipboardData: held });
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'D5', v: { f: 'SUM(D2:D4)' } }] }]));
  });

  it('moves what was cut: its formula stays as it is, and the cell it came from is emptied by the paste, as one change', async () => {
    const { user, ops, grid } = await open();
    await ready();
    await user.keyboard('{Control>}{End}{/Control}');
    const held = clipboard();
    fireEvent.cut(grid, { clipboardData: held });
    expect(held.getData()).toBe('6,065');
    expect(ops()).toEqual([]);
    expect(document.querySelector('.sg-cut')).not.toBeNull();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
    fireEvent.paste(grid, { clipboardData: held });
    await waitFor(() => expect(ops()).toEqual([[{ op: 'set', sheet: 'December', cells: [{ at: 'C5', v: null }] }, { op: 'set', sheet: 'December', cells: [{ at: 'C9', v: { f: 'SUM(C2:C4)' } }] }]]));
    await waitFor(() => expect(words(9, 3)).toBe('6,065'));
    expect(words(5, 3)).toBe('');
    expect(document.querySelector('.sg-cut')).toBeNull();
    // Pasted again it is a copy.
    await user.keyboard('{ArrowRight}');
    fireEvent.paste(grid, { clipboardData: held });
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'D9', v: { f: 'SUM(D6:D8)' } }] }]));
  });

  it('lets a cut go with Escape, and follows the cells when rows come above them', async () => {
    const { user, ops, grid, bot } = await open();
    await ready();
    const held = clipboard();
    await user.keyboard('{ArrowDown}');
    fireEvent.cut(grid, { clipboardData: held });
    await user.keyboard('{Escape}');
    expect(document.querySelector('.sg-cut')).toBeNull();
    fireEvent.cut(grid, { clipboardData: held });
    await bot({ op: 'insert', sheet: 'December', axis: 'row', at: 1, count: 1 });
    await user.keyboard('{Control>}{End}{/Control}{ArrowDown}');
    fireEvent.paste(grid, { clipboardData: held });
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'set', sheet: 'December', cells: [{ at: 'A3', v: null }] }, { op: 'set', sheet: 'December', cells: [{ at: 'C7', v: 'Rent' }] }]));
  });
});

describe('what a drag does, a key does too', () => {
  const drag = (el: Element, from: object, to: object) => {
    fireEvent.pointerDown(el, { button: 0, ...from });
    fireEvent.pointerMove(window, to);
    fireEvent.pointerUp(window, to);
  };
  const column = (col: number) => document.querySelector(`[data-col="${String(col)}"]`) as HTMLElement;

  it('moves a column by its header, and with Alt, Shift and an arrow', async () => {
    const { user, ops } = await open();
    await ready();
    const head = { ...spot(0, 2) };
    drag(column(2), head, head);
    expect(column(2)).toHaveAttribute('data-whole');
    drag(column(2), head, { clientX: GUTTER + 370, clientY: 14 });
    const byHand = [{ op: 'move', sheet: 'December', axis: 'col', from: 2, count: 1, to: 4 }];
    await waitFor(() => expect(ops().at(-1)).toEqual(byHand));
    await waitFor(() => expect(words(1, 3)).toBe('Planned'));
    await user.keyboard('{Alt>}{Shift>}{ArrowLeft}{/Shift}{/Alt}');
    expect(ops().at(-1)).toEqual([{ op: 'move', sheet: 'December', axis: 'col', from: 3, count: 1, to: 2 }]);
    await waitFor(() => expect(words(1, 2)).toBe('Planned'));
    await user.keyboard('{Alt>}{Shift>}{ArrowRight}{/Shift}{/Alt}');
    expect(ops().at(-1)).toEqual(byHand);
  });

  it('moves a row by its number, and with Alt, Shift and an arrow', async () => {
    const { user, ops } = await open();
    await ready();
    const number = () => cell(2, 1).parentElement?.querySelector('[role="rowheader"]') as HTMLElement;
    const from = { clientX: 10, clientY: spot(2, 1).clientY };
    drag(number(), from, from);
    drag(number(), from, { clientX: 10, clientY: spot(3, 1).clientY });
    const byHand = [{ op: 'move', sheet: 'December', axis: 'row', from: 2, count: 1, to: 4 }];
    await waitFor(() => expect(ops().at(-1)).toEqual(byHand));
    await waitFor(() => expect(words(3, 1)).toBe('Rent'));
    await user.keyboard('{Alt>}{Shift>}{ArrowUp}{ArrowDown}{/Shift}{/Alt}');
    await waitFor(() => expect(ops().at(-1)).toEqual(byHand));
  });

  it('says why a line cannot move', async () => {
    const book = { ...BOOK, tabs: [{ ...(BOOK.tabs[0] as SheetBook['tabs'][number]), lock: 'pivot' as const }] };
    const { user, ops } = await open({ book });
    await ready();
    await user.keyboard('{Alt>}{Shift>}{ArrowRight}{/Shift}{/Alt}');
    expect(document.querySelector('p')).toHaveTextContent(en.sheetLockPivot);
    expect(ops()).toEqual([]);
  });

  it('fills from the corner of the choice, and with Ctrl and D', async () => {
    const { user, ops } = await open();
    await ready();
    await user.keyboard('{ArrowDown}{ArrowRight}');
    const handle = document.querySelector('[data-fill]') as HTMLElement;
    drag(handle, spot(2, 2), spot(4, 2));
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'fill', sheet: 'December', from: 'B2', to: 'B2:B4' }]));
    await waitFor(() => expect(words(4, 2)).toBe('4,000'));
    await user.keyboard('{Control>}d{/Control}');
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'fill', sheet: 'December', from: 'B2', to: 'B2:B4' }]));
    expect(ops()).toHaveLength(2);
  });

  it('makes a column wider as its edge is pulled, and Escape lets it be', async () => {
    const { ops } = await open();
    await ready();
    const grip = column(2).querySelector('[data-grip]') as HTMLElement;
    fireEvent.pointerDown(grip, { button: 0, clientX: 322, clientY: 14 });
    fireEvent.pointerMove(window, { clientX: 382, clientY: 14 });
    expect(column(2).style.inlineSize).toBe('160px');
    act(() => void endHeld());
    expect(column(2).style.inlineSize).toBe('100px');
    fireEvent.pointerUp(window);
    fireEvent.pointerDown(grip, { button: 0, clientX: 322, clientY: 14 });
    fireEvent.pointerMove(window, { clientX: 382, clientY: 14 });
    fireEvent.pointerUp(window);
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'width', sheet: 'December', col: 2, px: 160 }]));
  });
});

describe('the menu', () => {
  it('opens by the header, by the right button and by Shift and F10, and does the same as the keys and the drags', async () => {
    const { user, ops, grid } = await open();
    await ready();
    await user.click(screen.getByRole('button', { name: en.sheetColumnMore.replace('{name}', 'B') }));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(`^${en.sheetMoveRight}`) }));
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'move', sheet: 'December', axis: 'col', from: 2, count: 1, to: 4 }]));
    await waitFor(() => expect(words(1, 3)).toBe('Planned'));
    expect(grid).toHaveFocus();
    // What was moved is still chosen.
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await user.click(await screen.findByRole('menuitem', { name: en.sheetWider }));
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'width', sheet: 'December', col: 3, px: 124 }]));
    fireEvent.contextMenu(cell(3, 1), spot(3, 1));
    await user.click(await screen.findByRole('menuitem', { name: en.sheetSortA }));
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'sort', sheet: 'December', col: 1, row: 3, dir: 'asc' }]));
    await waitFor(() => expect(words(2, 1)).toBe('Ads'));
    fireEvent.contextMenu(cell(3, 1), spot(3, 1));
    await user.click(await screen.findByRole('menuitem', { name: en.sheetDeleteRow.replace('{name}', '3') }));
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'delete', sheet: 'December', axis: 'row', at: 3, count: 1 }]));
  });

  it('sorts by a whole column without naming a cell', async () => {
    const { user, ops } = await open();
    await ready();
    await user.click(screen.getByRole('button', { name: en.sheetColumnMore.replace('{name}', 'B') }));
    await user.click(await screen.findByRole('menuitem', { name: en.sheetSortLow }));
    await waitFor(() => expect(ops().at(-1)).toEqual([{ op: 'sort', sheet: 'December', col: 2, dir: 'asc' }]));
  });

  it('cuts and pastes, with the keys beside them', async () => {
    const { user, ops } = await open();
    await ready();
    const press = async (row: number, col: number, name: string) => {
      fireEvent.contextMenu(cell(row, col), spot(row, col));
      const item = await screen.findByRole('menuitem', { name: new RegExp(`^${name}`) });
      expect(item).toHaveTextContent(/Ctrl [XV]/);
      await user.click(item);
    };
    await press(2, 1, en.sheetCut);
    await waitFor(() => expect(document.querySelector('.sg-cut')).not.toBeNull());
    await press(6, 1, en.sheetPaste);
    await waitFor(() => expect(ops()).toEqual([[{ op: 'set', sheet: 'December', cells: [{ at: 'A2', v: null }] }, { op: 'set', sheet: 'December', cells: [{ at: 'A6', v: 'Rent' }] }]]));
    // Another window may have copied something since, and only the keys may read what.
    fireEvent.blur(window);
    await press(7, 1, en.sheetPaste);
    await waitFor(() => expect(screen.getByRole('status', { name: '' })).toHaveTextContent(en.sheetPasteKeys));
    expect(ops()).toHaveLength(1);
  });

  it('is walked with the arrows, and Escape goes back to the sheet', async () => {
    const { user, grid } = await open();
    await ready();
    await user.keyboard('{ArrowDown}{ArrowRight}{Shift>}{F10}{/Shift}');
    const menu = await screen.findByRole('menu', { name: en.sheetMenu });
    expect(within(menu).getAllByRole('menuitem')[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(document.activeElement).toHaveTextContent(en.sheetSortLow);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(grid).toHaveFocus();
    expect(at()).toBe('2:2');
  });

  it('offers only what can be done: nothing that moves lines on a locked sheet, and says why', async () => {
    const book = { ...BOOK, tabs: [{ ...(BOOK.tabs[0] as SheetBook['tabs'][number]), lock: 'comments' as const }] };
    const { user } = await open({ book });
    await ready();
    await user.keyboard('{Shift>}{F10}{/Shift}');
    const menu = await screen.findByRole('menu');
    expect(menu).toHaveTextContent(en.sheetLockComments);
    expect(menu).toHaveTextContent(en.sheetFilterBy.replace('{name}', 'A'));
    expect(menu).not.toHaveTextContent(en.sheetInsertAbove);
    expect(menu).not.toHaveTextContent(en.sheetSortA);
  });
});

describe('what a cell says about itself', () => {
  it('says it in words, not only in colour', async () => {
    const marked = ['kept', 'stale', 'bot', 'clash'] as const;
    await open({
      fake: (channel) => (channel === 'sheets.rows' ? { ok: true, data: { rev: 3, total: 1, rows: [{ n: 1, cells: marked.map((m) => ({ t: '5', k: 'n', m })) }] } } : undefined),
    });
    await waitFor(() => expect(words(1, 1)).toBe('5'));
    expect(marked.map((_, i) => cell(1, i + 1).textContent)).toEqual([en.sheetMarkKept, en.sheetMarkStale, en.sheetMarkBot, en.sheetMarkClash].map((w) => `5, ${w}`));
    expect(cell(1, 4)).toHaveAttribute('title', en.sheetMarkClash);
  });

  it('keeps its row numbers while its cells are read, and tells the rows of a filtered list by their own', async () => {
    const hold = later();
    const asked = vi.fn();
    await open({
      view: { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a77', total: 2 },
      fake: (channel) => (channel === 'sheets.rows' ? (asked(), hold.promise) : undefined),
    });
    expect(asked).toHaveBeenCalled();
    expect(document.querySelector('[data-wait]')).not.toBeNull();
    hold.resolve({ ok: true, data: { rev: 3, total: 2, rows: [{ n: 1, cells: [{ t: 'Item', k: 's' }] }, { n: 4, cells: [{ t: 'Ads', k: 's' }] }] } });
    await waitFor(() => expect(words(2, 1)).toBe('Ads'));
    expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['1', '4']);
  });
});
