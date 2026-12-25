import { describe, expect, it } from 'vitest';
import { LOOK } from '../src/look.js';
import {
  APP_SCHEME_PRIVILEGES,
  APP_ORIGIN,
  CONTENT_SECURITY_POLICY,
  buildAskBarWindowOptions,
  buildWindowOptions,
  isAllowedNavigation,
} from '../src/security.js';

describe('APP_SCHEME_PRIVILEGES (speed pass)', () => {
  it('keeps compiled renderer code between starts, on a standard secure scheme, and nothing more', () => {
    expect(APP_SCHEME_PRIVILEGES).toEqual({ standard: true, secure: true, supportFetchAPI: true, codeCache: true });
  });
});

describe('buildWindowOptions', () => {
  const opts = buildWindowOptions('/app/dist/preload.cjs');
  const web = opts.webPreferences ?? {};

  it('isolates and sandboxes the renderer', () => {
    expect(web.contextIsolation).toBe(true);
    expect(web.sandbox).toBe(true);
    expect(web.nodeIntegration).toBe(false);
    expect(web.nodeIntegrationInWorker).toBe(false);
    expect(web.nodeIntegrationInSubFrames).toBe(false);
  });

  it('keeps web security on and blocks risky features', () => {
    expect(web.webSecurity).toBe(true);
    expect(web.allowRunningInsecureContent).toBe(false);
    expect(web.webviewTag).toBe(false);
    expect(web.experimentalFeatures).toBe(false);
    expect(web.navigateOnDragDrop).toBe(false);
    expect(web.spellcheck).toBe(false);
    // Only for Chromium's own PDF viewer in the file viewer.
    expect(web.plugins).toBe(true);
  });

  it('names the window Majarra', () => {
    expect(opts.title).toBe('Majarra');
    expect(buildAskBarWindowOptions('/app/dist/preload.cjs').title).toBe('Majarra');
  });

  it('uses the given preload path and hides the window until ready', () => {
    expect(web.preload).toBe('/app/dist/preload.cjs');
    expect(opts.show).toBe(false);
  });

  it('is the app’s own dark before the page is drawn and while it is resized', () => {
    expect(opts.backgroundColor).toBe(LOOK.side);
    expect(buildAskBarWindowOptions('/app/dist/preload.cjs').backgroundColor).toBe(LOOK.raise);
  });

  it('rejects a relative preload path', () => {
    expect(() => buildWindowOptions('dist/preload.cjs')).toThrow(/absolute/);
  });
});

describe('buildAskBarWindowOptions (P12-B1)', () => {
  const opts = buildAskBarWindowOptions('/app/dist/preload.cjs');

  it('locks the bar down exactly like the main window', () => {
    expect(opts.webPreferences).toEqual(buildWindowOptions('/app/dist/preload.cjs').webPreferences);
  });

  it('is a small frameless bar above other apps, out of the taskbar, hidden until the hotkey', () => {
    expect(opts).toMatchObject({ frame: false, alwaysOnTop: true, skipTaskbar: true, resizable: false, show: false });
  });

  it('rejects a relative preload path', () => {
    expect(() => buildAskBarWindowOptions('dist/preload.cjs')).toThrow(/absolute/);
  });
});

describe('CONTENT_SECURITY_POLICY', () => {
  const directives = new Map(
    CONTENT_SECURITY_POLICY.split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [name, ...values] = d.split(/\s+/);
        return [name, values] as const;
      }),
  );

  it('denies by default', () => {
    expect(directives.get('default-src')).toEqual(["'none'"]);
  });

  it('allows scripts only from the app itself, never inline or eval', () => {
    expect(directives.get('script-src')).toEqual(["'self'"]);
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
  });

  it('loads fonts, styles and images only locally', () => {
    expect(directives.get('font-src')).toEqual(["'self'"]);
    expect(directives.get('style-src')).toEqual(["'self'"]);
    expect(directives.get('img-src')).toEqual(["'self'", 'data:']);
  });

  it('blocks objects, framing, base and form targets', () => {
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'none'"]);
    expect(directives.get('form-action')).toEqual(["'none'"]);
  });

  it('frames only the app itself (the composer\'s sandboxed visuals and PDFs)', () => {
    expect(directives.get('frame-src')).toEqual(["'self'"]);
  });
});

describe('isAllowedNavigation', () => {
  it('allows pages on the app origin', () => {
    expect(isAllowedNavigation(`${APP_ORIGIN}/index.html`)).toBe(true);
    expect(isAllowedNavigation(`${APP_ORIGIN}/index.html#/threads`)).toBe(true);
  });

  it.each([
    'https://example.com/',
    'http://localhost:5173/',
    'file:///C:/Windows/System32/',
    'app://evil/index.html',
    'javascript:alert(1)',
    'not a url',
    '',
  ])('blocks %s', (url) => {
    expect(isAllowedNavigation(url)).toBe(false);
  });
});
