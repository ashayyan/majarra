import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GOOGLE_MCP_URLS, OWN_SECTION_URLS, type BridgeChannel, type ConnectionView, type MajarraBridge } from '../src/bridge';
import { AppSearch } from '../src/connections/AppSearch';
import { ConnectionsScreen } from '../src/connections/ConnectionsScreen';
import { GALLERY_APPS, GALLERY_CATEGORIES, type GalleryApp } from '../src/connections/gallery/galleryApps';
import { filterApps, fold, lettermark, tileState, tileUrl, tintable, statusByUrl } from '../src/connections/gallery/galleryModel';
import { GALLERY_CHIPS_SHOWN, GallerySection } from '../src/connections/gallery/GallerySection';
import { GALLERY_LOGOS } from '../src/connections/gallery/logos';
import { ReducedMotionProvider } from '../src/motion/reducedMotion';
import { createMockBridge } from '../src/mockBridge';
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
  // The search box stands over the connected apps and the gallery alike, so the screen holds its words.
  function Searched() {
    const [query, setQuery] = useState('');
    return (
      <>
        <AppSearch label={en.galSearchLabel} placeholder={en.galSearchPlaceholder} value={query} onChange={setQuery} />
        <GallerySection
          bridge={bridge}
          query={query}
          connections={opts.connections ?? []}
          pending={opts.pending ?? null}
          error={opts.error ?? null}
          onConnect={onConnect}
          onOpenOwn={onOpenOwn}
        />
      </>
    );
  }
  const utils = render(
    <ReducedMotionProvider reduced={opts.reduced ?? false}>
      <Searched />
    </ReducedMotionProvider>,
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

  it('gives each app a purpose line', () => {
    for (const app of GALLERY_APPS) {
      expect((en as Record<string, string>)[app.purpose], app.id).toBeTruthy();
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
  it('folds case and spaces for search', () => {
    expect(fold('  Google   Calendar  ')).toBe('google calendar');
    expect(fold('NOTION')).toBe('notion');
  });

  it('matches name, purpose and kind every word', () => {
    const names = (q: string) => filterApps(GALLERY_APPS, q, 'all').flatMap((g) => g.apps.map((a) => a.id));
    expect(names('notion')).toEqual(['notion']);
    expect(names('invoices')).toEqual(expect.arrayContaining(['stripe', 'paypal']));
    expect(names('mail')).toEqual(expect.arrayContaining(['gmail', 'resend']));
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
  it('shows every app in groups, with a search box and category chips', () => {
    renderGallery({});
    expect(screen.getByRole('heading', { name: en.galTitle })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: en.galSearchLabel })).toBeInTheDocument();
    const chips = within(screen.getByRole('group', { name: en.galCategoriesLabel })).getAllByRole('button');
    expect(chips[0]).toHaveTextContent(en.galAll);
    expect(chips[0]).toHaveAttribute('aria-pressed', 'true');
    // All, the first kinds, then More, on one line; More shows every kind and says Fewer.
    expect(chips.length).toBe(GALLERY_CHIPS_SHOWN + 2);
    const more = chips.at(-1);
    expect(more).toHaveTextContent(en.galMoreKinds);
    expect(more).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(more as HTMLElement);
    const all = within(screen.getByRole('group', { name: en.galCategoriesLabel })).getAllByRole('button');
    expect(all.length).toBe(GALLERY_CATEGORIES.length + 2);
    expect(all.at(-1)).toHaveTextContent(en.galFewerKinds);
    fireEvent.click(all.at(-1) as HTMLElement);
    expect(tiles().length).toBe(GALLERY_APPS.length);
    expect(screen.getByRole('list', { name: en.galCatCode })).toBeInTheDocument();
    expect(within(tile('notion')).getByText(en.galAppNotion)).toBeInTheDocument();
  });

  it('filters as the person types, says when nothing matches, and Esc clears the words', () => {
    renderGallery();
    const box = screen.getByRole('searchbox', { name: en.galSearchLabel });
    fireEvent.change(box, { target: { value: 'stripe' } });
    expect(tiles().map((t) => t.dataset.app)).toEqual(['stripe']);
    expect(screen.getByText(`1 of ${GALLERY_APPS.length} apps`)).toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'qwertyuiop' } });
    expect(tiles()).toHaveLength(0);
    expect(document.querySelector('.gallery [data-empty]')).toHaveTextContent('qwertyuiop');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box).toHaveValue('');
    expect(tiles().length).toBe(GALLERY_APPS.length);
  });

  it('shows one kind of app when its chip is pressed', () => {
    renderGallery();
    fireEvent.click(screen.getByRole('button', { name: en.galMoreKinds }));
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
    expect(within(tile('linear')).getByRole('button', { name: new RegExp(`^Linear .*${en.connReconnect}$`) })).toBeEnabled();
  });

  it('is honest about apps with no server: no button, only their names in one line that says Not available yet', () => {
    renderGallery();
    const none = GALLERY_APPS.filter((a) => a.connect.kind === 'none');
    expect(none.length).toBeGreaterThan(10);
    for (const app of none) {
      const el = tile(app.id);
      expect(el).toHaveAttribute('data-state', 'unavailable');
      expect(el).toHaveTextContent(app.name);
      expect(el).toHaveAttribute('title', expect.stringContaining(en.galUnavailableWhy));
      expect(within(el).queryByRole('button')).toBeNull();
      const line = must(el.closest('ul'), 'the line');
      expect(line).toHaveAccessibleName(en.galUnavailable);
      // One line for the kind, never a row each.
      expect(line.querySelector('[data-kind="none"]')).not.toBeNull();
    }
  });

  it('is rows, not cards: the row is the button, and everything it shows is its name', () => {
    renderGallery();
    const row = within(tile('figma')).getByRole('button');
    expect(row).not.toHaveAttribute('aria-label');
    expect(row).toHaveAccessibleName(`Figma ${en.galChecked} ${en.galAppFigma} ${en.connConnect}`);
    expect(within(tile('gmail')).getByRole('button')).toHaveAccessibleName(`Gmail ${en.galChecked} ${en.galAppGmail} ${en.galSetUp}`);
    expect(within(tile('zoom')).getByRole('button')).toHaveAccessibleName(`Zoom ${en.galAppZoom} ${en.connConnect}`);
    const css = read('src/styles/gallery.css').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const rule of ['.gallery-row', '.gallery-item']) {
      const body = css.match(new RegExp(`(?:^|\\n)\\${rule} \\{([^}]*)\\}`))?.[1] ?? '';
      expect(body, rule).not.toMatch(/background:\s*var|box-shadow|border:\s*1px/);
    }
  });

  it('connects a checked app at its address, and opens the own section for Google', () => {
    const { onConnect, onOpenOwn } = renderGallery();
    fireEvent.click(within(tile('figma')).getByRole('button'));
    expect(onConnect).toHaveBeenCalledWith('https://mcp.figma.com/mcp', 'Figma');
    fireEvent.click(within(tile('gmail')).getByRole('button'));
    expect(onOpenOwn).toHaveBeenCalledWith('gmail');
  });

  it('looks a registry app up on this device and signs in to the address found there', async () => {
    const evernote = byId('evernote');
    const entry = { id: 'com.evernote/mcp', title: 'Evernote', description: '', url: 'https://mcp.evernote.com/mcp', tier: 'community', category: 'docs', websiteUrl: null, ownDomain: true };
    const status = { count: 1, syncedAt: '2026-12-16T10:00:00.000Z', fullAt: null };
    const { bridge, calls } = fakeBridge({ 'catalogue.search': () => ({ ok: true, data: { entries: [entry], total: 1, status } }) });
    const { onConnect } = renderGallery({ bridge });
    fireEvent.click(within(tile('evernote')).getByRole('button'));
    await waitFor(() => expect(onConnect).toHaveBeenCalledWith('https://mcp.evernote.com/mcp', 'Evernote'));
    expect(calls[0]).toEqual(['catalogue.search', { query: evernote.connect.kind === 'registry' ? evernote.connect.name : '', limit: 20 }]);
  });

  it('says so when the registry app is not in the list on this device, and connects nothing', async () => {
    const status = { count: 0, syncedAt: null, fullAt: null };
    const { bridge } = fakeBridge({ 'catalogue.search': () => ({ ok: true, data: { entries: [], total: 0, status } }) });
    const { onConnect } = renderGallery({ bridge });
    fireEvent.click(within(tile('zoom')).getByRole('button'));
    const alert = await within(tile('zoom')).findByRole('alert');
    expect(alert).toHaveTextContent('Zoom isn’t in the app list on this device yet'.replace('’', "'"));
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('shows a failed sign-in under its tile, and waits while one is open', () => {
    const { onConnect } = renderGallery({ pending: 'https://mcp.figma.com/mcp', error: { url: 'https://mcp.stripe.com', words: 'Sign-in was cancelled.' } });
    expect(within(tile('figma')).getByRole('button')).toHaveTextContent(en.connConnecting);
    // It rests, and still holds the keyboard: a disabled button would drop it.
    const canva = within(tile('canva')).getByRole('button');
    expect(canva).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(canva);
    expect(onConnect).not.toHaveBeenCalled();
    expect(within(tile('stripe')).getByRole('alert')).toHaveTextContent('Sign-in was cancelled.');
  });

  it('uses a lettermark where no logo is bundled', () => {
    renderGallery();
    const slack = tile('slack');
    expect(slack.querySelector('.gallery-letter')).toHaveAttribute('data-letters', 'S');
    expect(tile('notion').querySelector('svg path')).toBeInTheDocument();
  });
});

