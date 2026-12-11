import type { ThreadSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { translate, type Locale, type MessageKey } from '../i18n';
import { SHORTCUTS, THREAD_KEYS, threadShortcut } from '../keymap/keymap';
import type { Theme } from '../theme';
import type { PaletteCommand } from './CommandPalette';

export interface AppCommandInput {
  locale: Locale;
  theme: Theme;
  /** Rail threads in rail order. Empty without the app bridge. */
  threads: readonly ThreadSummary[];
  /** The chat view is there: new chat and the composer work. */
  canChat: boolean;
  newChat: () => void;
  focusComposer: () => void;
  openThread: (thread: ThreadSummary) => void;
  toggleTheme: () => void;
  setLocale: (locale: Locale) => void;
  stopAll: () => void;
  /** P2-F3: open the memory panel. Without it (no app bridge) the palette has no memory row. */
  openMemory?: () => void;
  /** Opens the usage screen (P1-F3); left out without the app bridge, which the screen reads. */
  openUsage?: () => void;
}

const OTHER: Readonly<Record<Locale, Locale>> = { ar: 'en', en: 'ar' };
const LANGUAGE_NAME: Readonly<Record<Locale, MessageKey>> = { ar: 'languageArabic', en: 'languageEnglish' };

/**
 * What the palette offers (UX-5). Settings has no screen yet, so it has no command. Each row is
 * findable in both languages: the label in the UI language, the other language as `alt`.
 */
export function appCommands(input: AppCommandInput): PaletteCommand[] {
  const { locale } = input;
  const other = OTHER[locale];
  const both = (key: MessageKey) => ({ label: translate(locale, key), alt: [translate(other, key)] });
  const commands: PaletteCommand[] = [];

  if (input.canChat) {
    commands.push(
      {
        id: 'new-chat',
        group: 'actions',
        icon: 'new',
        ...both('chatNew'),
        shortcut: SHORTCUTS.newChat,
        run: input.newChat,
      },
      { id: 'composer', group: 'actions', icon: 'composer', ...both('cmdFocusComposer'), run: input.focusComposer },
    );
  }

  if (input.openMemory) {
    commands.push({
      id: 'memory',
      group: 'actions',
      icon: 'memory',
      label: translate(locale, 'cmdMemory'),
      alt: [translate(other, 'cmdMemory'), translate(locale, 'cmdMemoryAlt'), translate(other, 'cmdMemoryAlt')],
      run: input.openMemory,
    });
  }
  if (input.openUsage) {
    commands.push({ id: 'usage', group: 'actions', icon: 'usage', ...both('cmdUsage'), run: input.openUsage });
  }

  const themeKey: MessageKey = input.theme === 'dark' ? 'cmdThemeLight' : 'cmdThemeDark';
  commands.push({ id: 'theme', group: 'actions', icon: 'theme', ...both(themeKey), run: input.toggleTheme });

  // The target language's name is written in that language in both UIs.
  const target = translate(other, LANGUAGE_NAME[other]);
  const languageLabel = (l: Locale) => fillTemplate(translate(l, 'cmdLanguage'), { language: target });
  commands.push({
    id: 'language',
    group: 'actions',
    icon: 'language',
    label: languageLabel(locale),
    alt: [languageLabel(other), translate(locale, LANGUAGE_NAME[other])],
    run: () => input.setLocale(other),
  });

  commands.push({
    id: 'stop-all',
    group: 'actions',
    icon: 'stop',
    tone: 'ember',
    ...both('stopAll'),
    shortcut: SHORTCUTS.stopAll,
    run: input.stopAll,
  });

  input.threads.slice(0, THREAD_KEYS).forEach((thread, i) => {
    commands.push({
      id: `thread-${thread.id}`,
      group: 'threads',
      icon: 'thread',
      label: thread.title,
      alt: [],
      shortcut: threadShortcut(i),
      run: () => input.openThread(thread),
    });
  });
  return commands;
}
