import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CatalogueEntryView, MajarraBridge } from '../src/bridge';
import { isStale, readCatalogueEntry, readCatalogueStatus, searchCatalogue } from '../src/connections/catalogueApi';
import { ConnectionsScreen } from '../src/connections/ConnectionsScreen';
import { I18nProvider, type Locale } from '../src/i18n';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_CATALOGUE } from '../src/mockBridge';

const WORDS = { ar, en } as const;

// P11-F3: find an app to connect, from the catalogue kept on the device (backend P11-B3).
const NOTION = SAMPLE_CATALOGUE[0] as CatalogueEntryView;
const WEATHER = SAMPLE_CATALOGUE[3] as CatalogueEntryView;

const many = (n: number): CatalogueEntryView[] =>
  Array.from({ length: n }, (_, i) => ({
    ...WEATHER,
    id: `io.github.dev/s${String(i).padStart(3, '0')}`,
    title: `Server ${String(i).padStart(3, '0')}`,
    url: `https://s${i}.example.com/mcp`,
  }));

function renderScreen(bridge: MajarraBridge, locale: Locale = 'en', onClose = vi.fn()) {
  render(
    <I18nProvider locale={locale}>
      <main>
        <ConnectionsScreen bridge={bridge} onClose={onClose} />
      </main>
    </I18nProvider>,
  );
  fireEvent.click(screen.getByRole('tab', { name: WORDS[locale].connGroupCatalogue }));
  return { onClose };
}

const entries = () => [...document.querySelectorAll<HTMLElement>('[data-entry]')];
const search = () => screen.getByRole('searchbox', { name: 'Search apps' });

describe('P11-F3 catalogue reader', () => {
  it('copies only the known fields and drops an entry that is off-shape', () => {
    expect(readCatalogueEntry({ ...NOTION, onclick: 'x' })).toEqual(NOTION);
    for (const bad of [
      { ...NOTION, url: 'http://mcp.notion.com/mcp' },
      { ...NOTION, url: 'javascript:alert(1)' },
      { ...NOTION, url: 'https://me:pw@mcp.notion.com/mcp' },
      { ...NOTION, websiteUrl: 'http://notion.so' },
      { ...NOTION, tier: 'trusted' },
      { ...NOTION, title: '' },
      { ...NOTION, description: 'x'.repeat(301) },
    ]) {
      expect(readCatalogueEntry(bad)).toBeNull();
    }
    expect(readCatalogueStatus({ count: 1, syncedAt: 'not a date', fullAt: null })).toBeNull();
  });

  it('sends trimmed words and a capped page, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: { entries: [NOTION, { nope: 1 }], total: 2, status: { count: 0, syncedAt: null, fullAt: null } } }));
    const bridge = { invoke } as unknown as MajarraBridge;
    const page = await searchCatalogue(bridge, { query: '  notion ', offset: 0, limit: 500 });
    expect(invoke).toHaveBeenCalledWith('catalogue.search', { query: 'notion', limit: 100 });
    expect(page).toEqual({ ok: true, value: { entries: [NOTION], total: 2, status: { count: 0, syncedAt: null, fullAt: null } } });
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await searchCatalogue(broken, { query: '', offset: 0, limit: 10 })).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });

  it('calls a copy stale when it was never made or is a day old', () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    expect(isStale({ count: 0, syncedAt: null, fullAt: null }, now)).toBe(true);
    expect(isStale({ count: 0, syncedAt: '2026-12-11T00:00:00Z', fullAt: null }, now)).toBe(false);
    expect(isStale({ count: 0, syncedAt: '2026-12-10T11:00:00Z', fullAt: null }, now)).toBe(true);
  });
});

describe('P11-F3 find an app to connect', () => {
  it('lists checked apps first with their badge, then community ones, and refreshes a copy never made', async () => {
    const bridge = createMockBridge();
    renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBe(SAMPLE_CATALOGUE.length));
    expect(entries().map((e) => e.dataset.tier)).toEqual(['vetted', 'vetted', 'vetted', 'community', 'community']);
    expect(within(entries()[0] as HTMLElement).getByText('Checked by Majarra')).toBeTruthy();
    expect(within(entries()[3] as HTMLElement).getByText('Community')).toBeTruthy();
    expect(within(entries()[3] as HTMLElement).getByText('Recipes')).toBeTruthy();
    expect(screen.getByText(/Majarra hasn't checked community apps/)).toBeTruthy();
    await waitFor(() => expect(bridge.catalogueRefreshes()).toBe(1));
    await waitFor(() => expect(screen.getByText(/^List updated /)).toBeTruthy());
  });

  it('searches as the person types, and says when nothing matches', async () => {
    const bridge = createMockBridge();
    renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBe(SAMPLE_CATALOGUE.length));
    await userEvent.type(search(), 'forecast');
    await waitFor(() => expect(entries().map((e) => e.dataset.entry)).toEqual([WEATHER.id]));
    await userEvent.clear(search());
    await userEvent.type(search(), 'zzz');
    await waitFor(() => expect(screen.getByText('No apps match “zzz”.')).toBeTruthy());
  });

  it('shows more on request, and counts what is shown', async () => {
    const bridge = createMockBridge({ catalogue: many(45) });
    renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBe(30));
    expect(screen.getByText('Showing 30 of 45')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(entries().length).toBe(45));
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('connects from the list in the browser, then marks the app as connected', async () => {
    const bridge = createMockBridge();
    renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBe(SAMPLE_CATALOGUE.length));
    await userEvent.click(screen.getByRole('button', { name: 'Connect Notion' }));
    await waitFor(() => expect(bridge.connections.map((c) => [c.serverUrl, c.name])).toEqual([[NOTION.url, 'Notion']]));
    await waitFor(() => expect(within(entries()[0] as HTMLElement).getByText('Connected')).toBeTruthy());
    expect(within(entries()[0] as HTMLElement).queryByRole('button', { name: 'Connect Notion' })).toBeNull();
  });

  it('keeps the saved copy and says so when the update fails', async () => {
    const bridge = createMockBridge({ catalogueRefreshError: 'CATALOGUE_UNAVAILABLE' });
    renderScreen(bridge);
    await waitFor(() => expect(screen.getByText(/You're seeing the saved copy/)).toBeTruthy());
    expect(entries().length).toBe(SAMPLE_CATALOGUE.length);
  });

  it('clears the words on Esc before Esc closes the screen', async () => {
    const bridge = createMockBridge();
    const { onClose } = renderScreen(bridge);
    await waitFor(() => expect(entries().length).toBe(SAMPLE_CATALOGUE.length));
    await userEvent.type(search(), 'notion');
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect((search() as HTMLInputElement).value).toBe('');
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(search(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('reads in Arabic', async () => {
    renderScreen(createMockBridge(), 'ar');
    await waitFor(() => expect(entries().length).toBe(SAMPLE_CATALOGUE.length));
    expect(screen.getByRole('heading', { name: 'ابحث عن تطبيق لتربطه' })).toBeTruthy();
    expect(within(entries()[0] as HTMLElement).getByText('فحصتها مجرة')).toBeTruthy();
  });
});
