import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { LineIcon } from '../icons/LineIcon';
import { useT } from '../i18n';
import { SHORTCUTS } from '../keymap/keymap';
import { useReducedMotion } from '../motion/reducedMotion';
import type { PlanetColor } from '../planets/looks';
import { useHue } from '../planets/useHue';

/** Elements Tab can reach inside the page, in document order. */
const TABBABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]';

/** Whether Tab stops here now: not turned off, not inside a closed fold. */
const reachable = (el: HTMLElement) => el.tabIndex >= 0 && el.closest('details:not([open]) > :not(summary), [hidden]') === null;

export interface SheetFocus {
  sheet: RefObject<HTMLDivElement | null>;
  /** What had focus when the page opened. */
  opener: RefObject<HTMLElement | null>;
  /** Moves focus to the element with this data-focus, once it is on screen. */
  focusOn: (key: string) => void;
  /** Gives focus back: to the opener, or to `home` when the opener left the page (or is about to). */
  giveBack: (openerGone?: boolean) => void;
}

/**
 * Where focus goes in an editor page: the first field as it opens, wherever the last action asked
 * while it is open, and back to what opened it as it closes.
 */
export function useSheetFocus(first: string, home: string): SheetFocus {
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const next = useRef<string | null>(null);
  const [start] = useState(first);
  const [, again] = useReducer((n: number) => n + 1, 0);

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    next.current = start;
  }, [start]);

  useEffect(() => {
    if (!next.current) return;
    const target = sheet.current?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(next.current)}"]`);
    if (!target) return;
    next.current = null;
    target.focus();
  });

  const focusOn = useCallback((key: string) => {
    next.current = key;
    again();
  }, []);
  const giveBack = useCallback(
    (openerGone = false) => {
      const back = !openerGone && opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>(home);
      back?.focus();
    },
    [home],
  );
  return { sheet, opener, focusOn, giveBack };
}

interface EditorSheetProps {
  /** From useSheetFocus. */
  sheet: SheetFocus['sheet'];
  titleId: string;
  title: ReactNode;
  /** A quiet word beside the title, like how many bots there are. */
  aside?: ReactNode;
  /** Names the veil for tests. */
  veilId: string;
  /** The bot whose colour the page wears; null for grey. */
  color: PlanetColor | null;
  className?: string;
  onSave: () => void;
  onClose: () => void;
  /** Escape: true when it only backed out of a question. */
  onBack?: () => boolean;
  children: ReactNode;
  foot: ReactNode;
}

/**
 * The page an editor is written on: bots, rooms and routines share it. A dialog in the middle of
 * the window, the whole window on a narrow one. Tab stays inside, Escape closes, and what is said
 * about saving stays in sight at the foot. Mount it only while it is open.
 */
export function EditorSheet({ sheet, titleId, title, aside, veilId, color, className, onSave, onClose, onBack, children, foot }: EditorSheetProps) {
  const t = useT();
  const still = useReducedMotion();
  const hue = useHue(color);
  const motion = still ? 'still' : 'ease';

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (!onBack?.()) onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const box = sheet.current;
    const stops = Array.from(box?.querySelectorAll<HTMLElement>(TABBABLE) ?? []).filter(reachable);
    const first = stops[0];
    const last = stops.at(-1);
    if (!first || !last) return;
    if (e.shiftKey && (document.activeElement === first || !box?.contains(document.activeElement))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div className="sheet-layer" ref={hue}>
      <div className="sheet-veil" data-testid={veilId} data-motion={motion} onClick={onClose} />
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`sheet editor${className ? ` ${className}` : ''}`}
        data-motion={motion}
        onKeyDown={onKeyDown}
      >
        <header className="editor-head">
          <h2 id={titleId} className="editor-title">
            {title}
          </h2>
          {aside}
          <button
            type="button"
            className="btn btn-icon editor-close"
            aria-label={t('memoryClose')}
            title={t('memoryClose')}
            aria-keyshortcuts={SHORTCUTS.cancelRun.aria}
            onClick={onClose}
          >
            <LineIcon name="close" />
          </button>
        </header>
        <form
          className="editor-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            onSave();
          }}
        >
          <div className="editor-body">{children}</div>
          <footer className="editor-foot">{foot}</footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}

/** One part of the page: its name on the start side, its fields beside it. */
export function EditorPart({ id, title, hint, children }: { id: string; title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="editor-part" aria-labelledby={id}>
      <div className="editor-part-head">
        <h3 id={id}>{title}</h3>
        {hint}
      </div>
      <div className="editor-part-fields">{children}</div>
    </section>
  );
}

/** One of a few answers. The radio is there for the keyboard and for screen readers; the edge shows the pick. */
export function Choice({
  name,
  checked,
  onChange,
  focusKey,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  focusKey?: string;
  children: ReactNode;
}) {
  return (
    <label className="choice">
      <input type="radio" name={name} checked={checked} data-focus={focusKey} onChange={onChange} />
      <span>{children}</span>
    </label>
  );
}

/** An answer that needs a line of explanation: a row with its radio, not a card. */
export function ChoiceRow({
  name,
  checked,
  onChange,
  describedBy,
  tone,
  label,
  hint,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  describedBy?: string | undefined;
  tone?: 'bad';
  label: ReactNode;
  hint: ReactNode;
}) {
  return (
    <label className="choice-row" data-tone={tone}>
      <input type="radio" name={name} checked={checked} onChange={onChange} aria-describedby={describedBy} />
      <span className="choice-row-text">
        <span className="choice-row-label">{label}</span>
        <span className="choice-row-hint">{hint}</span>
      </span>
    </label>
  );
}

/** How much of a field is used. Always there for a screen reader; seen once the end is near. */
export function FieldCount({ id, text, used, max }: { id: string; text: string; used: number; max: number }) {
  return (
    <span id={id} className={used >= max * 0.8 ? 'field-count num-small' : 'sr-only'}>
      {text}
    </span>
  );
}
