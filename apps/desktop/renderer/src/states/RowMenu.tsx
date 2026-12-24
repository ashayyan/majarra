import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { entries, menuKey } from './menuKeys';

export interface RowMenuItem {
  id: string;
  label: string;
  icon?: LineIconName;
  /** It deletes something: its words are red, and the row asks once more before it happens. */
  bad?: boolean;
  disabled?: boolean;
  run: () => void;
}

interface RowMenuProps {
  /** The button's name and tooltip: "More for Notion". */
  label: string;
  items: readonly RowMenuItem[];
  /** Written as data-row-menu, so a screen can put the focus back on this row's button. */
  mark?: string;
}

/** The nearest box that scrolls the row, else the window: the menu opens upward when it would be cut below. */
function roomBelow(node: HTMLElement): { top: number; bottom: number } {
  for (let up = node.parentElement; up; up = up.parentElement) {
    const flow = getComputedStyle(up).overflowY;
    if (flow === 'auto' || flow === 'scroll' || flow === 'hidden') {
      const box = up.getBoundingClientRect();
      return { top: Math.max(0, box.top), bottom: Math.min(window.innerHeight, box.bottom) };
    }
  }
  return { top: 0, bottom: window.innerHeight };
}

/**
 * What else a row can do, behind one quiet button, so the row itself shows at most one action.
 * Menu button pattern: Down opens it, arrows, Home and End move, Escape and Tab close it, and a
 * press outside closes it. The focus goes back to the button before the item runs, so whatever the
 * item opens can take it from there.
 */
export function RowMenu({ label, items, mark }: RowMenuProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const list = listRef.current;
    const button = buttonRef.current;
    if (!open || !list || !button) return;
    const room = roomBelow(button);
    const at = button.getBoundingClientRect();
    const tall = list.offsetHeight + 8;
    setUp(at.bottom + tall > room.bottom && at.top - room.top > room.bottom - at.bottom);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    entries(listRef.current)[0]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node | null)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  if (items.length === 0) return null;

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <span ref={rootRef} className="row-menu" data-open={open || undefined}>
      <button
        ref={buttonRef}
        type="button"
        id={`${id}-button`}
        className="btn btn-icon"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        data-row-menu={mark}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <LineIcon name="more" />
      </button>
      {open && (
        <div ref={listRef} id={`${id}-list`} role="menu" aria-labelledby={`${id}-button`} className="menu row-menu-list" data-up={up || undefined} onKeyDown={(e) => menuKey(e, close, () => setOpen(false))}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className="row"
              tabIndex={-1}
              data-bad={item.bad || undefined}
              data-item={item.id}
              disabled={item.disabled}
              onClick={() => {
                close();
                item.run();
              }}
            >
              {item.icon && <LineIcon name={item.icon} />}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
