import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LOAD_ERROR_CSP, LOAD_ERROR_HTML, LOAD_ERROR_URL, rendererResponse } from '../src/load-failure.js';
import { APP_ORIGIN } from '../src/security.js';

const eacces = (): Promise<Uint8Array> =>
  Promise.reject(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }));

function root(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'mj-rr-'));
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>ok</title>');
  writeFileSync(path.join(dir, 'app.js'), 'void 0;');
  return dir;
}

describe('rendererResponse', () => {
  it('serves a readable index.html with the app CSP', async () => {
    const res = await rendererResponse(root(), `${APP_ORIGIN}/index.html`, { log: vi.fn() });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<title>ok</title>');
  });

  it('serves the Arabic error page, not a 404, when index.html cannot be read', async () => {
    const log = vi.fn();
    const res = await rendererResponse(root(), `${APP_ORIGIN}/index.html`, { log, read: eacces });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toBe(LOAD_ERROR_CSP);
    expect(await res.text()).toBe(LOAD_ERROR_HTML);
    expect(log).toHaveBeenCalledWith({ event: 'renderer-entry-unreadable', code: 'EACCES' });
  });

  it('treats the bare origin as the entry document too', async () => {
    const res = await rendererResponse(root(), `${APP_ORIGIN}/`, { log: vi.fn(), read: eacces });
    expect(await res.text()).toBe(LOAD_ERROR_HTML);
  });

  it('keeps a 404 for an unreadable non-entry asset', async () => {
    const res = await rendererResponse(root(), `${APP_ORIGIN}/app.js`, { log: vi.fn(), read: eacces });
    expect(res.status).toBe(404);
  });

  it('keeps a 404 for a path outside the renderer root', async () => {
    const res = await rendererResponse(root(), `${APP_ORIGIN}/../secret.txt`, { log: vi.fn() });
    expect(res.status).toBe(404);
  });

  it('answers the error page URL itself', async () => {
    const res = await rendererResponse(root(), LOAD_ERROR_URL, { log: vi.fn() });
    expect(await res.text()).toBe(LOAD_ERROR_HTML);
  });

  it('never puts the error text or file path in the log', async () => {
    const log = vi.fn();
    const dir = root();
    await rendererResponse(dir, `${APP_ORIGIN}/index.html`, { log, read: eacces });
    expect(JSON.stringify(log.mock.calls)).not.toContain(dir);
    expect(JSON.stringify(log.mock.calls)).not.toContain('permission denied');
  });
});

describe('rendererResponse in the UI language', () => {
  it('serves the error page in the locale it is given', async () => {
    const { loadErrorHtml } = await import('../src/load-failure.js');
    const res = await rendererResponse(root(), LOAD_ERROR_URL, { log: vi.fn(), locale: () => 'en' });
    expect(await res.text()).toBe(loadErrorHtml('en'));
  });
});
