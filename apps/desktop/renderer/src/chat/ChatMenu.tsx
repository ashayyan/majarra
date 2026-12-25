import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useT } from '../i18n';

export interface ChatMenuItem {
  id: string;
  label: string;
  /** Set for an item that shows or hides a panel: whether that panel is shown now. */
  open?: boolean | undefined;
  icon?: ReactNode;
  /** The page it opens is on show. */
  current?: boolean;
  /** It deletes something: its words are red. */
  bad?: boolean | undefined;
  /** A line stands over it: another kind of thing begins. */
  apart?: boolean;
  run: () => void;
}

interface ChatMenuProps {
  items: readonly ChatMenuItem[];
  /** What the button shows; the header's menu says More. */
  label?: ReactNode;
  /** The button's accessible name and tooltip when it shows a sign, as the composer's "+". */
  name?: string;
  /** The button's look; the menu itself opens from `placement`. */
  className?: string;
  placement?: 'below' | 'above';
  /** What is on show is one of its items. */
  current?: boolean;
}

/**
 * The open chat's one header menu: starting a job, the git copy and a new chat, instead of a row of
 * ghost buttons. Menu button pattern: arrows, Home and End move, Escape closes back to the button.
 */
export function ChatMenu({ items, label, name, className = 'btn', placement = 'below', current = false }: ChatMenuProps) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      listRef.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
      const onDown = (e: PointerEvent) => {
        if (!rootRef.current?.contains(e.target as Node | null)) setOpen(false);
      };
      document.addEventListener('pointerdown', onDown);
      return () => document.removeEventListener('pointerdown', onDown);
    }
    // Focus left with the closed list: back to the button, unless a panel took it.
    if (wasOpen.current) {
      wasOpen.current = false;
      const active = document.activeElement;
      if (active === null || active === document.body) buttonRef.current?.focus();
    }
    return undefined;
  }, [open]);

  if (items.length === 0) return null;

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const entries = [...(listRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
    const at = entries.indexOf(document.activeElement as HTMLElement);
    let to = -1;
    if (e.key === 'ArrowDown') to = (at + 1) % entries.length;
    else if (e.key === 'ArrowUp') to = (at - 1 + entries.length) % entries.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = entries.length - 1;
    else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      buttonRef.current?.focus();
      return;
    } else if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (to < 0) return;
    e.preventDefault();
    entries[to]?.focus();
  };

  return (
    <div ref={rootRef} className="chat-menu" data-placement={placement}>
      <button
        ref={buttonRef}
        id={`${id}-button`}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-label={name}
        title={name}
        aria-expanded={open}
        aria-current={current || undefined}
        aria-controls={open ? `${id}-list` : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {label ?? t('chatMore')}
      </button>
      {open && (
        <div ref={listRef} id={`${id}-list`} role="menu" aria-labelledby={`${id}-button`} className="chat-menu-items" onKeyDown={onKey}>
          {items.map((item) => (
            <Fragment key={item.id}>
              {item.apart && <div role="separator" className="plus-sep" />}
              <button
                type="button"
                role={item.open === undefined ? 'menuitem' : 'menuitemcheckbox'}
                aria-checked={item.open}
                aria-current={item.current ? 'page' : undefined}
                tabIndex={-1}
                className="chat-menu-item"
                data-bad={item.bad || undefined}
                onClick={() => {
                  // Back to the menu's button first, so a dialog the item opens returns the focus there.
                  buttonRef.current?.focus();
                  setOpen(false);
                  item.run();
                }}
              >
                {item.icon}
                {item.label}
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
