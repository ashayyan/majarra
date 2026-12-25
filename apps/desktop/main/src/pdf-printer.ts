import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Documents printed to PDF with Chromium (webContents.printToPDF), so a PDF a bot writes shows
 * Arabic and other scripts, laid out right to left where they should be. The page is plain HTML
 * Majarra built from the document's words. It is printed in a hidden window with JavaScript off,
 * in its own in-memory session that loads nothing but that one page, with the pictures written into
 * it, and allows no permission.
 * One document prints at a time, and a print that hangs is given up after a deadline.
 */

/** The slice of Electron the printer needs, so it can be tested without Electron. */
export interface PrintSession {
  setPermissionRequestHandler(handler: (wc: unknown, permission: string, callback: (granted: boolean) => void) => void): void;
  setPermissionCheckHandler(handler: () => boolean): void;
  webRequest: {
    onBeforeRequest(filter: { urls: string[] }, listener: (details: { url: string }, callback: (response: { cancel: boolean }) => void) => void): void;
  };
}

export interface PrintWindow {
  loadURL(url: string): Promise<void>;
  isDestroyed(): boolean;
  destroy(): void;
  webContents: {
    printToPDF(options: Record<string, unknown>): Promise<Uint8Array>;
    setWindowOpenHandler(handler: () => { action: 'deny' }): void;
    on(event: 'will-navigate' | 'will-redirect', listener: (event: { preventDefault(): void }) => void): void;
  };
}

export interface PdfPrinterDeps {
  readonly session: PrintSession;
  readonly newWindow: (options: Record<string, unknown>) => PrintWindow;
  /** Folder for the page while it prints; a fresh folder under it is removed after each print. */
  readonly tempDir?: string;
  readonly timeoutMs?: number;
}

/** Partition for printing only: no "persist:" prefix, so nothing it holds reaches the disk. */
export const PRINT_PARTITION = 'majarra-print';
export const PRINT_TIMEOUT_MS = 60_000;

export const PRINT_WINDOW_OPTIONS = (session: PrintSession): Record<string, unknown> => ({
  show: false,
  width: 800,
  height: 1100,
  webPreferences: {
    session,
    javascript: false,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: true,
    images: true,
    webgl: false,
    spellcheck: false,
    navigateOnDragDrop: false,
    disableDialogs: true,
  },
});

export const PRINT_OPTIONS = {
  pageSize: 'A4',
  printBackground: false,
  preferCSSPageSize: true,
  generateTaggedPDF: true,
  generateDocumentOutline: true,
} as const;

/** Locks the print session down: the page being printed, and pictures inside it, are all it may load. */
export function lockPrintSession(session: PrintSession, allowed: () => string | null): void {
  session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
  session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => callback({ cancel: details.url !== allowed() && !details.url.startsWith('data:image/') }));
}

/**
 * A printer for DocumentTools: HTML in, PDF bytes out, one at a time. A print whose call was
 * stopped while it waited is skipped, and one stopped while printing ends with its window.
 */
export function createPdfPrinter(deps: PdfPrinterDeps): (html: string, signal?: AbortSignal) => Promise<Uint8Array> {
  let current: string | null = null;
  lockPrintSession(deps.session, () => current);
  let queue: Promise<unknown> = Promise.resolve();
  const timeoutMs = deps.timeoutMs ?? PRINT_TIMEOUT_MS;

  const printOne = async (html: string, signal?: AbortSignal): Promise<Uint8Array> => {
    const stopped = (): never => {
      throw new Error('The print was stopped');
    };
    if (signal?.aborted) stopped();
    // Heard from here on, so a stop while the file is staged still ends the print.
    let onAbort: (() => void) | undefined;
    const stop = new Promise<never>((_, reject) => {
      onAbort = () => reject(new Error('The print was stopped'));
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    stop.catch(() => undefined);
    const dir = await mkdtemp(path.join(deps.tempDir ?? tmpdir(), 'majarra-print-'));
    let win: PrintWindow | undefined;
    let timer: NodeJS.Timeout | undefined;
    try {
      const file = path.join(dir, 'document.html');
      await writeFile(file, html, 'utf8');
      if (signal?.aborted) stopped();
      const w = deps.newWindow(PRINT_WINDOW_OPTIONS(deps.session));
      win = w;
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      w.webContents.on('will-navigate', (event) => event.preventDefault());
      w.webContents.on('will-redirect', (event) => event.preventDefault());
      current = pathToFileURL(file).href;
      const work = (async () => {
        await w.loadURL(current ?? '');
        return w.webContents.printToPDF({ ...PRINT_OPTIONS });
      })();
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('The PDF took too long to print')), timeoutMs);
      });
      // Ended by the deadline or a stop: the window goes below, and its print's failure is expected.
      work.catch(() => undefined);
      return await Promise.race([work, deadline, stop]);
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
      clearTimeout(timer);
      current = null;
      if (win && !win.isDestroyed()) win.destroy();
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  return (html, signal) => {
    const next = queue.then(() => printOne(html, signal));
    queue = next.catch(() => undefined);
    return next;
  };
}
