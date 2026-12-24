import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { flushSync } from 'react-dom';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { holdEscape } from '../keymap/escapeOrder';
import { areaName, between, cellName, colName, type Area, type At } from './cells';
import { CellEditor } from './CellEditor';
import type { Point } from './Floating';
import { COL_W_MAX, COL_W_MIN, columnAt, columnEdges, gutterFor, ROW_H } from './layout';
import { areaOf, edge, fillArea, landing, type Step } from './selection';
import { SheetMenu } from './SheetMenu';
import { SheetRow } from './SheetRow';
import type { SheetGridState } from './useSheetGrid';

/** Rows drawn past either end of the screen, and how far a scroll goes before others are drawn. */
const OVER = 10;
const NOTCH = 6;
/** How near an edge a drag scrolls the sheet, and the fastest it does. */
const EDGE = 28;
const SPEED = 24;
/** Before the first layout, and where there is none. */
const NO_SIZE = { w: 900, h: 600 };

interface Win {
  r1: number;
  r2: number;
  c1: number;
  c2: number;
  h: number;
}
type Drag =
  | { kind: 'select' }
  | { kind: 'lines'; axis: 'row' | 'col' }
  | { kind: 'move'; axis: 'row' | 'col'; from: number; count: number; to: number | null }
  | { kind: 'size'; col: number; px: number }
  | { kind: 'fill'; to: Area };

