import type { BrowserWindowConstructorOptions } from 'electron';
import path from 'node:path';
import { LOOK } from './look.js';

/** Origin the renderer is served from (custom protocol, never file:// or http://). */
export const APP_SCHEME = 'app';
export const APP_HOST = 'majarra';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/**
 * The app scheme's privileges, registered before ready. Speed pass (2026-12-17): `codeCache` lets
 * Chromium keep the renderer's compiled scripts between starts (it needs `standard`), so every start
 * after the first skips compiling them again. It changes nothing about what the page may load.
 */
export const APP_SCHEME_PRIVILEGES = Object.freeze({ standard: true, secure: true, supportFetchAPI: true, codeCache: true });

/**
 * Strict CSP for every renderer response. Everything is bundled locally
 * (fonts included, per BRAND.md), so nothing needs a remote origin.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  // The composer (2026-12-19): only the app's own frames (a bot's sandboxed visual, a PDF).
  "frame-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** BrowserWindow options with the renderer locked down (PLAN section 3b). */
export function buildWindowOptions(preloadPath: string): BrowserWindowConstructorOptions {
  if (!path.isAbsolute(preloadPath)) {
    throw new Error('Preload path must be absolute');
  }
  return {
    width: 1280,
    height: 800,
    minWidth: 360,
    minHeight: 480,
    show: false,
    // Seen before the page is drawn and at the edges while the window is resized.
    backgroundColor: LOOK.side,
    title: 'Majarra',
    autoHideMenuBar: true,
    webPreferences: lockedWebPreferences(preloadPath),
  };
}

/**
 * The ask bar's window (P12-B1): small, frameless, above other apps, out of the taskbar, with the
 * same locked-down renderer as the main window. Shown on the hotkey, hidden on Esc or a click elsewhere.
 */
export function buildAskBarWindowOptions(preloadPath: string): BrowserWindowConstructorOptions {
  if (!path.isAbsolute(preloadPath)) {
    throw new Error('Preload path must be absolute');
  }
  return {
    width: 640,
    height: 168,
    show: false,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    backgroundColor: LOOK.raise,
    title: 'Majarra',
    autoHideMenuBar: true,
    webPreferences: lockedWebPreferences(preloadPath),
  };
}

function lockedWebPreferences(preloadPath: string): NonNullable<BrowserWindowConstructorOptions['webPreferences']> {
  return {
    preload: preloadPath,
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    experimentalFeatures: false,
    navigateOnDragDrop: false,
    spellcheck: false,
    // The file viewer (2026-12-19): Chromium's own PDF viewer, for a PDF frame on the app's origin.
    plugins: true,
  };
}

/** Only pages on the app's own origin may be loaded in the window. */
export function isAllowedNavigation(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === `${APP_SCHEME}:` && parsed.host === APP_HOST;
}
