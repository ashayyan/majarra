import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  ERR_ABORTED,
  LOAD_ERROR_CSP,
  LOAD_ERROR_HTML,
  LOAD_ERROR_URL,
  createLoadFailureHandler,
  isLoadErrorUrl,
  loadErrorResponse,
  type LoadFailure,
} from '../src/load-failure.js';
import { APP_ORIGIN, isAllowedNavigation } from '../src/security.js';

const failure = (over: Partial<LoadFailure> = {}): LoadFailure => ({
  errorCode: -6,
  errorDescription: 'ERR_FILE_NOT_FOUND',
  validatedURL: `${APP_ORIGIN}/index.html`,
  isMainFrame: true,
  ...over,
});

function setup() {
  const log = vi.fn();
  const showErrorPage = vi.fn();
  const showFallback = vi.fn();
  const handle = createLoadFailureHandler({ log, showErrorPage, showFallback });
  return { log, showErrorPage, showFallback, handle };
}

describe('load error page', () => {
  it('lives on the app origin so navigation rules allow it', () => {
    expect(LOAD_ERROR_URL.startsWith(`${APP_ORIGIN}/`)).toBe(true);
    expect(isAllowedNavigation(LOAD_ERROR_URL)).toBe(true);
    expect(isLoadErrorUrl(LOAD_ERROR_URL)).toBe(true);
    expect(isLoadErrorUrl(`${LOAD_ERROR_URL}?x=1`)).toBe(true);
    expect(isLoadErrorUrl(`${APP_ORIGIN}/index.html`)).toBe(false);
    expect(isLoadErrorUrl('not a url')).toBe(false);
  });

  it('is Arabic, right-to-left and titled', () => {
    expect(LOAD_ERROR_HTML).toContain('<html lang="ar" dir="rtl">');
    expect(LOAD_ERROR_HTML).toContain('<title>مجرة</title>');
    expect(LOAD_ERROR_HTML).toMatch(/تعذّر تحميل/);
  });

  it('runs no script and loads nothing from outside', () => {
    expect(LOAD_ERROR_HTML).not.toMatch(/<script/i);
    expect(LOAD_ERROR_HTML).not.toMatch(/https?:\/\//);
    expect(LOAD_ERROR_CSP).toContain("default-src 'none'");
    expect(LOAD_ERROR_CSP).not.toContain('unsafe-inline');
    expect(LOAD_ERROR_CSP).not.toMatch(/script-src/);
  });

  it('allows its one inline style by hash', () => {
    const style = /<style>([\s\S]*?)<\/style>/.exec(LOAD_ERROR_HTML)?.[1] ?? '';
    expect(style.length).toBeGreaterThan(0);
    const hash = createHash('sha256').update(style, 'utf8').digest('base64');
    expect(LOAD_ERROR_CSP).toContain(`style-src 'sha256-${hash}'`);
  });

  it('is served with its own CSP and nosniff', async () => {
    const res = loadErrorResponse();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('content-security-policy')).toBe(LOAD_ERROR_CSP);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await res.text()).toBe(LOAD_ERROR_HTML);
  });
});

describe('createLoadFailureHandler', () => {
  it('logs a main-frame failure and shows the Arabic error page', () => {
    const { log, showErrorPage, showFallback, handle } = setup();
    expect(handle(failure())).toBe('error-page');
    expect(log).toHaveBeenCalledWith({
      event: 'renderer-load-failed',
      errorCode: -6,
      errorDescription: 'ERR_FILE_NOT_FOUND',
      url: `${APP_ORIGIN}/index.html`,
    });
    expect(showErrorPage).toHaveBeenCalledOnce();
    expect(showFallback).not.toHaveBeenCalled();
  });

  it('ignores sub-frame failures', () => {
    const { log, showErrorPage, handle } = setup();
    expect(handle(failure({ isMainFrame: false }))).toBe('ignored');
    expect(log).not.toHaveBeenCalled();
    expect(showErrorPage).not.toHaveBeenCalled();
  });

  it('ignores aborted loads (a newer navigation replaced it)', () => {
    const { showErrorPage, handle } = setup();
    expect(handle(failure({ errorCode: ERR_ABORTED }))).toBe('ignored');
    expect(showErrorPage).not.toHaveBeenCalled();
  });

  it('falls back to a native dialog if the error page itself fails, without looping', () => {
    const { log, showErrorPage, showFallback, handle } = setup();
    expect(handle(failure({ validatedURL: LOAD_ERROR_URL }))).toBe('fallback');
    expect(showErrorPage).not.toHaveBeenCalled();
    expect(showFallback).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: 'error-page-load-failed' }));
  });

  it('shows the error page only once even if failures repeat', () => {
    const { showErrorPage, showFallback, handle } = setup();
    handle(failure());
    expect(handle(failure({ errorCode: -2 }))).toBe('fallback');
    expect(showErrorPage).toHaveBeenCalledOnce();
    expect(showFallback).toHaveBeenCalledOnce();
  });

  it('strips query and hash from the logged url', () => {
    const { log, handle } = setup();
    handle(failure({ validatedURL: `${APP_ORIGIN}/index.html?token=abc#x` }));
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ url: `${APP_ORIGIN}/index.html` }));
  });

  it('keeps going if logging throws', () => {
    const showErrorPage = vi.fn();
    const handle = createLoadFailureHandler({
      log: () => {
        throw new Error('disk full');
      },
      showErrorPage,
      showFallback: vi.fn(),
    });
    expect(handle(failure())).toBe('error-page');
    expect(showErrorPage).toHaveBeenCalledOnce();
  });
});

describe('load error page in the UI language (P1.5-F3 follow-up)', () => {
  it('is English and left to right for en, Arabic for ar, with the same style hash', async () => {
    const { loadErrorHtml, LOAD_ERROR_CSP: csp } = await import('../src/load-failure.js');
    const en = loadErrorHtml('en');
    expect(en).toContain('<html lang="en" dir="ltr">');
    expect(en).toMatch(/could not load/i);
    expect(en).not.toMatch(/[؀-ۿ]/);
    expect(loadErrorHtml('ar')).toBe(LOAD_ERROR_HTML);
    const style = (html: string) => /<style>([\s\S]*?)<\/style>/.exec(html)?.[1];
    expect(style(en)).toBe(style(LOAD_ERROR_HTML));
    expect(csp).toContain("style-src 'sha256-");
    const res = loadErrorResponse('en');
    expect(await res.text()).toBe(en);
  });
});
