import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { CATALOGUE_QUERY_MAX, type ConnectionView, type MajarraBridge } from '../../bridge';
import { fillTemplate } from '../../galaxy/model';
import { useT } from '../../i18n';
import { useReducedMotion } from '../../sprites/motion';
import { searchCatalogue } from '../catalogueApi';
import { GALLERY_APPS, GALLERY_CATEGORIES, type GalleryApp, type GalleryCategory, type OwnApp } from './galleryApps';
import { CATEGORY_NAME, filterApps, lettermark, statusByUrl, tileState, tileUrl, tintable, type TileState } from './galleryModel';
import { GALLERY_LOGOS } from './logos';

/** The first-open stagger: each tile waits this much more than the one before, up to STAGGER_CAP. */
export const GALLERY_STAGGER_MS = 12;
export const GALLERY_STAGGER_CAP = 12;
/** One tile's rise; with the longest wait the whole entrance ends inside 400 ms (STYLE §5a). */
export const GALLERY_RISE_MS = 220;
/** Kind chips shown before More (Dec 17 tidy-up: 17 chips were too many to scan). */
export const GALLERY_CHIPS_SHOWN = 6;

/** The quick fade the grid makes when the search or the category changes. */
export const GALLERY_FILTER_MS = 160;

interface GallerySectionProps {
  bridge: MajarraBridge;
  /** The person's connections, for Connected and Needs sign-in. Names and states only. */
  connections: readonly ConnectionView[];
  /** The address a sign-in is open for, or null; main allows one at a time. */
  pending: string | null;
  /** Start the sign-in to this address in the person's own browser, as the address form does. */
  onConnect: (url: string, name: string) => void;
  /** Open the app's own section (Google, GitHub or Slack). */
  onOpenOwn: (app: OwnApp) => void;
  /** Why the last Connect from the gallery failed, by server address. */
  error: { url: string; words: string } | null;
  /** For tests: the apps to show. */
  apps?: readonly GalleryApp[];
}

type Style = CSSProperties & Record<`--${string}`, string | number>;

function Logo({ app }: { app: GalleryApp }) {
  const logo = GALLERY_LOGOS[app.id];
  if (!logo) {
    return (
      <span className="gallery-logo gallery-letter" aria-hidden="true">
        {lettermark(app.name)}
      </span>
    );
  }
  const tint = tintable(logo.hex);
  return (
    <span className="gallery-logo" aria-hidden="true" style={tint ? ({ '--brand': `#${logo.hex}` } as Style) : undefined}>
      <svg className="gallery-logo-mark" viewBox="0 0 24 24" focusable="false">
        <path d={logo.path} />
      </svg>
      {tint && (
        <svg className="gallery-logo-tint" viewBox="0 0 24 24" focusable="false" data-tint="true">
          <path d={logo.path} />
        </svg>
      )}
    </span>
  );
}

/**
 * The gallery of main apps (P11-F7): a tile per app with its logo, name and what a bot can do with
 * it, grouped by kind, with a search box and category chips. Each tile's action is the real way in:
 * the app's own section, Connect through the checked list, Connect through the company's own
 * registry entry (looked up on this device first), or a plain "Not available yet". Motion is the one
 * exception STYLE §5a allows: a short rise on first open, a hover lift, and a fade on filtering.
 */
