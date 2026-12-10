import { app, BrowserWindow, dialog, ipcMain, protocol, session, type IpcMainInvokeEvent } from 'electron';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createDefaultHandlers } from './handlers.js';
import { createIpcDispatcher, registerIpcHandlers } from './ipc-router.js';
import { contentTypeFor, resolveAssetPath } from './protocol.js';
import { openAppStore, type AppStore } from './store.js';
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

async function createMainWindow(): Promise<void> {
  const win = new BrowserWindow(buildWindowOptions(path.join(app.getAppPath(), 'dist', 'preload.cjs')));
  win.once('ready-to-show', () => win.show());
  await win.loadURL(`${APP_ORIGIN}/index.html`);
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
    lockDownSessions();
    serveRenderer(rendererDir());
    let store: AppStore;
    try {
      store = openAppStore(app.getPath('userData'));
    } catch {
      // Never start on an empty or half-migrated database: stop and say so.
      dialog.showErrorBox('مجرة', 'تعذّر فتح قاعدة البيانات المحلية، لذا لن يعمل التطبيق الآن.');
      app.exit(1);
      return;
    }
    app.once('will-quit', () => store.close());
    registerIpcHandlers(
      ipcMain,
      createIpcDispatcher(createDefaultHandlers({ appVersion: app.getVersion(), threads: store.threads })),
      isTrustedSender,
    );
    await createMainWindow();
  });

  app.on('window-all-closed', () => app.quit());
}