const ARROWS: Readonly<Record<string, Step>> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
/** Where a formula takes a cell that is pressed: after a sign, a bracket or a comma. */
const TAKES_CELL = /[=(,;+\-*/^&<>:]\s*$/;

export interface SheetGridProps {
  grid: SheetGridState;
  /** What the sheet is called, for a screen reader. */
  label: string;
  /** Columns a filter works on. */
  filters?: ReadonlySet<number>;
  /** Opens the filter of a column at a place on the screen. Without it the sheet is only a picture of itself, with no menu. */
  onFilter?: (col: number, at: Point) => void;
}

/**
 * One sheet as a grid. Only what is on screen is in the page: rows are all the same height, so any
 * row's place is known without reading it. The keyboard has one stop here, on the active cell.
 */
export function SheetGrid({ grid, label, filters, onFilter }: SheetGridProps) {
  const t = useT();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [win, setWin] = useState<Win>({ r1: 1, r2: Math.ceil(NO_SIZE.h / ROW_H) + OVER, c1: 1, c2: 12, h: NO_SIZE.h });
  const [menu, setMenu] = useState<Point | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const { tab, store, reach, selection, area, editing, heads } = grid;

  const wholeCols = selection.lines === 'col' || selection.lines === 'all';
  const sizing = drag?.kind === 'size' ? drag : null;
  const x = useMemo(() => columnEdges(tab, reach.cols, sizing), [tab, reach.cols, sizing]);
  const gutter = gutterFor(reach.rows);
  // What stays in sight leaves room for the rest, on a small screen too.
  const [room, setRoom] = useState(NO_SIZE);
  const headRows = Math.min(heads, Math.floor((room.h / ROW_H - 1) / 2), reach.rows);
  const frozen = fits(x, tab.frozenCols, room.w / 2 - gutter);
  const top = ROW_H * (headRows + 1);
  const stuck = gutter + (x[frozen] ?? 0);

  // ---------- What is on screen ----------

  const measure = () => {
    const el = root.current;
    if (!el) return;
    const [w, h] = [el.clientWidth || NO_SIZE.w, el.clientHeight || NO_SIZE.h];
    setRoom((was) => (was.w === w && was.h === h ? was : { w, h }));
    const from = Math.floor(el.scrollTop / ROW_H / NOTCH) * NOTCH + 1;
    const next: Win = {
      r1: Math.max(1, from - OVER),
      r2: Math.min(reach.rows, from + Math.ceil(h / ROW_H) + NOTCH + OVER),
      c1: Math.max(1, columnAt(x, el.scrollLeft) - 1),
      c2: Math.min(reach.cols, columnAt(x, el.scrollLeft + w - gutter) + 2),
      h,
    };
    setWin((was) => (was.r1 === next.r1 && was.r2 === next.r2 && was.c1 === next.c1 && was.c2 === next.c2 && was.h === next.h ? was : next));
    grid.look({ top: next.r1, left: next.c1, bottom: next.r2, right: next.c2 });
  };
  const live = useRef({ grid, measure, x, stuck, top, gutter, headRows, frozen });
  useLayoutEffect(() => {
    live.current = { grid, measure, x, stuck, top, gutter, headRows, frozen };
  });

  useLayoutEffect(() => {
    live.current.measure();
  }, [x, reach.rows, gutter]);
  useEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(() => live.current.measure());
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // The active cell, or the corner that moves, comes into view.
  const corner = selection.to;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const { x: edges, stuck: side, top: over, gutter: num, headRows: held, frozen: stays } = live.current;
    const [w, h] = [el.clientWidth || NO_SIZE.w, el.clientHeight || NO_SIZE.h];
    if (selection.lines !== 'col' && selection.lines !== 'all' && corner.row > held) {
      const y = ROW_H * corner.row;
      if (y < el.scrollTop + over) el.scrollTop = y - over;
      else if (y + ROW_H > el.scrollTop + h) el.scrollTop = y + ROW_H - h;
    }
    if (selection.lines !== 'row' && selection.lines !== 'all' && corner.col > stays) {
      const [from, end] = [num + (edges[corner.col - 1] ?? 0), num + (edges[corner.col] ?? 0)];
      if (from < el.scrollLeft + side) el.scrollLeft = from - side;
      else if (end > el.scrollLeft + w) el.scrollLeft = Math.min(end - w, from - side);
    }
    live.current.measure();
  }, [corner, selection.lines]);

  // The focus comes back from the field, unless the person took it somewhere else.
  const typing = editing !== null;
  const typed = useRef(false);
  useEffect(() => {
    if (typed.current && !typing && (document.activeElement === document.body || document.activeElement === null)) root.current?.focus({ preventScroll: true });
    typed.current = typing;
  }, [typing]);

  // ---------- The pointer ----------

  const cellAt = (clientX: number, clientY: number): At => {
    const el = root.current;
    const box = el?.getBoundingClientRect() ?? { left: 0, top: 0 };
    const { x: edges, gutter: num, headRows: held, frozen: stays } = live.current;
    const px = clientX - box.left - num;
    const py = clientY - box.top - ROW_H;
    const within = px >= 0 && px < (edges[stays] ?? 0) ? px : px + (el?.scrollLeft ?? 0);
    const row = Math.floor((py >= 0 && py < held * ROW_H ? py : py + (el?.scrollTop ?? 0)) / ROW_H) + 1;
    return { row: between(1, row, live.current.grid.reach.rows), col: columnAt(edges, within) };
  };

  const endDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => endDrag.current?.(), []);

  /** Follows the pointer until it lets go; near an edge the sheet scrolls along. Escape puts everything back. */
  const follow = (e: ReactPointerEvent, start: Drag, moved: (at: At, x: number) => Drag, drop: (last: Drag) => void) => {
    endDrag.current?.();
    let last = start;
    let point = { x: e.clientX, y: e.clientY };
    let frame = 0;
    const show = () => {
      last = moved(cellAt(point.x, point.y), point.x);
      setDrag(last);
    };
    const scroll = () => {
      const el = root.current;
      const box = el?.getBoundingClientRect();
      if (el && box && start.kind !== 'size') {
        const pull = (at: number, from: number, to: number) => (at < from + EDGE ? at - from - EDGE : at > to - EDGE ? at - to + EDGE : 0);
        const [dx, dy] = [pull(point.x, box.left + live.current.gutter, box.right), pull(point.y, box.top + ROW_H, box.bottom)];
        const was = [el.scrollLeft, el.scrollTop];
        if (!('axis' in start) || start.axis === 'col') el.scrollLeft += between(-SPEED, dx, SPEED);
        if (!('axis' in start) || start.axis === 'row') el.scrollTop += between(-SPEED, dy, SPEED);
        if (was[0] !== el.scrollLeft || was[1] !== el.scrollTop) show();
      }
      frame = requestAnimationFrame(scroll);
    };
    const onMove = (m: PointerEvent) => {
      point = { x: m.clientX, y: m.clientY };
      if (frame === 0) frame = requestAnimationFrame(scroll);
      show();
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stop);
      cancelAnimationFrame(frame);
      release();
      endDrag.current = null;
      setDrag(null);
    };
    const onUp = () => {
      stop();
      drop(last);
    };
    const release = holdEscape('drag', stop);
    endDrag.current = stop;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', stop);
    setDrag(start);
  };

  /** A formula that is being typed takes the cell that is pressed, and the range that is dragged over. */
  const pointed = useRef<{ text: string; head: string } | null>(null);
  const pointAt = (e: ReactPointerEvent): boolean => {
    const field = document.activeElement;
    if (!editing?.text.startsWith('=') || !(field instanceof HTMLTextAreaElement) || field.dataset.sheetEditor === undefined) return false;
    const head = pointed.current?.text === editing.text ? pointed.current.head : editing.text.slice(0, field.selectionStart);
    const tail = pointed.current?.text === editing.text ? '' : editing.text.slice(field.selectionStart);
    if (!TAKES_CELL.test(head)) return false;
    e.preventDefault();
    const from = cellAt(e.clientX, e.clientY);
    const take = (to: At): Drag => {
      const text = `${head}${areaName(areaOf({ at: from, to }, reach))}${tail}`;
      pointed.current = tail === '' ? { text, head } : null;
      live.current.grid.type(text);
      return { kind: 'select' };
    };
    follow(e, take(from), take, () => undefined);
    return true;
  };

  const touch = useRef(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const on = e.target as HTMLElement;
    touch.current = e.pointerType === 'touch';
    if (e.button !== 0 || on.closest('[data-sheet-editor], button')) return;
    const grip = on.closest<HTMLElement>('[data-grip]');
    if (editing && !grip && pointAt(e)) return;
    if (editing) grid.commit('stay');
    // A finger scrolls the sheet; a tap chooses (onClick). The two handles are made to be pulled.
    if (touch.current && !grip && !on.closest('[data-fill]')) return;
    e.preventDefault();
    root.current?.focus({ preventScroll: true });
    if (grip) {
      const col = Number(grip.dataset.grip);
      const start = e.clientX;
      const was = (x[col] ?? 0) - (x[col - 1] ?? 0);
      const size = (now: number): Drag => ({ kind: 'size', col, px: between(COL_W_MIN, Math.round(was + now - start), COL_W_MAX) });
      if (grid.readOnly) return;
      return follow(e, size(start), (_, now) => size(now), (last) => last.kind === 'size' && last.px !== was && live.current.grid.width(chosenWith(col), last.px));
    }
    if (on.closest('[data-fill]')) {
      const from = area;
      return follow(e, { kind: 'fill', to: from }, (at) => ({ kind: 'fill', to: fillArea(from, at) }), (last) => last.kind === 'fill' && live.current.grid.fill(last.to));
    }
    const line = headerOf(on);
    if (line) return onHeader(e, line);
    const at = cellAt(e.clientX, e.clientY);
    const from = e.shiftKey ? selection.at : at;
    grid.select({ at: from, to: at });
    follow(
      e,
      { kind: 'select' },
      (to) => {
        const { at: a, to: b } = live.current.grid.selection;
        if (a.row !== from.row || a.col !== from.col || b.row !== to.row || b.col !== to.col) live.current.grid.select({ at: from, to });
        return { kind: 'select' };
      },
      () => undefined,
    );
  };

  /** Pressed on a line that is chosen already, a drag moves it; on any other it chooses. */
  const onHeader = (e: ReactPointerEvent, { axis, n }: Line) => {
    if (axis === 'all') return grid.select({ at: { row: 1, col: 1 }, to: { row: reach.rows, col: reach.cols }, lines: 'all' });
    const [first, end] = axis === 'row' ? [area.top, area.bottom] : [area.left, area.right];
    if (selection.lines === axis && n >= first && n <= end && !e.shiftKey && !grid.readOnly) {
      const count = end - first + 1;
      const start = [e.clientX, e.clientY] as const;
      const at = (now: At, px: number): Drag => {
        const line = axis === 'row' ? now.row : now.col;
        const { x: edges, gutter: num } = live.current;
        // The near half of a line drops in front of it, the far half behind it.
        const past = axis === 'col' && px - (root.current?.getBoundingClientRect().left ?? 0) - num + (root.current?.scrollLeft ?? 0) > ((edges[line - 1] ?? 0) + (edges[line] ?? 0)) / 2;
        return { kind: 'move', axis, from: first, count, to: landing(first, count, axis === 'row' && line > end ? line + 1 : line + (past ? 1 : 0)) };
      };
      let moved = false;
      const watch = (now: At, px: number): Drag => {
        moved ||= Math.abs(px - start[0]) > 3 || (axis === 'row' && (now.row < first || now.row > end));
        return moved ? at(now, px) : { kind: 'lines', axis };
      };
      return follow(e, { kind: 'lines', axis }, watch, (last) => {
        if (last.kind === 'move' && last.to !== null) live.current.grid.move(axis, first, count, last.to);
        else if (!moved) live.current.grid.select(lineOf(axis, n, n));
      });
    }
    const from = e.shiftKey && selection.lines === axis ? selection.at[axis] : n;
    grid.select(lineOf(axis, from, n));
    follow(
      e,
      { kind: 'lines', axis },
      (to) => {
        if (live.current.grid.selection.to[axis] !== to[axis]) live.current.grid.select(lineOf(axis, from, to[axis]));
        return { kind: 'lines', axis };
      },
      () => undefined,
    );
  };

  const onTap = (e: React.MouseEvent) => {
    const on = e.target as HTMLElement;
    if (!touch.current || on.closest('[data-sheet-editor], button, [data-grip], [data-fill]')) return;
    root.current?.focus({ preventScroll: true });
    const line = headerOf(on);
    if (line) return grid.select(line.axis === 'all' ? { at: { row: 1, col: 1 }, to: { row: reach.rows, col: reach.cols }, lines: 'all' } : lineOf(line.axis, line.n, line.n));
    const at = cellAt(e.clientX, e.clientY);
    if (at.row === selection.at.row && at.col === selection.at.col && !editing) grid.begin(null);
    else grid.go(at);
  };

  /** The column, or all the chosen ones when it is one of them. */
  const chosenWith = (col: number): number[] => (wholeCols && col >= area.left && col <= area.right ? Array.from({ length: Math.min(100, area.right - area.left + 1) }, (_, i) => area.left + i) : [col]);
  /** As wide as the longest words on screen in them. */
  const fitWidth = (some: number[]) => {
    const text = some.flatMap((col) => [...(root.current?.querySelectorAll<HTMLElement>(`[role="gridcell"][aria-colindex="${String(col + 1)}"] .sg-text`) ?? [])]);
    const range = document.createRange();
    const wide = text.map((el) => (range.selectNodeContents(el), range.getBoundingClientRect().width));
    grid.width(some, Math.max(COL_W_MIN * 2, Math.ceil(Math.max(0, ...wide)) + 20));
  };

  // ---------- The keyboard ----------

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== root.current || e.defaultPrevented) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const way = ARROWS[e.key];
    const done = () => e.preventDefault();
    const { at, to } = selection;
    const moving = e.shiftKey ? to : at;
    if (e.nativeEvent.isComposing || e.key === 'Process' || e.keyCode === 229) return flushSync(() => grid.begin(''));
    if (way) {
      done();
      if (e.altKey && e.shiftKey) return grid.shift(way);
      if (e.altKey) return;
      if (ctrl) return grid.go(edge(moving, way, reach, (c) => filledAt(grid, c)), e.shiftKey);
      return grid.step(way, e.shiftKey);
    }
    const page = Math.max(1, Math.floor((win.h - top) / ROW_H) - 1);
    switch (e.key) {
      case 'PageDown':
      case 'PageUp':
        done();
        return grid.go({ row: moving.row + (e.key === 'PageUp' ? -page : page), col: moving.col }, e.shiftKey);
      case 'Home':
        done();
        // What is held at the edges is always in view: the start of the rest is where Home goes, and a second one to the very first column.
        return grid.go({ row: ctrl ? headRows + 1 : moving.row, col: ctrl || moving.col > frozen + 1 ? frozen + 1 : 1 }, e.shiftKey);
      case 'End':
        done();
        return grid.go({ row: ctrl ? Math.max(1, reach.usedRows) : moving.row, col: Math.max(1, reach.usedCols) }, e.shiftKey);
      case 'Enter':
        done();
        return grid.step(e.shiftKey ? 'up' : 'down');
      case 'F2':
        done();
        return grid.begin(null);
      case 'Delete':
      case 'Backspace':
        done();
        return grid.clear();
      case 'Escape':
        // Pressed often here, to stop typing or choosing, so it never closes what the sheet is in.
        done();
        e.stopPropagation();
        return grid.go(at);
      case 'ContextMenu':
        done();
        return openMenu();
      case 'F10':
        if (!e.shiftKey) return;
        done();
        return openMenu();
      case ' ':
        if (!ctrl && !e.shiftKey) break;
        done();
        return grid.select(ctrl && e.shiftKey ? { at, to, lines: 'all' } : { at, to, lines: ctrl ? 'col' : 'row' });
    }
    if (ctrl) {
      const key = e.key.toLowerCase();
      const act: Readonly<Record<string, () => void>> = {
        a: () => grid.select({ at, to, lines: 'all' }),
        b: () => grid.format({ bold: !grid.cell(at)?.b }),
        // The first line of the choice goes down, or right, over the rest of it.
        d: () => grid.fill(area, { ...area, bottom: area.top }),
        r: () => grid.fill(area, { ...area, right: area.left }),
      };
      const run = act[key];
      if (!run || e.altKey || e.shiftKey) return;
      done();
      return run();
    }
    // The field is there before the letter is, so the letter goes in it, whatever writes it.
    if (e.key.length === 1 && (!e.altKey || e.getModifierState('AltGraph'))) flushSync(() => grid.begin(''));
  };

  const openMenu = (col = 0) => {
    root.current?.focus({ preventScroll: true });
    const el = root.current?.querySelector(col > 0 ? `[data-col="${String(col)}"]` : `[data-active="true"]`);
    const box = el?.getBoundingClientRect() ?? root.current?.getBoundingClientRect();
    if (box && onFilter) setMenu({ x: box.left, y: box.bottom + 2 });
  };

  // ---------- The page ----------

  const rowOf = (row: number, y: number) => {
    const inside = row >= area.top && row <= area.bottom;
    const active = selection.at.row === row;
    return (
      <SheetRow
        key={row}
        row={row}
        n={store.number(row)}
        store={store}
        stamp={`${store.stamp(row, win.c1, win.c2)} ${frozen > 0 ? store.stamp(row, 1, frozen) : ''} ${active ? store.stamp(row, selection.at.col, selection.at.col) : ''}`}
        id={id}
        y={y}
        x={x}
        gutter={gutter}
        frozen={frozen}
        left={win.c1}
        right={win.c2}
        merges={grid.merges}
        from={inside ? area.left : 0}
        to={inside ? area.right : 0}
        first={row === area.top}
        last={row === area.bottom}
        active={active ? selection.at.col : 0}
        whole={inside && (selection.lines === 'row' || selection.lines === 'all')}
        handle={row === area.bottom && !selection.lines && !grid.readOnly && !grid.filtered && drag?.kind !== 'fill'}
        editor={editing?.at.row === row ? <CellEditor grid={grid} label={cellName({ row: store.number(row) ?? row, col: editing.at.col })} /> : null}
      />
    );
  };
  const rows: number[] = [];
  for (let row = Math.max(headRows + 1, win.r1); row <= Math.min(win.r2, reach.rows); row++) rows.push(row);
  const { row: activeRow } = selection.at;
  if (activeRow > headRows && !rows.includes(activeRow)) rows.push(activeRow);

  const cols: number[] = [];
  for (let col = 1; col <= frozen; col++) cols.push(col);
  for (let col = Math.max(win.c1, frozen + 1); col <= win.c2; col++) if (x[col] !== x[col - 1]) cols.push(col);

  const ghost = drag?.kind === 'fill' ? drag.to : null;
  return (
    <>
      <div
        ref={root}
        role="grid"
        tabIndex={0}
        className="sg"
        aria-label={label}
        aria-rowcount={reach.rows + 1}
        aria-colcount={reach.cols + 1}
        aria-multiselectable="true"
        aria-readonly={grid.readOnly}
        aria-activedescendant={`${id}-${String(selection.at.row)}-${String(selection.at.col)}`}
        data-drag={drag?.kind}
        onScroll={measure}
        onPointerDown={onPointerDown}
        onClick={onTap}
        onDoubleClick={(e) => {
          const on = e.target as HTMLElement;
          const grip = on.closest<HTMLElement>('[data-grip]');
          if (grip) return grid.readOnly ? undefined : fitWidth(chosenWith(Number(grip.dataset.grip)));
          if (!on.closest('button, [data-sheet-editor], [data-fill]') && !headerOf(on)) grid.begin(null);
        }}
        onContextMenu={(e) => {
          const on = e.target as HTMLElement;
          if (!onFilter || on.closest('[data-sheet-editor]')) return;
          e.preventDefault();
          const line = headerOf(on);
          const at = cellAt(e.clientX, e.clientY);
          const chosen = at.row >= area.top && at.row <= area.bottom && at.col >= area.left && at.col <= area.right;
          if (line && line.axis !== 'all' && !(selection.lines === line.axis && chosen)) grid.select(lineOf(line.axis, line.n, line.n));
          else if (!line && !chosen) grid.go(at);
          setMenu({ x: e.clientX, y: e.clientY });
        }}
        onKeyDown={onKeyDown}
        onCopy={(e) => {
          if (e.target !== root.current) return;
          e.preventDefault();
          grid.copy(e.clipboardData, false);
        }}
        onCut={(e) => {
          if (e.target !== root.current) return;
          e.preventDefault();
          grid.copy(e.clipboardData, true);
        }}
        onPaste={(e) => {
          if (e.target !== root.current) return;
          e.preventDefault();
          grid.paste(e.clipboardData.getData('text/plain'));
        }}
      >
        <div role="presentation" className="sg-canvas" style={{ inlineSize: gutter + (x[reach.cols] ?? 0), blockSize: ROW_H * (reach.rows + 1) }}>
          <div role="rowgroup" className="sg-top" style={{ blockSize: top }}>
            <div role="row" aria-rowindex={1} className="sg-row">
              <div role="columnheader" aria-colindex={1} className="sg-corner" data-corner="" data-whole={selection.lines === 'all' || undefined} style={{ inlineSize: gutter }}>
                <span className="sr-only">{t('sheetWhole')}</span>
              </div>
              {cols.map((col) => {
                const on = col >= area.left && col <= area.right;
                const name = colName(col);
                const filtered = filters?.has(col) === true;
                return (
                  <div
                    key={col}
                    role="columnheader"
                    aria-colindex={col + 1}
                    data-col={col}
                    className={col <= frozen ? 'sg-col sg-stay' : 'sg-col'}
                    data-on={on || undefined}
                    data-whole={(on && wholeCols) || undefined}
                    style={{ inlineSize: (x[col] ?? 0) - (x[col - 1] ?? 0), insetInlineStart: gutter + (x[col - 1] ?? 0) }}
                  >
                    {name}
                    {onFilter && (
                      <button
                        type="button"
                        tabIndex={-1}
                        className="sg-col-more"
                        data-filtered={filtered || undefined}
                        aria-label={fillTemplate(t(filtered ? 'sheetColumnFiltered' : 'sheetColumnMore'), { name })}
                        title={fillTemplate(t(filtered ? 'sheetColumnFiltered' : 'sheetColumnMore'), { name })}
                        onClick={() => {
                          if (!(on && wholeCols)) grid.select(lineOf('col', col, col));
                          openMenu(col);
                        }}
                      >
                        <LineIcon name={filtered ? 'filter' : 'down'} size={14} />
                      </button>
                    )}
                    <span className="sg-grip" data-grip={col} aria-hidden="true" />
                  </div>
                );
              })}
            </div>
            {Array.from({ length: headRows }, (_, i) => rowOf(i + 1, ROW_H * (i + 1)))}
          </div>
          <div role="rowgroup" className="sg-body">
            {rows.map((row) => rowOf(row, ROW_H * row))}
          </div>
          {ghost && (
            <div
              className="sg-ghost"
              style={{
                insetBlockStart: ROW_H * ghost.top,
                blockSize: ROW_H * (ghost.bottom - ghost.top + 1),
                insetInlineStart: gutter + (x[ghost.left - 1] ?? 0),
                inlineSize: (x[ghost.right] ?? 0) - (x[ghost.left - 1] ?? 0),
              }}
            />
          )}
          {drag?.kind === 'move' && drag.to !== null && (
            <div className="sg-drop" data-axis={drag.axis} style={drag.axis === 'col' ? { insetInlineStart: gutter + (x[drag.to - 1] ?? 0) } : { insetBlockStart: ROW_H * drag.to }} />
          )}
        </div>
      </div>
      {menu && onFilter && <SheetMenu grid={grid} at={menu} onFilter={onFilter} onFit={fitWidth} onClose={() => setMenu(null)} />}
    </>
  );
}

type Line = { axis: 'row' | 'col'; n: number } | { axis: 'all'; n: 0 };

/** The header a press is on. */
function headerOf(on: HTMLElement): Line | null {
  if (on.closest('[data-corner]')) return { axis: 'all', n: 0 };
  const col = on.closest<HTMLElement>('[data-col]')?.dataset.col;
  if (col !== undefined) return { axis: 'col', n: Number(col) };
  const row = on.closest('[role="rowheader"]')?.closest<HTMLElement>('[data-row]')?.dataset.row;
  return row === undefined ? null : { axis: 'row', n: Number(row) };
}

const lineOf = (axis: 'row' | 'col', from: number, to: number) => (axis === 'row' ? { at: { row: from, col: 1 }, to: { row: to, col: 1 }, lines: axis } : { at: { row: 1, col: from }, to: { row: 1, col: to }, lines: axis });

function filledAt(grid: SheetGridState, at: At): boolean | null {
  const cell = grid.cell(at);
  return cell === undefined ? null : cell !== null && cell.t !== '';
}

/** How many of the first columns fit in this much room. */
function fits(x: readonly number[], cols: number, px: number): number {
  let n = cols;
  while (n > 0 && (x[n] ?? 0) > px) n--;
  return n;
}
