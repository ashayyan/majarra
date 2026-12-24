import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiagramEditor, type DiagramChange } from '../src/boards/DiagramEditor';
import { layoutDiagram } from '../src/boards/layout';
import type { Diagram, Positions } from '../src/boards/types';
import en from '../src/i18n/en.json';
import { useKeymap } from '../src/keymap/useKeymap';

const diagram: Diagram = {
  kind: 'diagram',
  direction: 'down',
  nodes: [
    { id: 'pay', label: 'Pay', shape: 'box' },
    { id: 'pack', label: 'Pack', shape: 'box' },
    { id: 'ask', label: 'Remind', shape: 'round' },
  ],
  links: [
    { from: 'pay', to: 'pack', label: 'Yes', line: 'solid', arrow: 'end' },
    { from: 'pay', to: 'ask', line: 'dashed', arrow: 'end' },
  ],
};
const at: Positions = { pay: { x: 200, y: 0 }, pack: { x: 100, y: 200 }, ask: { x: 300, y: 200 } };
const words = (key: keyof typeof en, values: Record<string, string>) => en[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '');

/** The editor with something around it that keeps what it says, as a tile does. */
function Kept({ start, places, changes, incoming }: { start: Diagram; places: Positions; changes: DiagramChange[]; incoming?: Diagram }) {
  const [now, setNow] = useState({ diagram: start, at: places, rev: 1 });
  useKeymap(() => false);
  return (
    <>
      <DiagramEditor
        diagram={now.diagram}
        at={now.at}
        rev={now.rev}
        name="Orders"
        onChange={(change) => {
          changes.push(change);
          setNow((was) => ({ diagram: change.diagram ?? was.diagram, at: change.at ?? was.at, rev: was.rev + (change.diagram ? 1 : 0) }));
        }}
      />
      {incoming && (
        <button type="button" onClick={() => setNow((was) => ({ ...was, diagram: incoming, rev: was.rev + 1 }))}>
          incoming
        </button>
      )}
    </>
  );
}

