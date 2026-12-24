import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from './log.js';
import { LOOK } from './look.js';
import { STARTUP_STRINGS } from './startup-strings.js';
import { contentTypeFor, resolveAssetPath } from './protocol.js';
import { APP_ORIGIN, CONTENT_SECURITY_POLICY } from './security.js';

/** Chromium net error for a load cancelled by a newer navigation; not a failure. */
export const ERR_ABORTED = -3;

export const LOAD_ERROR_PATH = '/__majarra/load-error.html';
export const LOAD_ERROR_URL = `${APP_ORIGIN}${LOAD_ERROR_PATH}`;

const STYLE =
  `html,body{margin:0;height:100%;background:${LOOK.bg};color:${LOOK.ink};font-family:"Segoe UI",Tahoma,sans-serif}` +
  'main{display:flex;flex-direction:column;justify-content:center;align-items:center;gap:12px;height:100%;padding:24px;box-sizing:border-box;text-align:center}' +
  `h1{font-size:22px;font-weight:620;margin:0}p{font-size:15.5px;line-height:24px;margin:0;max-width:32em;color:${LOOK.ink2}}`;

/** Shown instead of a blank window when the renderer cannot load. No script, no remote assets. */
export const LOAD_ERROR_HTML =
  `<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><title>${STARTUP_STRINGS.title}</title>` +
  `<style>${STYLE}</style></head><body><main role="alert">` +
  `<h1>${STARTUP_STRINGS.loadErrorTitle}</h1>` +
  `<p>${STARTUP_STRINGS.loadErrorBody}</p>` +
  '</main></body></html>';

const STYLE_HASH = createHash('sha256').update(STYLE, 'utf8').digest('base64');

export const LOAD_ERROR_CSP = [
  "default-src 'none'",
  `style-src 'sha256-${STYLE_HASH}'`,
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export function isLoadErrorUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}` === APP_ORIGIN && u.pathname === LOAD_ERROR_PATH;
  } catch {
    return false;
  }
}

export function loadErrorResponse(): Response {
  return new Response(LOAD_ERROR_HTML, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': LOAD_ERROR_CSP,
      'x-content-type-options': 'nosniff',
    },
  });
}

/** True when the renderer build has an index.html file to load. */
export async function rendererEntryExists(rootDir: string): Promise<boolean> {
  try {
    return (await stat(path.join(rootDir, 'index.html'))).isFile();
  } catch {
    return false;
  }
}

export interface LoadFailure {
  readonly errorCode: number;
  readonly errorDescription: string;
  readonly validatedURL: string;
  readonly isMainFrame: boolean;
}

export type LoadFailureOutcome = 'ignored' | 'error-page' | 'fallback';

export interface LoadFailureDeps {
  readonly log: Logger;
  /** Navigate the window to LOAD_ERROR_URL. */
  readonly showErrorPage: () => void;
  /** Last resort when the error page itself cannot load, e.g. a native dialog. */
  readonly showFallback: () => void;
}

function withoutQuery(url: string): string {
  return url.split(/[?#]/, 1)[0] ?? '';
}

/** Handler for webContents 'did-fail-load': log it and never leave the window blank. */
export function createLoadFailureHandler(deps: LoadFailureDeps): (f: LoadFailure) => LoadFailureOutcome {
  let shownErrorPage = false;
  const safeLog: Logger = (entry) => {
    try {
      deps.log(entry);
    } catch {
      // Logging must not stop the error from being shown.
    }
  };

  return (f) => {
    if (!f.isMainFrame || f.errorCode === ERR_ABORTED) return 'ignored';

    const entry = {
      errorCode: f.errorCode,
      errorDescription: f.errorDescription,
      url: withoutQuery(f.validatedURL),
    };

    if (shownErrorPage || isLoadErrorUrl(f.validatedURL)) {
      safeLog({ event: 'error-page-load-failed', ...entry });
      deps.showFallback();
      return 'fallback';
    }

    safeLog({ event: 'renderer-load-failed', ...entry });
    shownErrorPage = true;
    deps.showErrorPage();
    return 'error-page';
  };
}

export interface RendererResponseDeps {
  readonly log: Logger;
  /** Reads a renderer file. Injected for tests; defaults to fs.readFile. */
  readonly read?: (file: string) => Promise<Uint8Array>;
}

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'UNKNOWN';
}

/**
 * Response for an app:// request. If the entry document (index.html) exists
 * but cannot be read, serve the error page: a 404 body would load as a
 * normal page, did-fail-load would never fire, and the user would see
 * "Not found". Other assets keep a plain 404.
 */
export async function rendererResponse(rootDir: string, url: string, deps: RendererResponseDeps): Promise<Response> {
  if (isLoadErrorUrl(url)) return loadErrorResponse();
  const file = resolveAssetPath(rootDir, url);
  if (!file) return new Response('Not found', { status: 404 });
  const read = deps.read ?? ((f: string) => readFile(f));
  try {
    const body = await read(file);
    return new Response(new Uint8Array(body), {
      headers: {
        'content-type': contentTypeFor(file),
        'content-security-policy': CONTENT_SECURITY_POLICY,
        'x-content-type-options': 'nosniff',
      },
    });
  } catch (err) {
    if (file === path.resolve(rootDir, 'index.html')) {
      try {
        deps.log({ event: 'renderer-entry-unreadable', code: errorCode(err) });
      } catch {
        // Logging must not stop the error page.
      }
      return loadErrorResponse();
    }
    return new Response('Not found', { status: 404 });
  }
}
