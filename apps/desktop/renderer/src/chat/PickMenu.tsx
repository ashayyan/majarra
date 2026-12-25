import { Fragment, useEffect, useEffectEvent, useId, useImperativeHandle, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type Ref } from 'react';
import { LineIcon, type LineIconName } from '../icons/LineIcon';

export interface PickOption<V> {
  value: V;
  label: string;
  /** The heading it stands under; the options of one heading follow each other. */
  group?: string;
}

/** What else on screen can do with the menu. */
export interface PickHandle {
  open: () => void;
  /** For an item that leaves the menu: the focus is back on the chip. */
  close: () => void;
}

interface PickMenuProps<V> {
  ref?: Ref<PickHandle> | undefined;
  /** What is picked here ("When to ask"): the menu's heading, and the start of the button's name. */
  name: string;
  /** What is in force: the button's words. */
  current: string;
  /** The button's words where they say more than `current`. They hold it, and `name` too. */
  words?: string | undefined;
  /** What is in force, among the options; undefined when it is none of them. */
  value: V | undefined;
  options: readonly PickOption<V>[];
  onPick: (value: V) => void;
  icon?: LineIconName | undefined;
  /** The side the menu opens from. */
  align?: 'start' | 'end';
  /** A line under the options. */
  note?: ReactNode;
  /** More of the menu's items, after the options. */
  more?: ReactNode;
  /** Something to fill in, in place of the menu; Escape goes back to the menu. */
  panel?: { show: ReactNode; onBack: () => void } | undefined;
  onOpen?: (() => void) | undefined;
  /**
   * An option that asks once more before it applies: what is said, and the two answers. Nothing changes
   * until the person presses `yes`.
   */
  ask?: { value: V; title: string; body: string; yes: string; no: string } | undefined;
}

/**
 * One choice in the composer's row: a chip that says what is in force and opens the others over it.
 * Menu button pattern with radio items: arrows, Home and End move, Enter or Space picks, Escape and
 * Tab close. The focus goes back to the chip.
 */
export function PickMenu<V extends string | null>({ ref, name, current, words, value, options, onPick, icon, align = 'start', note, more, panel, onOpen, ask }: PickMenuProps<V>) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const yesRef = useRef<HTMLButtonElement>(null);

  const filling = panel !== undefined;
  const shut = () => {
    setOpen(false);
    setAsking(false);
    panel?.onBack();
  };
  const show = () => {
    onOpen?.();
    setOpen(true);
  };

  const items = () => [...(popRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];

  const outside = useEffectEvent(shut);
  useEffect(() => {
    if (!open) return undefined;
    if (asking) yesRef.current?.focus();
    // What is filled in takes the focus itself.
    else if (!filling) (popRef.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? items()[0])?.focus();
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node | null)) outside();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open, asking, filling]);

  const close = () => {
    shut();
    buttonRef.current?.focus();
  };
  useImperativeHandle(ref, () => ({ open: show, close }));
  const pick = (v: V) => {
    if (ask && v === ask.value && value !== v) return setAsking(true);
    close();
    if (v !== value) onPick(v);
  };

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      // Only the menu closes: Escape in a chat also stops a reply.
      e.preventDefault();
      e.stopPropagation();
      if (asking) setAsking(false);
      else if (panel) panel.onBack();
      else close();
      return;
    }
    if (asking || filling) return;
    if (e.key === 'Tab') return shut();
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    // Items beside each other are walked sideways too.
    const beside = document.activeElement?.closest('[data-beside]') !== null;
    const to =
      e.key === 'ArrowDown' || (beside && e.key === 'ArrowRight') ? (at + 1) % all.length
      : e.key === 'ArrowUp' || (beside && e.key === 'ArrowLeft') ? (at - 1 + all.length) % all.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? all.length - 1
      : -1;
    if (to < 0) return;
    e.preventDefault();
    all[to]?.focus();
  };

  return (
    <span ref={rootRef} className="pick" data-align={align}>
      <button
        ref={buttonRef}
        type="button"
        className="chip pick-button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-label={words ?? `${name}: ${current}`}
        title={words ?? `${name}: ${current}`}
        onClick={() => (open ? shut() : show())}
        onKeyDown={(e) => {
          if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
          e.preventDefault();
          show();
        }}
      >
        {icon && <LineIcon name={icon} size={16} />}
        <span className="pick-words">{words ?? current}</span>
      </button>
      {open && (
        <div ref={popRef} className="menu pick-pop" onKeyDown={onKey}>
          {asking && ask ? (
            <div role="group" aria-labelledby={`${id}-ask`} aria-describedby={`${id}-body`} className="pick-ask">
              <p id={`${id}-ask`} className="pick-ask-title">
                {ask.title}
              </p>
              <p id={`${id}-body`} className="pick-ask-body">
                {ask.body}
              </p>
              <div className="pick-ask-answers">
                <button type="button" className="btn btn-small" onClick={() => setAsking(false)}>
                  {ask.no}
                </button>
                <button
                  type="button"
                  ref={yesRef}
                  className="btn btn-bad-fill btn-small"
                  onClick={() => {
                    close();
                    onPick(ask.value);
                  }}
                >
                  {ask.yes}
                </button>
              </div>
            </div>
          ) : panel ? (
            panel.show
          ) : (
            <>
              <p id={`${id}-name`} className="pick-title">
                {name}
              </p>
              <div id={`${id}-list`} role="menu" aria-labelledby={`${id}-name`} aria-describedby={note ? `${id}-note` : undefined}>
                {options.map((o, i) => (
                  <Fragment key={o.value ?? ''}>
                    {o.group !== undefined && o.group !== options[i - 1]?.group && (
                      <div role="presentation" className="pick-group">
                        {o.group}
                      </div>
                    )}
                    <button type="button" role="menuitemradio" aria-checked={o.value === value} tabIndex={-1} className="row" onClick={() => pick(o.value)}>
                      {o.label}
                      {o.value === value && <LineIcon name="check" size={16} className="row-end pick-on" />}
                    </button>
                  </Fragment>
                ))}
                {more}
              </div>
              {note && (
                <div id={`${id}-note`} className="pick-note">
                  {note}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </span>
  );
}
