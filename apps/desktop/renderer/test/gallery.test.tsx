import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GOOGLE_MCP_URLS, OWN_SECTION_URLS, type BridgeChannel, type ConnectionView, type MajarraBridge } from '../src/bridge';
import { ConnectionsScreen } from '../src/connections/ConnectionsScreen';
import { GALLERY_APPS, GALLERY_CATEGORIES, type GalleryApp } from '../src/connections/gallery/galleryApps';
import { filterApps, fold, lettermark, tileState, tileUrl, tintable, statusByUrl } from '../src/connections/gallery/galleryModel';
import { GALLERY_CHIPS_SHOWN, GallerySection } from '../src/connections/gallery/GallerySection';
import { GALLERY_LOGOS } from '../src/connections/gallery/logos';
import { I18nProvider, type Locale } from '../src/i18n';
import { ReducedMotionProvider } from '../src/sprites/motion';
import { createMockBridge } from '../src/mockBridge';
import ar from '../src/i18n/ar.json';
import en from '../src/i18n/en.json';

// P11-F7: the gallery of main apps on the Connected apps screen.

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
const byId = (id: string) => GALLERY_APPS.find((a) => a.id === id) as GalleryApp;
const conn = (serverUrl: string, status: ConnectionView['status'] = 'connected'): ConnectionView => ({
  id: `c-${serverUrl}`,
  name: 'x',
  serverUrl,
  status,
  scope: null,
  expiresAt: null,
  connectedAt: '2026-12-16T10:00:00.000Z',
});

function fakeBridge(answers: Partial<Record<BridgeChannel, (payload: unknown) => unknown>> = {}) {
  const calls: [BridgeChannel, unknown][] = [];
  const bridge = {
    channels: [],
    invoke: vi.fn(async (channel: BridgeChannel, payload: unknown) => {
      calls.push([channel, payload]);
      const answer = answers[channel];
      return answer ? answer(payload) : { ok: false, error: { code: 'NOT_HANDLED' } };
    }),
    onRunEvent: () => () => undefined,
  } as unknown as MajarraBridge;
  return { bridge, calls };
}

function renderGallery(
  opts: {
    locale?: Locale;
    connections?: ConnectionView[];
    reduced?: boolean;
    bridge?: MajarraBridge;
    pending?: string | null;
    error?: { url: string; words: string } | null;
  } = {},
) {
  const onConnect = vi.fn();
  const onOpenOwn = vi.fn();
  const bridge = opts.bridge ?? fakeBridge().bridge;
  const utils = render(
    <I18nProvider locale={opts.locale ?? 'en'}>
      <ReducedMotionProvider reduced={opts.reduced ?? false}>
        <GallerySection
          bridge={bridge}
          connections={opts.connections ?? []}
          pending={opts.pending ?? null}
          error={opts.error ?? null}
          onConnect={onConnect}
          onOpenOwn={onOpenOwn}
        />
      </ReducedMotionProvider>
    </I18nProvider>,
  );
  return { ...utils, onConnect, onOpenOwn };
}

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`missing ${what}`);
  return value;
}
const tile = (id: string) => must(document.querySelector<HTMLElement>(`[data-app="${id}"]`), id);
const tiles = () => [...document.querySelectorAll<HTMLElement>('[data-app]')];

