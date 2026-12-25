import { useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { Keys } from '../palette/CommandPalette';
import { keepTab } from '../states/keepTab';
import { isSheetToggle, SHEET, SHORTCUTS } from './keymap';
import { useShortcuts } from './overrides';
import { SLASH_COMMANDS } from '../chat/slash';
import { CloseButton } from '../states/CloseButton';

/**
 * P7-F3: the keyboard shortcuts sheet (Ctrl+/). A modal dialog that only reads: one list per group,
 * each row the action and its key caps. It remembers
 * what had focus when it mounted and gives focus back on close. Esc or Ctrl+/ closes it. The lists
 * are a tab stop of their own, so the arrow and page keys scroll them in a short window.
 */
export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { own, now } = useShortcuts();
  const titleId = useId();
  const root = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
  }, []);

  const close = () => {
    opener.current?.focus();
    onClose();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape' || isSheetToggle(e.nativeEvent, own)) {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab' && !e.ctrlKey) {
      keepTab(e, root.current);
    } else {
      return;
    }
    // Handled here: the app keymap must not see it too (Esc would cancel a run).
    e.stopPropagation();
  };

  return createPortal(
    <div className="palette-layer">
      <div className="palette-backdrop" onClick={close} />
      <div ref={root} role="dialog" aria-modal="true" aria-labelledby={titleId} className="palette shortcuts" onKeyDown={onKeyDown}>
        <div className="palette-panel shortcuts-panel">
          <div className="shortcuts-head">
            <h2 id={titleId} className="shortcuts-title">
              {t('shortcutsTitle')}
            </h2>
            <CloseButton ref={closeRef} onClose={close} />
          </div>
          <div className="shortcuts-body" role="region" aria-labelledby={titleId} tabIndex={0}>
            {SHEET.map((group) => (
              <section key={group.title} className="shortcuts-group">
                <h3 className="shortcuts-group-title" aria-hidden="true">
                  {t(group.title)}
                </h3>
                <ul aria-label={t(group.title)} className="shortcuts-list">
                  {group.rows.map((row) => {
                    const shortcut = row.id in SHORTCUTS ? now[row.id as keyof typeof SHORTCUTS] : row.shortcut;
                    return (
                      <li key={row.id} className="shortcuts-row" aria-keyshortcuts={shortcut.aria}>
                        <span className="shortcuts-label">{t(row.label)}</span>
                        <Keys keys={shortcut.keys} />
                        {row.id === 'stopAll' && own.stopAll && <Keys keys={own.stopAll.keys} />}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            {/* Composer audit: the slash commands, which /help opens this sheet for. */}
            <section className="shortcuts-group">
              <h3 className="shortcuts-group-title" aria-hidden="true">
                {t('slashSheetTitle')}
              </h3>
              <ul aria-label={t('slashSheetTitle')} className="shortcuts-list">
                {SLASH_COMMANDS.map((c) => (
                  <li key={c.name} className="shortcuts-row">
                    <span className="shortcuts-label">{t(c.label)}</span>
                    <code className="shortcuts-slash">
                      /{c.name}
                    </code>
                  </li>
                ))}
              </ul>
            </section>
          </div>
          <footer className="shortcuts-foot">
            <p>{t('shortcutsSafe')}</p>
            <p>{t('shortcutsLayout')}</p>
          </footer>
        </div>
      </div>
    </div>,
    document.body,
  );
}