describe('after Connect', () => {
  it('leaves the keyboard on the row of an app that connects at once', async () => {
    render(<ConnectionsScreen bridge={createMockBridge()} onClose={vi.fn()} />);
    await screen.findByText(en.connEmpty);
    const button = within(tile('figma')).getByRole('button');
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(tile('figma')).toHaveAttribute('data-state', 'connected'));
    await waitFor(() => expect(tile('figma')).toHaveFocus());
  });
});

describe('the search box over both lists', () => {
  it('leaves the matching connected apps and the matching gallery apps', async () => {
    const mock = createMockBridge();
    await mock.invoke('connection.connect', { serverUrl: 'https://mcp.notion.com/mcp', name: 'Notion' });
    await mock.invoke('connection.connect', { serverUrl: 'https://mcp.linear.app/mcp', name: 'Linear' });
    render(<ConnectionsScreen bridge={mock} onClose={vi.fn()} />);
    const mine = await screen.findByRole('list', { name: en.connListLabel });
    expect(mine.querySelectorAll('[data-connection]')).toHaveLength(2);
    fireEvent.change(screen.getByRole('searchbox', { name: en.galSearchLabel }), { target: { value: 'notion' } });
    expect([...mine.querySelectorAll('[data-connection] bdi')].map((n) => n.textContent)).toEqual(['Notion']);
    expect(tiles().map((el) => el.dataset.app)).toEqual(['notion']);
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
      fireEvent.click(screen.getByRole('button', { name: en.galCatMail }));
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

  it('is loaded by the app and documented with its own motion rules (STYLE §5a)', () => {
    expect(read('src/main.tsx')).toContain("import './styles/gallery.css'");
    expect(read('../../../docs/STYLE.md')).toMatch(/### 5a\. The apps gallery \(P11-F7\)/);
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

  it('draws its filter chips with the shared chip, and keeps the focus ring on them', () => {
    const ui = read('src/styles/ui.css');
    expect(ui).toMatch(/\.chip,\s*\.gallery-chip\s*\{/);
    expect(css).not.toMatch(/outline:\s*(?:none|0)/);
  });
});

describe('the gallery on the Connected apps screen', () => {
  it('comes after the search and before the address on Your apps, and Set up opens the own sign-ins', async () => {
    render(
      <ConnectionsScreen bridge={createMockBridge()} onClose={vi.fn()} />,
    );
    const panel = must(document.querySelector<HTMLElement>('[data-group="apps"]'), 'apps panel');
    expect(within(panel.firstElementChild as HTMLElement).getByRole('searchbox', { name: en.galSearchLabel })).toBeInTheDocument();
    expect(panel.lastElementChild).toHaveClass('connections-add-fold');
    expect(panel.lastElementChild?.previousElementSibling).toHaveClass('gallery');
    fireEvent.click(within(tile('github')).getByRole('button'));
    await waitFor(() => expect(screen.getByRole('tab', { name: en.connGroupOwn })).toHaveAttribute('aria-selected', 'true'));
    expect(document.querySelector('[data-group="own"]')).not.toHaveAttribute('hidden');
  });

  it('connects a checked app from its tile and then shows it Connected', async () => {
    render(
      <ConnectionsScreen bridge={createMockBridge()} onClose={vi.fn()} />,
    );
    const button = within(tile('linear')).getByRole('button');
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'));
    fireEvent.click(button);
    await waitFor(() => expect(within(tile('linear')).getByText(en.connConnected)).toBeInTheDocument());
  });
});