describe('the gallery list is true', () => {
  it('has 80+ apps with a real way in, and well-known ones without', () => {
    const open = GALLERY_APPS.filter((a) => a.connect.kind !== 'none');
    expect(open.length).toBeGreaterThanOrEqual(80);
    expect(GALLERY_APPS.length).toBeGreaterThan(open.length);
  });

  it('has unique ids and names, a source note on each, and every category filled', () => {
    expect(new Set(GALLERY_APPS.map((a) => a.id)).size).toBe(GALLERY_APPS.length);
    expect(new Set(GALLERY_APPS.map((a) => a.name)).size).toBe(GALLERY_APPS.length);
    for (const app of GALLERY_APPS) expect(app.source.length).toBeGreaterThan(10);
    for (const c of GALLERY_CATEGORIES) expect(GALLERY_APPS.some((a) => a.category === c)).toBe(true);
  });

  it('gives each app a purpose line in Arabic and English', () => {
    for (const app of GALLERY_APPS) {
      expect((en as Record<string, string>)[app.purpose], app.id).toBeTruthy();
      expect((ar as Record<string, string>)[app.purpose], app.id).toMatch(/[\u0600-\u06ff]/);
    }
  });

  it('connects checked apps only at the address on the checked list in core', () => {
    const core = read('../../../packages/core/src/mcp/catalogue/catalogue.ts');
    const vetted = new Set([...core.matchAll(/url: '(https:\/\/[^']+)'/g)].map((m) => m[1]));
    const listed = GALLERY_APPS.flatMap((a) => (a.connect.kind === 'vetted' ? [a.connect.url] : []));
    expect(listed.length).toBeGreaterThanOrEqual(20);
    for (const url of listed) expect(vetted.has(url), url).toBe(true);
  });

  it('opens own sections only for apps with one, and registry apps by a well-formed name on https', () => {
    for (const app of GALLERY_APPS) {
      const url = tileUrl(app);
      if (app.connect.kind === 'own') expect(OWN_SECTION_URLS.has(url as string)).toBe(true);
      if (app.connect.kind === 'registry') {
        expect(app.connect.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
        const parsed = new URL(app.connect.url);
        expect(parsed.protocol).toBe('https:');
        expect(app.connect.url).not.toMatch(/[{}]/);
      }
      if (app.connect.kind === 'none') expect(url).toBeNull();
    }
  });

  it('bundles a logo only for listed apps, each a path and a brand colour', () => {
    const ids = new Set(GALLERY_APPS.map((a) => a.id));
    expect(Object.keys(GALLERY_LOGOS).length).toBeGreaterThanOrEqual(80);
    for (const [id, logo] of Object.entries(GALLERY_LOGOS)) {
      expect(ids.has(id), id).toBe(true);
      expect(logo.path.length).toBeGreaterThan(10);
      expect(logo.hex).toMatch(/^[0-9A-F]{6}$/i);
    }
  });

  it('fetches no logo at run time', () => {
    const source = read('src/connections/gallery/logos.ts') + read('src/connections/gallery/GallerySection.tsx');
    expect(source).not.toMatch(/https?:\/\//);
    expect(source).not.toMatch(/<img\b/);
  });
});

describe('the model', () => {
  it('folds Arabic spelling and case for search', () => {
    expect(fold('  البَريد  ')).toBe('البريد');
    expect(fold('أتمتة')).toBe(fold('اتمته'));
    expect(fold('NOTION')).toBe('notion');
  });

  it('matches name, purpose and kind in either language, every word', () => {
    const names = (q: string) => filterApps(GALLERY_APPS, q, 'all').flatMap((g) => g.apps.map((a) => a.id));
    expect(names('notion')).toEqual(['notion']);
    expect(names('invoices')).toEqual(expect.arrayContaining(['stripe', 'paypal']));
    expect(names('الفواتير')).toEqual(expect.arrayContaining(['stripe', 'paypal']));
    expect(names('البريد')).toEqual(expect.arrayContaining(['gmail', 'resend']));
    expect(names('google calendar')).toEqual(['gcal']);
    expect(names('zzzz-nothing')).toEqual([]);
  });

  it('keeps one category when one is chosen, apps with a way in first', () => {
    const groups = filterApps(GALLERY_APPS, '', 'crm');
    expect(groups.map((g) => g.category)).toEqual(['crm']);
    const kinds = must(groups[0], 'group').apps.map((a) => a.connect.kind);
    expect(kinds.indexOf('none')).toBeGreaterThan(kinds.lastIndexOf('registry'));
  });

  it('reads each tile state from the connections', () => {
    const statuses = statusByUrl([conn('https://mcp.notion.com/mcp'), conn('https://mcp.linear.app/mcp', 'needs_sign_in'), conn(GOOGLE_MCP_URLS.gmail)]);
    expect(tileState(byId('notion'), statuses)).toBe('connected');
    expect(tileState(byId('linear'), statuses)).toBe('needs_sign_in');
    expect(tileState(byId('gmail'), statuses)).toBe('connected');
    expect(tileState(byId('gcal'), statuses)).toBe('set_up');
    expect(tileState(byId('figma'), statuses)).toBe('connect');
    expect(tileState(byId('hubspot'), statuses)).toBe('unavailable');
  });

  it('makes lettermarks and keeps black or white marks untinted', () => {
    expect(lettermark('Microsoft Teams')).toBe('MT');
    expect(lettermark('monday.com')).toBe('MC');
    expect(lettermark('Exa')).toBe('E');
    expect(tintable('000000')).toBe(false);
    expect(tintable('FFFFFF')).toBe(false);
    expect(tintable('635BFF')).toBe(true);
  });
});

describe('the gallery on screen', () => {
  for (const locale of ['en', 'ar'] as const) {
    const words = { ar, en }[locale];
    it(`${locale}: shows every app in groups, with a search box and category chips`, () => {
      renderGallery({ locale });
      expect(screen.getByRole('heading', { name: words.galTitle })).toBeInTheDocument();
      expect(screen.getByRole('searchbox', { name: words.galSearchLabel })).toBeInTheDocument();
      const chips = within(screen.getByRole('group', { name: words.galCategoriesLabel })).getAllByRole('button');
      expect(chips[0]).toHaveTextContent(words.galAll);
      expect(chips[0]).toHaveAttribute('aria-pressed', 'true');
      // Dec 17 tidy-up: All, six kinds, then More; More shows every kind and says Fewer.
      expect(chips.length).toBe(GALLERY_CHIPS_SHOWN + 2);
      const more = chips.at(-1);
      expect(more).toHaveTextContent(words.galMoreKinds);
      expect(more).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(more as HTMLElement);
      const all = within(screen.getByRole('group', { name: words.galCategoriesLabel })).getAllByRole('button');
      expect(all.length).toBe(GALLERY_CATEGORIES.length + 2);
      expect(all.at(-1)).toHaveTextContent(words.galFewerKinds);
      fireEvent.click(all.at(-1) as HTMLElement);
      expect(tiles().length).toBe(GALLERY_APPS.length);
      expect(screen.getByRole('list', { name: words.galCatCode })).toBeInTheDocument();
      expect(within(tile('notion')).getByText(words.galAppNotion)).toBeInTheDocument();
    });
  }

  it('filters as the person types, says when nothing matches, and Esc clears the words', () => {
    renderGallery();
    const box = screen.getByRole('searchbox', { name: en.galSearchLabel });
    fireEvent.change(box, { target: { value: 'stripe' } });
    expect(tiles().map((t) => t.dataset.app)).toEqual(['stripe']);
    expect(screen.getByText(`1 of ${GALLERY_APPS.length} apps`)).toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'qwertyuiop' } });
    expect(tiles()).toHaveLength(0);
    expect(document.querySelector('[data-gallery-empty]')).toHaveTextContent('qwertyuiop');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box).toHaveValue('');
    expect(tiles().length).toBe(GALLERY_APPS.length);
  });

  it('shows one kind of app when its chip is pressed', () => {
    renderGallery();
    const chip = screen.getByRole('button', { name: en.galCatDesign });
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect(new Set(tiles().map((t) => byId(t.dataset.app ?? '').category))).toEqual(new Set(['design']));
    fireEvent.click(screen.getByRole('button', { name: en.galAll }));
    expect(tiles().length).toBe(GALLERY_APPS.length);
  });

  it('keeps a kind picked from More in view once the chips fold again', () => {
    renderGallery();
    fireEvent.click(screen.getByRole('button', { name: en.galMoreKinds }));
    fireEvent.click(screen.getByRole('button', { name: en.galCatResearch }));
    fireEvent.click(screen.getByRole('button', { name: en.galFewerKinds }));
    expect(screen.getByRole('button', { name: en.galCatResearch })).toHaveAttribute('aria-pressed', 'true');
  });

  it('marks connected apps Connected and an ended sign-in with Sign in again', () => {
    renderGallery({ connections: [conn('https://mcp.notion.com/mcp'), conn('https://mcp.linear.app/mcp', 'needs_sign_in'), conn(GOOGLE_MCP_URLS.gmail)] });
    expect(within(tile('notion')).getByText(en.connConnected)).toBeInTheDocument();
    expect(within(tile('notion')).queryByRole('button')).toBeNull();
    expect(within(tile('gmail')).getByText(en.connConnected)).toBeInTheDocument();
    expect(within(tile('linear')).getByRole('button', { name: 'Sign in to Linear again' })).toHaveTextContent(en.connReconnect);
  });

  it('is honest about apps with no server: no button, just Not available yet', () => {
    renderGallery();
    const none = GALLERY_APPS.filter((a) => a.connect.kind === 'none');
    expect(none.length).toBeGreaterThan(10);
    for (const app of none) {
      const el = tile(app.id);
      expect(el).toHaveAttribute('data-state', 'unavailable');
      expect(within(el).queryByRole('button')).toBeNull();
      expect(within(el).getByText(en.galUnavailable)).toBeInTheDocument();
    }
  });

  it('connects a checked app at its address, and opens the own section for Google', () => {
    const { onConnect, onOpenOwn } = renderGallery();
    fireEvent.click(screen.getByRole('button', { name: 'Connect Figma' }));
    expect(onConnect).toHaveBeenCalledWith('https://mcp.figma.com/mcp', 'Figma');
    fireEvent.click(screen.getByRole('button', { name: 'Set up Gmail' }));
    expect(onOpenOwn).toHaveBeenCalledWith('gmail');
  });

  it('looks a registry app up on this device and signs in to the address found there', async () => {
    const evernote = byId('evernote');
    const entry = { id: 'com.evernote/mcp', title: 'Evernote', description: '', url: 'https://mcp.evernote.com/mcp', tier: 'community', category: 'docs', websiteUrl: null, ownDomain: true };
    const status = { count: 1, syncedAt: '2026-12-16T10:00:00.000Z', fullAt: null };
    const { bridge, calls } = fakeBridge({ 'catalogue.search': () => ({ ok: true, data: { entries: [entry], total: 1, status } }) });
    const { onConnect } = renderGallery({ bridge });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Evernote' }));
    await waitFor(() => expect(onConnect).toHaveBeenCalledWith('https://mcp.evernote.com/mcp', 'Evernote'));
    expect(calls[0]).toEqual(['catalogue.search', { query: evernote.connect.kind === 'registry' ? evernote.connect.name : '', limit: 20 }]);
  });

  it('says so when the registry app is not in the list on this device, and connects nothing', async () => {
    const status = { count: 0, syncedAt: null, fullAt: null };
    const { bridge } = fakeBridge({ 'catalogue.search': () => ({ ok: true, data: { entries: [], total: 0, status } }) });
    const { onConnect } = renderGallery({ bridge });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Zoom' }));
    const alert = await within(tile('zoom')).findByRole('alert');
    expect(alert).toHaveTextContent('Zoom isn’t in the app list on this device yet'.replace('’', "'"));
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('shows a failed sign-in under its tile, and waits while one is open', () => {
    renderGallery({ pending: 'https://mcp.figma.com/mcp', error: { url: 'https://mcp.stripe.com', words: 'Sign-in was cancelled.' } });
    expect(within(tile('figma')).getByRole('button')).toHaveTextContent(en.connConnecting);
    expect(within(tile('canva')).getByRole('button')).toBeDisabled();
    expect(within(tile('stripe')).getByRole('alert')).toHaveTextContent('Sign-in was cancelled.');
  });

  it('uses a lettermark where no logo is bundled', () => {
    renderGallery();
    const slack = tile('slack');
    expect(slack.querySelector('.gallery-letter')).toHaveTextContent('S');
    expect(tile('notion').querySelector('svg path')).toBeInTheDocument();
  });
});

describe('gallery motion (STYLE §5a)', () => {
  it('rises once on first open, then never again when filtering', () => {
    vi.useFakeTimers();
    try {
      renderGallery();
      const groups = () => must(document.querySelector('.gallery-groups'), 'groups');
      expect(document.querySelector('.gallery')).toHaveAttribute('data-motion', 'move');
      expect(groups()).toHaveAttribute('data-intro', 'true');
      const delays = tiles().map((t) => Number(t.style.getPropertyValue('--i')));
      expect(Math.max(...delays)).toBe(12);
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(groups()).not.toHaveAttribute('data-intro');
      fireEvent.click(screen.getByRole('button', { name: en.galCatCode }));
      expect(groups()).not.toHaveAttribute('data-intro');
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds still under reduced motion: no entrance, every tile shown', () => {
    renderGallery({ reduced: true });
    expect(document.querySelector('.gallery')).toHaveAttribute('data-motion', 'still');
    expect(document.querySelector('.gallery-groups')).not.toHaveAttribute('data-intro');
    expect(tiles().length).toBe(GALLERY_APPS.length);
  });

  it('draws 100+ tiles quickly', () => {
    const started = performance.now();
    renderGallery();
    const took = performance.now() - started;
    expect(tiles().length).toBeGreaterThanOrEqual(100);
    // jsdom is far slower than Chromium; this only guards against something going badly wrong.
    expect(took).toBeLessThan(2000);
  });
});

describe('gallery styles', () => {
  const css = read('src/styles/gallery.css').replace(/\/\*[\s\S]*?\*\//g, '');

  it('is loaded by the app and documented as the one motion exception', () => {
    expect(read('src/main.tsx')).toContain("import './styles/gallery.css'");
    expect(read('../../../docs/STYLE.md')).toMatch(/### 5a\. Exception: the apps gallery \(P11-F7\)/);
  });

  it('uses logical sides and tokens only', () => {
    expect(css).not.toMatch(/\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)/m);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\(/);
  });

  it('moves only opacity and transform, stays under 400 ms, and rests under reduced motion', () => {
    for (const m of css.matchAll(/transition:\s*([^;]+);/g)) {
      const value = (m[1] ?? '').trim();
      if (value === 'none') continue;
      expect(value).toMatch(/^(opacity|transform) \d+ms/);
    }
    const keyframes = css.match(/@keyframes gallery-rise \{([\s\S]*?)\n\}/)?.[1] ?? '';
    const props = [...keyframes.matchAll(/([a-z-]+):/g)].map((m) => m[1]);
    expect(new Set(props)).toEqual(new Set(['opacity', 'transform']));
    const rise = Number(css.match(/animation: gallery-rise (\d+)ms/)?.[1]);
    const step = Number(css.match(/var\(--i, 0\) \* (\d+)ms/)?.[1]);
    expect(rise + 12 * step).toBeLessThan(400);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
    expect(css).toMatch(/\.gallery\[data-motion='still'\]/);
  });

  it('shows the chip focus in gold', () => {
    expect(css).toMatch(/\.gallery-chip:focus-visible\s*\{\s*outline:\s*var\(--focus-width\) solid var\(--gold\)/);
  });
});

describe('the gallery on the Connected apps screen', () => {
  it('comes first on Your apps, and Set up opens the own sign-ins', async () => {
    render(
      <I18nProvider locale="en">
        <ConnectionsScreen bridge={createMockBridge()} onClose={vi.fn()} />
      </I18nProvider>,
    );
    const panel = must(document.querySelector<HTMLElement>('[data-group="apps"]'), 'apps panel');
    expect(panel.firstElementChild).toHaveClass('gallery');
    fireEvent.click(within(panel).getByRole('button', { name: 'Set up GitHub' }));
    await waitFor(() => expect(screen.getByRole('tab', { name: en.connGroupOwn })).toHaveAttribute('aria-selected', 'true'));
    expect(document.querySelector('[data-group="own"]')).not.toHaveAttribute('hidden');
  });

  it('connects a checked app from its tile and then shows it Connected', async () => {
    render(
      <I18nProvider locale="en">
        <ConnectionsScreen bridge={createMockBridge()} onClose={vi.fn()} />
      </I18nProvider>,
    );
    const button = await screen.findByRole('button', { name: 'Connect Linear' });
    await waitFor(() => expect(button).not.toBeDisabled());
    fireEvent.click(button);
    await waitFor(() => expect(within(tile('linear')).getByText(en.connConnected)).toBeInTheDocument());
  });
});
