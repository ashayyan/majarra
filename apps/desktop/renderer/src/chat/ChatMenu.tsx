import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useT } from '../i18n';

export interface ChatMenuItem {
  id: string;
  label: string;
  /** Set for an item that shows or hides a panel: whether that panel is shown now. */
  open?: boolean | undefined;
  run: () => void;
}

/**
 * The open chat's one header menu: starting a job, the git copy and a new chat, instead of a row of
 * ghost buttons. Menu button pattern: arrows, Home and End move, Escape closes back to the button.
 */
/** `label`: the button's words; the header's menu says More. */
/** `name`: the button's accessible name and tooltip when its words are a sign, as the composer's "+". */
export function ChatMenu({ items, label, name }: { items: readonly ChatMenuItem[]; label?: string; name?: string }) {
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
    <div ref={rootRef} className="chat-menu">
      <button
        ref={buttonRef}
        id={`${id}-button`}
        type="button"
        className="btn btn-ghost"
        aria-haspopup="menu"
        aria-label={name}
        title={name}
        aria-expanded={open}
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
            <button
              key={item.id}
              type="button"
              role={item.open === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={item.open}
              tabIndex={-1}
              className="chat-menu-item"
              onClick={() => {
                setOpen(false);
                item.run();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
