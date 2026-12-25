import type { BrowserWindowConstructorOptions, MessageBoxOptions } from 'electron';
import { safetyCopyWords } from '@majarra/core';
import { LOOK } from './look.js';
import { STARTUP_STRINGS as WORDS } from './startup-strings.js';
import type { StartQuestions } from './store-start.js';

/** From this size on a copy takes long enough to be told about; a smaller one is there in a second or two. */
export const COPY_WINDOW_FROM_BYTES = 100_000_000;

/** The small window while a large database is copied. Main moves its bar; the page has no script. */
export const COPY_WINDOW_HTML =
  `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><title>${WORDS.title}</title>` +
  `<meta http-equiv="content-security-policy" content="default-src 'none'; style-src 'unsafe-inline'">` +
  `<style>html,body{margin:0;height:100%;background:${LOOK.bg};color:${LOOK.ink};font:15px/22px "Segoe UI",system-ui,sans-serif}` +
  `main{display:flex;flex-direction:column;justify-content:center;gap:16px;height:100%;padding:0 24px;box-sizing:border-box}p{margin:0}` +
  `progress{appearance:none;width:100%;height:6px}progress::-webkit-progress-bar{background:${LOOK.raise};border-radius:3px}` +
  `progress::-webkit-progress-value{background:${LOOK.sun};border-radius:3px}</style></head>` +
  `<body><main><p id="what">${WORDS.copying}</p><progress max="1" value="0" aria-labelledby="what"></progress></main></body></html>`;

/** Not closable: closing it would not stop the copy, and the app opens right after. */
export const COPY_WINDOW_OPTIONS: BrowserWindowConstructorOptions = Object.freeze({
  width: 460,
  height: 170,
  useContentSize: true,
  resizable: false,
  maximizable: false,
  fullscreenable: false,
  closable: false,
  autoHideMenuBar: true,
  backgroundColor: LOOK.bg,
  title: WORDS.title,
  webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
});

export interface CopyWindow {
  setPart(part: number): void;
  close(): void;
}

export interface StartQuestionDeps {
  /** The app's data folder, shown to the person and never logged. */
  readonly folder: string;
  readonly showMessageBox: (options: MessageBoxOptions) => Promise<{ readonly response: number }>;
  readonly openWindow: () => CopyWindow;
}

/** `startStore`'s questions as the system's own dialogs, since there is no window yet. */
export function createStartQuestions({ folder, showMessageBox, openWindow }: StartQuestionDeps): StartQuestions {
  let win: CopyWindow | null = null;
  const closeWindow = (): void => {
    win?.close();
    win = null;
  };
  const box = async (options: Pick<MessageBoxOptions, 'message' | 'detail' | 'buttons' | 'defaultId' | 'cancelId'>, type: MessageBoxOptions['type'] = 'warning') => {
    closeWindow();
    return (await showMessageBox({ type, title: WORDS.title, noLink: true, buttons: [WORDS.ok], ...options })).response;
  };
  const withFolder = (text: string): string => text.replace('{folder}', () => folder);

  return {
    async copyFailed(failure) {
      const answer = await box({
        message: safetyCopyWords(failure),
        detail: withFolder(failure.why === 'disk_full' ? WORDS.copyFailedHint : WORDS.copyFailedOther),
        buttons: [WORDS.quit, WORDS.copySkip],
        defaultId: 0,
        cancelId: 0,
      });
      return answer === 1 ? 'go_on' : 'quit';
    },
    async tooNew(copy) {
      if (copy === null) {
        await box({ message: WORDS.tooNewNoCopy, buttons: [WORDS.quit] });
        return 'quit';
      }
      const date = new Intl.DateTimeFormat('en', { dateStyle: 'long', timeStyle: 'short' }).format(copy.at);
      const answer = await box({ message: WORDS.tooNewCopy.replace('{date}', date), buttons: [WORDS.openCopy, WORDS.quit], defaultId: 0, cancelId: 1 });
      return answer === 0 ? 'open' : 'quit';
    },
    copyNotOpened: async (damaged) => void (await box({ message: damaged ? WORDS.copyDamaged : WORDS.copyHeld })),
    failed: async () => void (await box({ message: WORDS.databaseFailed, detail: withFolder(WORDS.databaseWhere) }, 'error')),
    paused: async () => void (await box({ message: WORDS.paused }, 'info')),
    copying(part, bytes) {
      if (part === null) return closeWindow();
      if (bytes < COPY_WINDOW_FROM_BYTES) return;
      win ??= openWindow();
      win.setPart(part);
    },
  };
}
