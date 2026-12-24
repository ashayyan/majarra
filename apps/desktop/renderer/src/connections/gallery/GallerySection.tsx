import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { CATALOGUE_QUERY_MAX, type ConnectionView, type MajarraBridge } from '../../bridge';
import { fillTemplate } from '../../galaxy/model';
import { useT, type MessageKey } from '../../i18n';
import { useReducedMotion } from '../../motion/reducedMotion';
import { searchCatalogue } from '../catalogueApi';
import { GALLERY_APPS, GALLERY_CATEGORIES, type GalleryApp, type GalleryCategory, type OwnApp } from './galleryApps';
import { AppLogo } from './AppLogo';
import { CATEGORY_NAME, filterApps, statusByUrl, tileState, tileUrl, type TileState } from './galleryModel';

/** The first-open stagger: each tile waits this much more than the one before, up to STAGGER_CAP. */
export const GALLERY_STAGGER_MS = 12;
export const GALLERY_STAGGER_CAP = 12;
/** One tile's rise; with the longest wait the whole entrance ends inside 400 ms (STYLE §5a). */
export const GALLERY_RISE_MS = 220;
/** Kind chips shown before More (Dec 17 tidy-up: 17 chips were too many to scan). */
export const GALLERY_CHIPS_SHOWN = 4;

/** The quick fade the grid makes when the search or the category changes. */
export const GALLERY_FILTER_MS = 160;

interface GallerySectionProps {
  bridge: MajarraBridge;
  /** The words in the search box above. */
  query: string;
  /** The id the note about where the apps come from gets, so the search box can point at it. */
  noteId?: string;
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

/** The company has a server a person can sign in to; the others are only named. */
const hasWayIn = (app: GalleryApp): boolean => app.connect.kind !== 'none';

const END_WORDS: Readonly<Record<TileState, MessageKey>> = {
  connected: 'connConnected',
  needs_sign_in: 'connReconnect',
  connect: 'connConnect',
  set_up: 'galSetUp',
  unavailable: 'galUnavailable',
};

const ACTION_NAME: Readonly<Record<Exclude<TileState, 'connected'>, MessageKey>> = {
  needs_sign_in: 'galReconnectName',
  connect: 'catConnectName',
  set_up: 'galSetUpName',
  unavailable: 'galUnavailable',
};

/**
 * The gallery of main apps (P11-F7): a row per app with its logo, name and what a bot can do with
 * it, grouped by kind. The row itself is the button, and pressing it is the real way in: the app's
 * own section, Connect through the checked list, or Connect through the company's own registry entry
 * (looked up on this device first). Apps with no way in yet are named in one line under their kind.
 * Motion: a short rise on first open, and a fade when the words or the kind change.
 */
export function GallerySection({ bridge, query, noteId, connections, pending, onConnect, onOpenOwn, error, apps = GALLERY_APPS }: GallerySectionProps) {
  const t = useT();
  const still = useReducedMotion();
  const ids = { title: useId() };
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
  // Dec 17 tidy-up: the first kinds, then More. The picked kind always keeps its chip in view.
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

  const filtering = query.trim() !== '' || category !== 'all';
  const busy = pending !== null || looking !== null;

  /** What the end of a row says: its state, or what pressing the row does. */
  const endWords = (app: GalleryApp, state: TileState): string => {
    const url = tileUrl(app);
    if (looking === app.id) return t('galLookingUp');
    if (pending !== null && pending === url) return t('connConnecting');
    return t(END_WORDS[state]);
  };

  let index = 0;

  return (
    <section className="gallery" aria-labelledby={ids.title} data-motion={still ? 'still' : 'move'}>
      <div className="catalogue-head">
        <h3 id={ids.title} className="catalogue-title">
          {t('galTitle')}
        </h3>
        <p className="app-part-intro">{t('galIntro')}</p>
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

      <p className={filtering ? 'gallery-count' : 'sr-only'} aria-live="polite" data-gallery-count="true">
        {fillTemplate(t('galShowing'), { shown: String(shown), total: String(apps.length) })}
      </p>

      {shown === 0 ? (
        <p className="connections-empty" data-gallery-empty="true">
          {fillTemplate(t('galNoMatch'), { query: query.trim() })}
        </p>
      ) : (
        <div className="gallery-groups" ref={groupsRef} data-intro={intro || undefined}>
          {groups.map((group) => (
            <div key={group.category} className="gallery-group" data-group-category={group.category}>
              <h4 className="gallery-group-title" id={`${ids.title}-${group.category}`}>
                {t(CATEGORY_NAME[group.category])}
              </h4>
              {group.apps.some(hasWayIn) && (
                <ul className="gallery-grid" aria-labelledby={`${ids.title}-${group.category}`}>
                  {group.apps.filter(hasWayIn).map((app) => {
                    const state = tileState(app, statuses);
                    const url = tileUrl(app);
                    const words = (url !== null && error?.url === url && error.words) || (lookupError?.id === app.id && lookupError.words) || null;
                    const checked = app.connect.kind === 'own' || app.connect.kind === 'vetted';
                    const style: Style = { '--i': Math.min(index++, GALLERY_STAGGER_CAP) };
                    const purposeId = `${ids.title}-${app.id}`;
                    const inside = (
                      <>
                        <AppLogo id={app.id} name={app.name} />
                        <span className="gallery-words">
                          <span className="gallery-name">
                            <bdi>{app.name}</bdi>
                            {checked && <span className="gallery-checked">{t('galChecked')}</span>}
                          </span>
                          <span className="gallery-purpose" id={purposeId}>
                            {t(app.purpose)}
                          </span>
                        </span>
                        <span className="gallery-end">{endWords(app, state)}</span>
                      </>
                    );
                    return (
                      <li key={app.id} className="gallery-item" data-app={app.id} data-state={state} data-kind={app.connect.kind} style={style}>
                        {state === 'connected' ? (
                          <div className="gallery-row">{inside}</div>
                        ) : (
                          <button
                            type="button"
                            className="gallery-row"
                            disabled={state !== 'set_up' && busy}
                            aria-label={fillTemplate(t(ACTION_NAME[state]), { name: app.name })}
                            aria-describedby={purposeId}
                            onClick={() => press(app)}
                          >
                            {inside}
                          </button>
                        )}
                        {words && (
                          <p className="connections-error gallery-error" role="alert">
                            {words}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {!group.apps.every(hasWayIn) && (
                <div className="gallery-later">
                  <span id={`${ids.title}-${group.category}-later`}>{t('galUnavailable')}</span>
                  <ul aria-labelledby={`${ids.title}-${group.category}-later`}>
                    {group.apps
                      .filter((app) => !hasWayIn(app))
                      .map((app) => (
                        <li key={app.id} data-app={app.id} data-state="unavailable" data-kind={app.connect.kind} title={`${t(app.purpose)} ${t('galUnavailableWhy')}`}>
                          <bdi>{app.name}</bdi>
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <p id={noteId} className="field-hint">
        {t('galSourceNote')}
      </p>
    </section>
  );
}
