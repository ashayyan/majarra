import { useEffect, useRef, type KeyboardEvent } from 'react';
import { LineIcon, type LineIconName } from '../icons/LineIcon';

export interface MenuEntry {
  id: string;
  label: string;
  /** The label is a name the person gave: shown as is, in its own direction. */
  own?: boolean;
  icon: LineIconName;
  /** On or off: the item switches it. */
  checked?: boolean;
  /** The pointer or the focus is on this item (true), or left it (false). */
  onPoint?: (on: boolean) => void;
  run: () => void;
}

/**
 * The items of a menu that has just opened: the focus goes to the first one; arrows, Home and End
 * move, Escape and Tab close it, and so does a press anywhere but in it or on what opened it.
 */
export function MenuList({ labelledBy, items, opener, onClose }: { labelledBy: string; items: readonly MenuEntry[]; opener: () => HTMLElement | null; onClose: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  const entries = () => [...(list.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
  const latest = useRef({ opener, onClose });
  useEffect(() => {
    latest.current = { opener, onClose };
  });

  useEffect(() => {
    entries()[0]?.focus();
    const onDown = (e: PointerEvent) => {
      const at = e.target as Node | null;
      if (!list.current?.contains(at) && !latest.current.opener()?.contains(at)) latest.current.onClose();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    const all = entries();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      all[to]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      opener()?.focus();
      onClose();
    } else if (e.key === 'Tab') onClose();
  };

  return (
    <div ref={list} role="menu" aria-labelledby={labelledBy} className="galaxy-menu-items" onKeyDown={onKeyDown}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
          aria-checked={item.checked}
          tabIndex={-1}
          className="row"
          data-item={item.id}
          onFocus={() => item.onPoint?.(true)}
          onBlur={() => item.onPoint?.(false)}
          onPointerEnter={() => item.onPoint?.(true)}
          onPointerLeave={() => item.onPoint?.(false)}
          onClick={() => {
            // The focus goes back first, so whatever the item opens can take it from there.
            opener()?.focus();
            onClose();
            item.run();
          }}
        >
          <LineIcon name={item.icon} />
          {item.own ? (
            <bdi className="galaxy-menu-own">{item.label}</bdi>
          ) : (
            <span>{item.label}</span>
          )}
          {item.checked && <LineIcon name="check" className="row-end" />}
        </button>
      ))}
    </div>
  );
}
