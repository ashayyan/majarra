import { app, BrowserWindow, dialog, ipcMain, protocol, session, type IpcMainInvokeEvent } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createDefaultHandlers } from './handlers.js';
import { createIpcDispatcher, registerIpcHandlers } from './ipc-router.js';
import {
  LOAD_ERROR_URL,
  createLoadFailureHandler,
  isLoadErrorUrl,
  loadErrorResponse,
  rendererEntryExists,
} from './load-failure.js';
import { createFileLogger, type Logger } from './log.js';
import { contentTypeFor, resolveAssetPath } from './protocol.js';
import {
  APP_ORIGIN,
  APP_SCHEME,
  CONTENT_SECURITY_POLICY,
  buildWindowOptions,
  isAllowedNavigation,
} from './security.js';

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

function rendererDir(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'renderer')
    : path.resolve(app.getAppPath(), '..', 'renderer', 'dist');
}

function serveRenderer(root: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    if (isLoadErrorUrl(request.url)) return loadErrorResponse();
    const file = resolveAssetPath(root, request.url);
    if (!file) return new Response('Not found', { status: 404 });
    try {
      const body = await readFile(file);
      return new Response(new Uint8Array(body), {
        headers: {
          'content-type': contentTypeFor(file),
          'content-security-policy': CONTENT_SECURITY_POLICY,
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

function lockDownSessions(): void {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedNavigation(url)) event.preventDefault();
    });
    contents.on('will-redirect', (event, url) => {
      if (!isAllowedNavigation(url)) event.preventDefault();
    });
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });
}

function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame.parent === null && isAllowedNavigation(frame.url);
}

const FALLBACK_TITLE = 'مجرة';
const FALLBACK_MESSAGE = 'تعذّر تحميل واجهة مجرة. أغلق التطبيق وافتحه من جديد، وإذا تكرر الخطأ فأعد تثبيت مجرة.';

async function createMainWindow(root: string, log: Logger): Promise<void> {
  const win = new BrowserWindow(buildWindowOptions(path.join(app.getAppPath(), 'dist', 'preload.cjs')));
  win.once('ready-to-show', () => win.show());

  const showErrorPage = (): void => {
    win
      .loadURL(LOAD_ERROR_URL)
      .then(() => win.show())
      .catch(() => {
        // did-fail-load for the error page routes to the fallback dialog.
      });
  };
  const onLoadFailure = createLoadFailureHandler({
    log,
    showErrorPage,
    showFallback: () => {
      dialog.showErrorBox(FALLBACK_TITLE, FALLBACK_MESSAGE);
      app.quit();
    },
  });
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    onLoadFailure({ errorCode, errorDescription, validatedURL, isMainFrame });
  });

  if (!(await rendererEntryExists(root))) {
    log({ event: 'renderer-entry-missing', root });
    showErrorPage();
    return;
  }
  try {
    await win.loadURL(`${APP_ORIGIN}/index.html`);
  } catch {
    // Already handled by did-fail-load above.
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows();
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  void app.whenReady().then(async () => {
    const log = createFileLogger(path.join(app.getPath('logs'), 'main.log'));
    const root = rendererDir();
    lockDownSessions();
    serveRenderer(root);
    registerIpcHandlers(
      ipcMain,
      createIpcDispatcher(createDefaultHandlers({ appVersion: app.getVersion() })),
      isTrustedSender,
    );
    await createMainWindow(root, log);
  });

  app.on('window-all-closed', () => app.quit());
}
