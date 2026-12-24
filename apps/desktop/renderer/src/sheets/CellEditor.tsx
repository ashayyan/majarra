import { useRef, type KeyboardEvent } from 'react';
import type { SheetGridState } from './useSheetGrid';

const STEPS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const;

/** What ends typing in a cell or in the formula line, as Excel has it. False: the key is the field's own. */
export function editorKey(e: KeyboardEvent<HTMLTextAreaElement>, grid: SheetGridState): boolean {
  // Enter that picks a word from an input method is not an Enter.
  if (e.nativeEvent.isComposing || e.keyCode === 229) return false;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    grid.cancel();
    return true;
  }
  if (e.key === 'Enter' && !e.altKey) {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) grid.commit('stay', true);
    else grid.commit(e.shiftKey ? 'up' : 'down');
    return true;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    grid.commit(e.shiftKey ? 'left' : 'right');
    return true;
  }
  const way = STEPS[e.key as keyof typeof STEPS];
  if (way && grid.editing?.over && !grid.editing.text.startsWith('=') && !e.shiftKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    grid.commit(way);
    return true;
  }
  return false;
}

/** Alt and Enter start a new line inside the cell. */
export function lineBreak(e: KeyboardEvent<HTMLTextAreaElement>, grid: SheetGridState): void {
  if (e.key !== 'Enter' || !e.altKey) return;
  e.preventDefault();
  const field = e.currentTarget;
  field.setRangeText('\n', field.selectionStart, field.selectionEnd, 'end');
  grid.type(field.value);
}

/** The field a cell turns into while it is typed in. */
export function CellEditor({ grid, label }: { grid: SheetGridState; label: string }) {
  const ended = useRef(false);
  const { editing } = grid;
  if (!editing) return null;
  // The formula line has the caret: the cell shows the same words.
  if (editing.from === 'bar') return <span className="sg-text sg-mirror">{editing.text}</span>;
  return (
    <textarea
      ref={(el) => {
        if (!el || el === document.activeElement) return;
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
      }}
      className="sg-edit"
      data-sheet-editor=""
      rows={1}
      spellCheck={false}
      dir="auto"
      aria-label={label}
      value={editing.text}
      onChange={(e) => grid.type(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'F2') grid.caret();
        lineBreak(e, grid);
        if (editorKey(e, grid)) ended.current = true;
      }}
      onBlur={(e) => {
        // Another window took the focus, or the formula line goes on with the same words.
        if (ended.current || document.activeElement === e.target || (e.relatedTarget instanceof HTMLElement && e.relatedTarget.dataset.sheetEditor !== undefined)) return;
        grid.commit('stay');
      }}
    />
  );
}