export function GallerySection({ bridge, connections, pending, onConnect, onOpenOwn, error, apps = GALLERY_APPS }: GallerySectionProps) {
  const t = useT();
  const still = useReducedMotion();
  const ids = { title: useId(), search: useId(), note: useId() };
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<GalleryCategory | 'all'>('all');
  /** The registry tile whose name is being looked up on this device. */
  const [looking, setLooking] = useState<string | null>(null);
  const [lookupError, setLookupError] = useState<{ id: string; words: string } | null>(null);
  /** The first-open rise runs once; later filtering only fades. */
  const [intro, setIntro] = useState(!still);
  const alive = useRef(true);
  const groupsRef = useRef<HTMLDivElement>(null);
  const firstFilter = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!intro) return;
    const timer = setTimeout(() => setIntro(false), GALLERY_STAGGER_CAP * GALLERY_STAGGER_MS + GALLERY_RISE_MS + 40);
    return () => clearTimeout(timer);
  }, [intro]);

  // A filter change fades the grid in quickly (opacity only), so tiles never jump in or out.
  useEffect(() => {
    if (firstFilter.current) {
      firstFilter.current = false;
      return;
    }
    const node = groupsRef.current;
    if (still || !node || typeof node.animate !== 'function') return;
    node.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: GALLERY_FILTER_MS, easing: 'cubic-bezier(.2, 0, 0, 1)' });
  }, [query, category, still]);

  const statuses = useMemo(() => statusByUrl(connections), [connections]);
  const groups = useMemo(() => filterApps(apps, query, category), [apps, query, category]);
  const shown = groups.reduce((n, g) => n + g.apps.length, 0);
  const present = useMemo(() => GALLERY_CATEGORIES.filter((c) => apps.some((a) => a.category === c)), [apps]);
  // Dec 17 tidy-up: six kinds, then More. The picked kind always keeps its chip in view.
  const [allChips, setAllChips] = useState(false);
  const chips = allChips
    ? present
    : present.filter((c, i) => i < GALLERY_CHIPS_SHOWN || c === category);

  const connectRegistry = async (app: GalleryApp) => {
    if (app.connect.kind !== 'registry') return;
    const name = app.connect.name;
    setLookupError(null);
    setLooking(app.id);
    const result = await searchCatalogue(bridge, { query: name.slice(0, CATALOGUE_QUERY_MAX), offset: 0, limit: 20 });
    if (!alive.current) return;
    setLooking(null);
    if (!result.ok) {
      setLookupError({ id: app.id, words: t('galLookupFailed') });
      return;
    }
    const hit = result.value.entries.find((e) => e.id === name);
    if (!hit) {
      setLookupError({ id: app.id, words: fillTemplate(t('galNotInList'), { name: app.name }) });
      return;
    }
    onConnect(hit.url, app.name);
  };

  const press = (app: GalleryApp) => {
    setLookupError(null);
    if (app.connect.kind === 'own') onOpenOwn(app.connect.app);
    else if (app.connect.kind === 'vetted') onConnect(app.connect.url, app.name);
    else if (app.connect.kind === 'registry') void connectRegistry(app);
  };

  const busy = pending !== null || looking !== null;

  const action = (app: GalleryApp, state: TileState) => {
    const url = tileUrl(app);
    switch (state) {
      case 'unavailable':
        return (
          <span className="gallery-unavailable" title={fillTemplate(t('galUnavailableName'), { name: app.name })}>
            {t('galUnavailable')}
          </span>
        );
      case 'connected':
        return (
          <span className="connection-tag" data-status="connected">
            {t('connConnected')}
          </span>
        );
      case 'set_up':
        return (
          <button type="button" className="btn btn-ghost" aria-label={fillTemplate(t('galSetUpName'), { name: app.name })} onClick={() => press(app)}>
            {t('galSetUp')}
          </button>
        );
      case 'needs_sign_in':
      case 'connect': {
        const label =
          looking === app.id ? t('galLookingUp') : pending !== null && pending === url ? t('connConnecting') : t(state === 'connect' ? 'connConnect' : 'connReconnect');
        return (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            aria-disabled={busy || undefined}
            aria-label={fillTemplate(t(state === 'connect' ? 'catConnectName' : 'galReconnectName'), { name: app.name })}
            onClick={() => press(app)}
          >
            {label}
          </button>
        );
      }
    }
  };

  let index = 0;

  return (
    <section className="gallery" aria-labelledby={ids.title} data-motion={still ? 'still' : 'move'}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('galTitle')}
        </h3>
        <p className="sand small">{t('galIntro')}</p>
      </div>

      <div className="connections-field">
        <label className="field-label" htmlFor={ids.search}>
          {t('galSearchLabel')}
        </label>
        <input
          id={ids.search}
          className="connections-input"
          type="search"
          dir="auto"
          autoComplete="off"
          spellCheck={false}
          maxLength={CATALOGUE_QUERY_MAX}
          placeholder={t('galSearchPlaceholder')}
          value={query}
          aria-describedby={ids.note}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Esc clears the words first; with none, it closes the screen as elsewhere.
            if (e.key === 'Escape' && query !== '') {
              e.preventDefault();
              setQuery('');
            }
          }}
        />
        <p id={ids.note} className="field-hint">
          {t('galSourceNote')}
        </p>
      </div>

      <div className="gallery-chips" role="group" aria-label={t('galCategoriesLabel')}>
        {(['all', ...chips] as const).map((c) => (
          <button
            key={c}
            type="button"
            className="gallery-chip"
            data-category={c}
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
          >
            {c === 'all' ? t('galAll') : t(CATEGORY_NAME[c])}
          </button>
        ))}
        {present.length > GALLERY_CHIPS_SHOWN && (
          <button type="button" className="gallery-chip gallery-chip-more" aria-expanded={allChips} onClick={() => setAllChips((o) => !o)}>
            {t(allChips ? 'galFewerKinds' : 'galMoreKinds')}
          </button>
        )}
      </div>

      <p className="sand small" aria-live="polite" data-gallery-count="true">
        {fillTemplate(t('galShowing'), { shown: String(shown), total: String(apps.length) })}
      </p>

      {shown === 0 ? (
        <p className="connections-empty sand" data-gallery-empty="true">
          {fillTemplate(t('galNoMatch'), { query: query.trim() })}
        </p>
      ) : (
        <div className="gallery-groups" ref={groupsRef} data-intro={intro || undefined}>
          {groups.map((group) => (
            <div key={group.category} className="gallery-group" data-group-category={group.category}>
              <h4 className="gallery-group-title" id={`${ids.title}-${group.category}`}>
                {t(CATEGORY_NAME[group.category])}
              </h4>
              <ul className="gallery-grid" aria-labelledby={`${ids.title}-${group.category}`}>
                {group.apps.map((app) => {
                  const state = tileState(app, statuses);
                  const url = tileUrl(app);
                  const words = (url !== null && error?.url === url && error.words) || (lookupError?.id === app.id && lookupError.words) || null;
                  const checked = app.connect.kind === 'own' || app.connect.kind === 'vetted';
                  const style: Style = { '--i': Math.min(index++, GALLERY_STAGGER_CAP) };
                  return (
                    <li key={app.id} className="gallery-tile" data-app={app.id} data-state={state} data-kind={app.connect.kind} style={style}>
                      <Logo app={app} />
                      <div className="gallery-words">
                        <span className="gallery-name">
                          <bdi>{app.name}</bdi>
                          {checked && <span className="gallery-checked">{t('galChecked')}</span>}
                        </span>
                        <span className="gallery-purpose">{t(app.purpose)}</span>
                      </div>
                      <div className="gallery-action">{action(app, state)}</div>
                      {words && (
                        <p className="connections-error gallery-error" role="alert">
                          {words}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
