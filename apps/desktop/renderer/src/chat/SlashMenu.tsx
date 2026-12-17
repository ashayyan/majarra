import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { filterSlash, slashQuery, type SlashCommand } from './slash';

/**
 * Composer audit: the list of slash commands that opens when the box holds `/` and the word being
 * typed. The WAI-ARIA combobox pattern on the textarea, like the @mention list: focus stays in the
 * box, aria-activedescendant marks the option. Arrows move (wrapping), Enter runs the marked
 * command, Tab completes its name (and a space when it takes words), Escape shuts the list until
 * the box changes. Keys are never taken while an IME composes.
 */
export interface SlashMenu {
  boxProps: {
    role?: 'combobox';
    'aria-autocomplete'?: 'list';
    'aria-expanded'?: boolean;
    'aria-controls'?: string;
    'aria-activedescendant'?: string;
  };
  /** Call from the textarea's onKeyDown first; true when the key was used here. */
  onKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => boolean;
  list: ReactNode;
}

export function useSlashMenu({
  draft,
  setDraft,
  commands,
  hidden,
  onRun,
  boxRef,
}: {
  draft: string;
  setDraft: (text: string) => void;
  /** The commands this chat offers. */
  commands: readonly SlashCommand[];
  /** Another picker covers this place (the /model picker). */
  hidden: boolean;
  onRun: (command: SlashCommand) => void;
  boxRef: RefObject<HTMLTextAreaElement | null>;
}): SlashMenu {
  const t = useT();
  const listId = useId();
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const query = slashQuery(draft);
  const open = !hidden && query !== null && dismissed !== draft && commands.length > 0;
  const options = open ? filterSlash(query, commands) : [];
  const current = options.length > 0 ? Math.min(active, options.length - 1) : -1;
  const optionId = (i: number) => `${listId}-opt-${i}`;

  const complete = (command: SlashCommand) => {
    setDraft(`/${command.name}${command.arg ? ' ' : ''}`);
    setActive(0);
    boxRef.current?.focus();
  };

  const run = (command: SlashCommand) => {
    setActive(0);
    boxRef.current?.focus();
    onRun(command);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open || e.nativeEvent.isComposing || e.keyCode === 229) return false;
    if (e.key === 'Escape') {
      e.preventDefault();
      // The app keymap must not take it too (Esc there stops a reply).
      e.stopPropagation();
      setDismissed(draft);
      return true;
    }
    if (options.length === 0) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const by = e.key === 'ArrowDown' ? 1 : -1;
      setActive((current + by + options.length) % options.length);
      return true;
    }
    const command = options[current];
    if (!command) return false;
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      complete(command);
      return true;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      run(command);
      return true;
    }
    return false;
  };

  const boxProps: SlashMenu['boxProps'] = open
    ? {
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-expanded': true,
        'aria-controls': listId,
        ...(current >= 0 ? { 'aria-activedescendant': optionId(current) } : {}),
      }
    : {};

  const list = open ? (
    <div className="slash-pop" data-testid="slash-menu">
      <ul id={listId} role="listbox" aria-label={t('slashListLabel')} className="mention-list slash-list">
        {options.map((c, i) => (
          <li
            key={c.name}
            id={optionId(i)}
            role="option"
            aria-selected={i === current}
            className="mention-option slash-option"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run(c)}
            onMouseMove={() => i !== current && setActive(i)}
          >
            <span className="slash-name" dir="ltr">
              /{c.name}
              {c.arg && <span className="muted"> {t(c.arg)}</span>}
            </span>
            <span className="muted small slash-label">{t(c.label)}</span>
          </li>
        ))}
      </ul>
      {options.length === 0 && (
        <p className="mention-none" aria-hidden="true">
          {t('slashNone')}
        </p>
      )}
      <p role="status" className="sr-only">
        {options.length > 0 ? fillTemplate(t('slashCount'), { count: String(options.length) }) : t('slashNone')}
      </p>
    </div>
  ) : null;

  return { boxProps, onKeyDown, list };
}