function open(start = diagram, places = at, incoming?: Diagram) {
  const changes: DiagramChange[] = [];
  render(<Kept start={start} places={places} changes={changes} {...(incoming && { incoming })} />);
  return { changes, user: userEvent.setup() };
}
const box = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}, `) });
const press = (name: keyof typeof en) => screen.getByRole('button', { name: en[name] });
const canvas = () => screen.getByRole('group', { name: words('boardDiagramLabel', { name: 'Orders' }) });
/** What one box moved by, and that every other one kept its place. */
const moved = (change: DiagramChange | undefined, id: string) => {
  const to = change?.at?.[id];
  const from = at[id];
  for (const other of Object.keys(at)) if (other !== id) expect(change?.at?.[other]).toEqual(at[other]);
  return to && from ? [to.x - from.x, to.y - from.y] : null;
};
/** Drags by this much, with the snapping to other boxes off. */
function drag(el: Element, by: [number, number], { release = true } = {}) {
  const event = { clientX: 100, clientY: 100, button: 0, pointerId: 1, ctrlKey: true };
  fireEvent.pointerDown(el, event);
  fireEvent.pointerMove(window, { ...event, clientX: 100 + by[0] / 2, clientY: 100 + by[1] / 2 });
  fireEvent.pointerMove(window, { ...event, clientX: 100 + by[0], clientY: 100 + by[1] });
  if (release) fireEvent.pointerUp(window, { ...event, clientX: 100 + by[0], clientY: 100 + by[1] });
}

afterEach(() => vi.useRealTimers());

describe('boxes', () => {
  it('are named with their links, and one press on Tab goes past all of them', async () => {
    const { user } = open();
    expect(screen.getByRole('button', { name: `Pay, ${words('boardLinksOut', { n: '2' })}, ${words('boardLinksIn', { n: '0' })}` })).toBeInTheDocument();
    box('Pay').focus();
    await user.tab();
    expect(document.activeElement?.closest('[data-box]')).toBeNull();
  });

  it('move by a drag, which saves the place of every box once', () => {
    const { changes } = open();
    drag(box('Pay'), [40, 30]);
    expect(changes).toHaveLength(1);
    expect(moved(changes[0], 'pay')).toEqual([40, 30]);
    expect(changes[0]?.diagram).toBeUndefined();
  });

  it('line up with a box near by while they are dragged', () => {
    const { changes } = open();
    const event = { clientX: 0, clientY: 0, button: 0, pointerId: 1 };
    fireEvent.pointerDown(box('Remind'), event);
    // Four pixels off the row it stands in.
    fireEvent.pointerMove(window, { ...event, clientX: 60, clientY: 4 });
    fireEvent.pointerUp(window, { ...event, clientX: 60, clientY: 4 });
    expect(changes[0]?.at?.ask?.y).toBe(200);
  });

  it('move by Alt and the arrows, 16 or 64 at a time, as one step once the keys rest', () => {
    vi.useFakeTimers();
    const { changes } = open();
    act(() => box('Pay').focus());
    fireEvent.keyDown(box('Pay'), { key: 'ArrowRight', altKey: true });
    fireEvent.keyDown(box('Pay'), { key: 'ArrowRight', altKey: true });
    fireEvent.keyDown(box('Pay'), { key: 'ArrowDown', altKey: true, shiftKey: true });
    expect(changes).toHaveLength(0);
    act(() => vi.advanceTimersByTime(700));
    expect(changes).toHaveLength(1);
    expect(moved(changes[0], 'pay')).toEqual([32, 64]);
  });

  it('take the focus from one another by the arrows', async () => {
    const { user } = open();
    box('Pay').focus();
    await user.keyboard('{ArrowDown}');
    expect(['pack', 'ask']).toContain(document.activeElement?.getAttribute('data-box'));
    await user.keyboard('{ArrowUp}');
    expect(box('Pay')).toHaveFocus();
  });

  it('are renamed by a double click or F2; Enter saves and Escape leaves it', async () => {
    const { user, changes } = open();
    await user.dblClick(box('Pack'));
    const field = () => screen.getByRole('textbox', { name: en.boardRenameBox });
    await user.clear(field());
    await user.type(field(), 'Pack it{Enter}');
    expect(changes).toHaveLength(1);
    expect(changes[0]?.diagram?.nodes[1]?.label).toBe('Pack it');
    expect(box('Pack it')).toHaveFocus();
    await user.keyboard('{F2}');
    await user.type(field(), ' now{Escape}');
    expect(changes).toHaveLength(1);
    expect(box('Pack it')).toHaveFocus();
  });

  it('go with their links, by Delete and by the toolbar', async () => {
    const { user, changes } = open();
    box('Pay').focus();
    await user.keyboard('{Delete}');
    expect(changes[0]?.diagram?.nodes.map((n) => n.id)).toEqual(['pack', 'ask']);
    expect(changes[0]?.diagram?.links).toEqual([]);
    await user.click(box('Pack'));
    await user.click(press('boardRemovePart'));
    expect(changes[1]?.diagram?.nodes.map((n) => n.id)).toEqual(['ask']);
  });

  it('are chosen together with Shift, and move together', async () => {
    const { user, changes } = open();
    await user.click(box('Pack'));
    await user.keyboard('{Shift>}');
    await user.click(box('Remind'));
    await user.keyboard('{/Shift}');
    drag(box('Pack'), [10, 50]);
    expect(changes[0]?.at?.pack).toEqual({ x: 110, y: 250 });
    expect(changes[0]?.at?.ask).toEqual({ x: 310, y: 250 });
    expect(changes[0]?.at?.pay).toEqual(at.pay);
  });

  it('take another shape', async () => {
    const { user, changes } = open();
    await user.click(box('Pack'));
    await user.click(press('boardShape'));
    await user.click(screen.getByRole('button', { name: en.boardShapeDecision }));
    expect(changes[0]?.diagram?.nodes[1]?.shape).toBe('decision');
  });
});

describe('a new box', () => {
  it('comes by N, takes its name at once, and is one step', async () => {
    const { user, changes } = open();
    box('Pay').focus();
    await user.keyboard('n');
    await user.type(screen.getByRole('textbox', { name: en.boardRenameBox }), 'Refund{Enter}');
    expect(changes).toHaveLength(1);
    expect(changes[0]?.diagram?.nodes.at(-1)?.label).toBe('Refund');
    // Nothing else moved, and it lies on no other box.
    expect(changes[0]?.at).toMatchObject(at);
    const laid = [...layoutDiagram(changes[0]?.diagram as Diagram, changes[0]?.at as Positions).boxes.values()];
    const last = laid.at(-1);
    for (const b of laid.slice(0, -1)) expect(last && last.x < b.x + b.w && b.x < last.x + last.w && last.y < b.y + b.h && b.y < last.y + last.h).toBe(false);
    expect(box('Refund')).toHaveFocus();
  });

  it('keeps a plain name when none is given, by the button and by a double click on the space', async () => {
    const { user, changes } = open();
    await user.click(press('boardAddBox'));
    await user.keyboard('{Escape}');
    expect(changes[0]?.diagram?.nodes.at(-1)?.label).toBe(en.boardNewBox);
    fireEvent.doubleClick(canvas(), { clientX: 600, clientY: 400 });
    await user.type(screen.getByRole('textbox', { name: en.boardRenameBox }), 'Here{Enter}');
    expect(changes[1]?.diagram?.nodes.at(-1)?.label).toBe('Here');
  });
});

describe('links', () => {
  it('are drawn by C, the arrows and Enter', async () => {
    const { user, changes } = open();
    box('Pack').focus();
    await user.keyboard('c{ArrowRight}{Enter}');
    expect(changes[0]?.diagram?.links.at(-1)).toEqual({ from: 'pack', to: 'ask', line: 'solid', arrow: 'end' });
    await user.keyboard('c{Escape}');
    expect(changes).toHaveLength(1);
  });

  it('are drawn from the dot on a box to another box, and to empty space with a new box at its end', async () => {
    const { user, changes } = open();
    await user.hover(box('Pack'));
    const dot = () => document.querySelector('[data-dot="right"]') as Element;
    const from = { x: 0, y: 0 };
    fireEvent.pointerDown(dot(), { button: 0, clientX: from.x, clientY: from.y, pointerId: 1 });
    // The page is measured at nothing here, so the box itself says where it is on the screen.
    const target = JSON.parse(canvas().getAttribute('data-camera') ?? '{}') as { x: number; y: number; z: number };
    const on = (x: number, y: number) => ({ clientX: x * target.z + target.x, clientY: y * target.z + target.y, pointerId: 1 });
    fireEvent.pointerMove(window, on(310, 210));
    fireEvent.pointerUp(window, on(310, 210));
    expect(changes[0]?.diagram?.links.at(-1)).toEqual({ from: 'pack', to: 'ask', line: 'solid', arrow: 'end' });

    await user.hover(box('Pack'));
    fireEvent.pointerDown(dot(), { button: 0, clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(window, on(700, 700));
    fireEvent.pointerUp(window, on(700, 700));
    await user.type(screen.getByRole('textbox', { name: en.boardRenameBox }), 'Ship{Enter}');
    expect(changes).toHaveLength(2);
    const made = changes[1]?.diagram?.nodes.at(-1);
    expect(made?.label).toBe('Ship');
    expect(changes[1]?.diagram?.links.at(-1)).toMatchObject({ from: 'pack', to: made?.id });
  });

  it('are never doubled', async () => {
    const { user, changes } = open();
    box('Pay').focus();
    await user.keyboard('c{ArrowDown}{Enter}');
    expect(changes).toHaveLength(0);
  });

  it('are reached from their box by L, renamed by Enter and removed by Delete', async () => {
    const { user, changes } = open();
    box('Pay').focus();
    await user.keyboard('l');
    expect(screen.getByRole('button', { name: words('boardLinkNamed', { from: 'Pay', to: 'Pack', label: 'Yes' }) })).toHaveFocus();
    await user.keyboard('{Enter}');
    const field = screen.getByRole('textbox', { name: en.boardRenameLink });
    await user.clear(field);
    await user.type(field, 'Paid{Enter}');
    expect(changes[0]?.diagram?.links[0]?.label).toBe('Paid');
    await user.keyboard('{Delete}');
    expect(changes[1]?.diagram?.links).toHaveLength(1);
  });

  it('take another line and another head', async () => {
    const { user, changes } = open();
    box('Pay').focus();
    await user.keyboard('l');
    await user.click(press('boardLine'));
    await user.click(screen.getByRole('button', { name: en.boardLineThick }));
    await user.click(screen.getByRole('button', { name: en.boardArrowBoth }));
    expect(changes.at(-1)?.diagram?.links[0]).toMatchObject({ line: 'thick', arrow: 'both' });
  });
});

describe('the view', () => {
  const zoom = () => Number((JSON.parse(canvas().getAttribute('data-camera') ?? '{}') as { z: number }).z);
  it('zooms by its buttons, the keys, and Ctrl with the wheel', async () => {
    const { user, changes } = open();
    const start = zoom();
    await user.click(press('vizZoomOut'));
    expect(zoom()).toBeLessThan(start);
    box('Pay').focus();
    await user.keyboard('0');
    expect(zoom()).toBe(start);
    const wheel = createEvent.wheel(canvas(), { deltaY: 100, ctrlKey: true, cancelable: true });
    fireEvent(canvas(), wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(zoom()).toBeLessThan(start);
    await user.click(screen.getByRole('button', { name: new RegExp(words('boardFitNow', { zoom: '\\d+' })) }));
    expect(zoom()).toBe(start);
    expect(changes).toHaveLength(0);
  });

  it('shows all of a diagram, however large, and goes back to that with Fit', async () => {
    const nodes = Array.from({ length: 60 }, (_, i) => ({ id: `n${String(i)}`, label: `Step ${String(i)}`, shape: 'box' as const }));
    const links = nodes.slice(1).map(({ id }, i) => ({ from: `n${String(i)}`, to: id, line: 'solid' as const, arrow: 'end' as const }));
    const { user } = open({ kind: 'diagram', direction: 'down', nodes, links }, {});
    const start = zoom();
    const { y } = JSON.parse(canvas().getAttribute('data-camera') ?? '{}') as { y: number };
    const tops = [...canvas().querySelectorAll<HTMLElement>('.dg-box')].map((el) => y + Number(/, ([\d.-]+)px/.exec(el.style.transform)?.[1] ?? 0) * start);
    expect(tops).toHaveLength(60);
    expect(Math.max(...tops)).toBeLessThan(360);
    expect(press('vizZoomOut')).toHaveAttribute('aria-disabled', 'true');
    await user.click(press('vizZoomIn'));
    expect(zoom()).toBeCloseTo(start * 1.25);
    await user.click(press('vizZoomOut'));
    expect(zoom()).toBeCloseTo(start);
  });

  it('Tidy up lays the boxes out again', async () => {
    const { user, changes } = open();
    await user.click(press('boardTidy'));
    expect(changes).toEqual([{ at: {} }]);
  });

  it('says the same diagram as text', async () => {
    const { user } = open();
    await user.click(screen.getByText(en.boardAsText));
    const row = within(screen.getByRole('table')).getByRole('row', { name: /Pay/ });
    expect(row).toHaveTextContent('Pack (Yes), Remind');
  });
});

describe('while something is held', () => {
  it('Escape during a drag puts the box back and saves nothing', () => {
    const { changes } = open();
    const style = box('Pay').getAttribute('style');
    drag(box('Pay'), [90, 90], { release: false });
    expect(box('Pay').getAttribute('style')).not.toBe(style);
    fireEvent.keyDown(box('Pay'), { key: 'Escape' });
    fireEvent.pointerUp(window, { clientX: 190, clientY: 190, pointerId: 1 });
    expect(box('Pay').getAttribute('style')).toBe(style);
    expect(changes).toHaveLength(0);
  });

  it('an update that arrives during a drag waits until the box is dropped', async () => {
    const incoming: Diagram = { ...diagram, nodes: [...diagram.nodes, { id: 'ship', label: 'Ship', shape: 'box' }] };
    const { changes } = open(diagram, at, incoming);
    drag(box('Pay'), [90, 90], { release: false });
    fireEvent.click(screen.getByRole('button', { name: 'incoming' }));
    expect(screen.queryByRole('button', { name: /^Ship, / })).not.toBeInTheDocument();
    fireEvent.pointerUp(window, { clientX: 190, clientY: 190, pointerId: 1, ctrlKey: true });
    await waitFor(() => expect(box('Ship')).toBeInTheDocument());
    expect(changes[0]?.at?.pay).toEqual({ x: 290, y: 90 });
  });
});

it('axe finds nothing, with a box chosen and its tools open', async () => {
  const { user } = open();
  await user.click(box('Pack'));
  await user.click(press('boardShape'));
  const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } });
  expect(result.violations.map((v) => v.id)).toEqual([]);
});

describe('a diagram only to look at', () => {
  it('has no way to change it, but can be walked through and zoomed', async () => {
    render(<DiagramEditor diagram={diagram} at={{}} name="Orders" />);
    const user = userEvent.setup();
    expect(screen.queryByRole('button', { name: en.boardAddBox })).not.toBeInTheDocument();
    box('Pay').focus();
    await user.keyboard('n{Delete}{F2}');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    await user.keyboard('{ArrowDown}');
    expect(box('Pay')).not.toHaveFocus();
    expect(press('vizZoomIn')).toBeInTheDocument();
  });

  it('with no box in it says how to begin', async () => {
    const { user, changes } = open({ kind: 'diagram', direction: 'down', nodes: [], links: [] }, {});
    expect(screen.getByText(en.boardNoBoxes)).toBeInTheDocument();
    await user.click(press('boardAddBox'));
    await user.keyboard('Start{Enter}');
    expect(changes[0]?.diagram?.nodes).toHaveLength(1);
  });
});
