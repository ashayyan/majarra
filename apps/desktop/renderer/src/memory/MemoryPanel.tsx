import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { listBots, MEMORY_TEXT_MAX, type BotSummary, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { LOCALE_DIR, useLocale, useT, type MessageKey } from '../i18n';
import { SHORTCUTS } from '../keymap/keymap';
import { Keys } from '../palette/CommandPalette';
import { Planet, SaduBand, Suhail, useReducedMotion } from '../sprites';
import { Skeleton } from '../states/Skeleton';
import { SuhailNote } from '../states/SuhailNote';
import {
  addMemory,
  forgetMemory,
  groupFacts,
  listMemory,
  pinMemory,
  updateMemory,
  type FactEntry,
  type MemoryScope,
} from './api';
import type { RoutineStart } from '../routines/RoutineEditor';
import { recordedDraft } from '../skills/recorded-draft';
import { SkillsSection } from '../skills/SkillsSection';
import { FactItem, type FactMode } from './FactItem';
import { MemoryImport } from './MemoryImport';

/** 'user', or the id of the bot whose memory shows. */
type ScopeKey = 'user' | (string & {});

/** max: the scope's always-read cap in characters (P8-B1). */
type ListState = { state: 'loading' } | { state: 'error' } | { state: 'ready'; entries: FactEntry[]; max: number };

// Latin digits in both languages (BRAND.md §4).
const COUNT_FORMAT = { ar: new Intl.NumberFormat('ar-u-nu-latn'), en: new Intl.NumberFormat('en-US') } as const;

interface MemoryPanelProps {
  bridge: MajarraBridge;
  /** Asks the owner to unmount the panel. Focus is already back on the opener by then. */
  onClose: () => void;
  /** P12-S2: a recording started from the skills section; the panel closes so the person can work. */
  onRecord?: () => void;
  /** P12-S2: try a recorded draft in a new chat's draft. */
  onTry?: (draft: string) => void;
  /** P12-S7: open the routine editor with a tried recording's steps. */
  onRoutine?: (start: RoutineStart) => void;
  /** Dec 17 tidy-up: open the Skills pop-up, where skills are listed; the Skills tab links there. */
  onOpenSkills?: () => void;
}

const toScope = (key: ScopeKey): MemoryScope => (key === 'user' ? { scope: 'user' } : { scope: 'bot', botId: key });

/** Elements Tab can reach inside the sheet, in document order. */
const TABBABLE = 'button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]';

/**
 * Memory panel (P2-F3): what Majarra remembers about you (user scope, read by every bot) and per
 * bot (bot scope). Add a fact, edit one (the old wording stays as an earlier version) or forget
 * one (deleted with every earlier version; no undo, and the question says so). A modal sheet that
 * opens on the inline-start side, where the Sun sits in the rail. Mount it only while open: it
 * remembers what had focus and gives it back on close.
 */

/** Within one scope: what is remembered, or the skills. */
type MemoryView = 'facts' | 'skills';
const VIEWS: readonly MemoryView[] = ['facts', 'skills'];

export function MemoryPanel({ bridge, onClose, onRecord, onTry, onRoutine, onOpenSkills }: MemoryPanelProps) {
  const t = useT();
  const locale = useLocale();
  const still = useReducedMotion();
  const titleId = useId();
  const panelId = useId();
  const addId = useId();
  const addHintId = useId();
  const addCountId = useId();
  const addErrorId = useId();
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  /** data-focus key to move focus to after the next render. */
  const focusNext = useRef<string | null>(null);

  const [bots, setBots] = useState<readonly BotSummary[]>([]);
  const [botsFailed, setBotsFailed] = useState(false);
  const [botsReload, setBotsReload] = useState(0);
  // A recorded draft opens on its bot's tab (P12-S2).
  const [scope, setScope] = useState<ScopeKey>(() => {
    const kept = recordedDraft();
    return kept !== null && kept.phase === 'draft' && kept.botId !== null ? kept.botId : 'user';
  });
  const [showEarlier, setShowEarlier] = useState(false);
  // A recorded draft waits in the skill editor: open where it is.
  const [view, setView] = useState<MemoryView>(() => (recordedDraft()?.phase === 'draft' ? 'skills' : 'facts'));
  const [listReload, setListReload] = useState(0);
  /** The last answer, with the request it answers; an older one shows as loading. */
  const [loaded, setLoaded] = useState<{ key: string; list: Exclude<ListState, { state: 'loading' }> } | null>(null);
  const [mode, setMode] = useState<{ id: string; kind: Exclude<FactMode, 'view'> } | null>(null);
  const [draft, setDraft] = useState('');
  const [blank, setBlank] = useState(false);
  const [busy, setBusy] = useState(false);
  /** A failed action, said by Suhail. */
  const [note, setNote] = useState<MessageKey | null>(null);
  /** Polite confirmation of the last action. */
  const [status, setStatus] = useState('');

  const bot = scope === 'user' ? null : (bots.find((b) => b.id === scope) ?? null);

  useLayoutEffect(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focusNext.current = 'tab:user';
  }, []);

  // Move focus where the last action asked, once the element is on screen.
  useEffect(() => {
    const key = focusNext.current;
    if (!key) return;
    const target = sheet.current?.querySelector<HTMLElement>(`[data-focus="${CSS.escape(key)}"]`);
    if (!target) return;
    focusNext.current = null;
    target.focus();
    if (target instanceof HTMLTextAreaElement) target.setSelectionRange(target.value.length, target.value.length);
  });

  useEffect(() => {
    let live = true;
    void listBots(bridge).then((result) => {
      if (!live) return;
      setBotsFailed(!result.ok);
      if (result.ok) {
        setBots(result.bots);
        // The bot whose memory shows was deleted: fall back to yours.
        setScope((s) => (s === 'user' || result.bots.some((b) => b.id === s) ? s : 'user'));
      }
    });
    return () => {
      live = false;
    };
  }, [bridge, botsReload]);

  const requestKey = `${scope}|${String(showEarlier)}|${String(listReload)}`;
  const list: ListState = loaded?.key === requestKey ? loaded.list : { state: 'loading' };

  useEffect(() => {
    let live = true;
    void listMemory(bridge, toScope(scope), showEarlier).then((result) => {
      if (!live) return;
      setLoaded({
        key: requestKey,
        list: result.ok ? { state: 'ready', entries: groupFacts(result.value.facts), max: result.value.pinned.max } : { state: 'error' },
      });
    });
    return () => {
      live = false;
    };
  }, [bridge, scope, showEarlier, requestKey]);

  const close = () => {
    opener.current?.focus();
    onClose();
  };

  const freshStep = () => {
    setNote(null);
    setStatus('');
  };

  const selectScope = (key: ScopeKey) => {
    if (key === scope) return;
    freshStep();
    setMode(null);
    setBlank(false);
    setScope(key);
  };

  const entries = list.state === 'ready' ? list.entries : [];
  const pinnedUsed = entries.reduce((n, e) => n + (e.fact.pinned ? e.fact.text.length : 0), 0);
  const setEntries = (next: (prev: FactEntry[]) => FactEntry[]) =>
    setLoaded((l) =>
      l?.key === requestKey && l.list.state === 'ready'
        ? { key: l.key, list: { ...l.list, entries: next(l.list.entries) } }
        : l,
    );

  /** The fact is gone in main (edited or forgotten elsewhere): say so and show the list as it is. */
  const goneElsewhere = () => {
    setMode(null);
    setNote('memoryGone');
    setListReload((n) => n + 1);
    focusNext.current = `add`;
  };

  const add = async () => {
    if (busy) return;
    const text = draft.trim();
    freshStep();
    if (text === '') {
      setBlank(true);
      return;
    }
    setBlank(false);
    setBusy(true);
    const result = await addMemory(bridge, toScope(scope), text);
    setBusy(false);
    if (result.ok) {
      setDraft('');
      setEntries((prev) => [{ fact: result.value, earlier: [] }, ...prev]);
      setStatus(t(result.value.pinned ? 'memoryAdded' : 'memoryAddedArchived'));
    } else if (result.code === 'NOT_FOUND' && scope !== 'user') {
      setNote('memoryBotGone');
      setBotsReload((n) => n + 1);
    } else {
      setNote('memoryAddError');
    }
  };

  const save = async (entry: FactEntry, text: string) => {
    const next = text.trim();
    freshStep();
    if (next === '' || next === entry.fact.text) {
      // Nothing changed (or nothing left): no new version. Forget is the way to remove a fact.
      setMode(null);
      focusNext.current = `edit:${entry.fact.id}`;
      return;
    }
    setBusy(true);
    const result = await updateMemory(bridge, entry.fact.id, next);
    setBusy(false);
    if (result.ok) {
      const old = { ...entry.fact, supersededBy: result.value.id };
      setEntries((prev) =>
        prev.map((e) => (e.fact.id === entry.fact.id ? { fact: result.value, earlier: [old, ...e.earlier] } : e)),
      );
      setMode(null);
      setStatus(t('memorySaved'));
      focusNext.current = `edit:${result.value.id}`;
    } else if (result.code === 'NOT_FOUND') {
      goneElsewhere();
    } else {
      setNote('memoryEditError');
    }
  };

  /** P8-B1: always read, or only when a chat is about it. */
  const pin = async (entry: FactEntry) => {
    freshStep();
    setBusy(true);
    const result = await pinMemory(bridge, entry.fact.id, !entry.fact.pinned);
    setBusy(false);
    focusNext.current = `pin:${entry.fact.id}`;
    if (result.ok && result.value.fact !== null) {
      const fact = result.value.fact;
      setEntries((prev) => prev.map((e) => (e.fact.id === fact.id ? { ...e, fact } : e)));
      setStatus(t(fact.pinned ? 'memoryPinned' : 'memoryUnpinned'));
    } else if (result.ok) {
      setNote('memoryPinFull');
    } else if (result.code === 'NOT_FOUND') {
      goneElsewhere();
    } else {
      setNote('memoryPinError');
    }
  };

  const forget = async (entry: FactEntry) => {
    freshStep();
    setBusy(true);
    const result = await forgetMemory(bridge, entry.fact.id);
    setBusy(false);
    if (result.ok) {
      const at = entries.findIndex((e) => e.fact.id === entry.fact.id);
      const neighbour = entries[at + 1] ?? entries[at - 1];
      setEntries((prev) => prev.filter((e) => e.fact.id !== entry.fact.id));
      setMode(null);
      setStatus(t('memoryForgotten'));
      focusNext.current = neighbour ? `edit:${neighbour.fact.id}` : 'add';
    } else if (result.code === 'NOT_FOUND') {
      goneElsewhere();
    } else {
      setNote('memoryForgetError');
    }
  };

  const onSheetKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      // Modal: Tab and Shift+Tab wrap inside the sheet.
      const stops = Array.from(sheet.current?.querySelectorAll<HTMLElement>(TABBABLE) ?? []).filter(
        (el) => el.tabIndex >= 0,
      );
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && (document.activeElement === first || !sheet.current?.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const scopes: readonly ScopeKey[] = ['user', ...bots.map((b) => b.id)];
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const rtl = LOCALE_DIR[locale] === 'rtl';
    const at = scopes.indexOf(scope);
    const to: Record<string, number> = {
      [rtl ? 'ArrowLeft' : 'ArrowRight']: (at + 1) % scopes.length,
      [rtl ? 'ArrowRight' : 'ArrowLeft']: (at - 1 + scopes.length) % scopes.length,
      Home: 0,
      End: scopes.length - 1,
    };
    const index = to[e.key];
    const key = index === undefined ? undefined : scopes[index];
    if (key === undefined) return;
    e.preventDefault();
    selectScope(key);
    focusNext.current = `tab:${key}`;
  };

  const selectView = (next: MemoryView) => {
    if (next === view) return;
    freshStep();
    setMode(null);
    setView(next);
  };
  // Two tabs: either arrow moves to the other one, whatever the direction.
  const onViewKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const next: Record<string, MemoryView> = {
      ArrowRight: view === 'facts' ? 'skills' : 'facts',
      ArrowLeft: view === 'facts' ? 'skills' : 'facts',
      Home: 'facts',
      End: 'skills',
    };
    const to = next[e.key];
    if (!to) return;
    e.preventDefault();
    selectView(to);
    focusNext.current = `view:${to}`;
  };

  const hint = bot ? fillTemplate(t('memoryBotHint'), { name: bot.name }) : t('memoryUserHint');
  const empty = bot ? fillTemplate(t('memoryEmptyBot'), { name: bot.name }) : t('memoryEmptyUser');
  const describedBy = [addHintId, addCountId, blank ? addErrorId : ''].filter(Boolean).join(' ');

  return createPortal(
    <div className="memory-layer">
      <div className="memory-backdrop" data-testid="memory-backdrop" onClick={close} />
      <div
        ref={sheet}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="memory-sheet"
        data-motion={still ? 'still' : 'step'}
        onKeyDown={onSheetKey}
      >
        <header className="memory-head">
          <Suhail scale={3} className="memory-suhail" />
          <h2 id={titleId} className="memory-title">
            {t('memoryTitle')}
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-small memory-close"
            aria-keyshortcuts={SHORTCUTS.cancelRun.aria}
            onClick={close}
          >
            {t('memoryClose')}
            <span aria-hidden="true">
              <Keys keys={SHORTCUTS.cancelRun.keys} />
            </span>
          </button>
        </header>

        <div role="tablist" aria-label={t('memoryScopes')} className="memory-scopes" onKeyDown={onTabKey}>
          <ScopeTab id={`${panelId}-tab-user`} panelId={panelId} focusKey="tab:user" selected={scope === 'user'} onSelect={() => selectScope('user')}>
            <Suhail scale={2} reducedMotion className="scope-sprite" />
            <span className="scope-name">{t('memoryScopeYou')}</span>
          </ScopeTab>
          {bots.map((b) => (
            <ScopeTab
              key={b.id}
              id={`${panelId}-tab-${b.id}`}
              panelId={panelId}
              focusKey={`tab:${b.id}`}
              selected={scope === b.id}
              onSelect={() => selectScope(b.id)}
            >
              <Planet color={b.avatar} scale={2} className="scope-sprite" />
              <span className="scope-name" dir="auto">
                {b.name}
              </span>
            </ScopeTab>
          ))}
        </div>
        <SaduBand className="memory-sadu" scale={1} />

        <div
          id={panelId}
          role="tabpanel"
          aria-labelledby={`${panelId}-tab-${scope}`}
          className="memory-body"
        >
          <p className="memory-hint">{hint}</p>
          {botsFailed && (
            <SuhailNote
              action={
                <button type="button" className="btn btn-ghost btn-small" onClick={() => setBotsReload((n) => n + 1)}>
                  {t('retry')}
                </button>
              }
            >
              <p className="suhail-note-text">{t('memoryBotsError')}</p>
            </SuhailNote>
          )}

          <div role="tablist" aria-label={t('memoryViews')} className="memory-views" onKeyDown={onViewKey}>
            {VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                id={`${panelId}-view-${v}`}
                className="memory-view-tab"
                aria-selected={view === v}
                aria-controls={`${panelId}-view-${v}-panel`}
                tabIndex={view === v ? 0 : -1}
                data-focus={`view:${v}`}
                onClick={() => selectView(v)}
              >
                {t(v === 'facts' ? 'memoryViewFacts' : 'memoryViewSkills')}
              </button>
            ))}
          </div>
          {/* Both stay mounted, so a half-written skill or an open import survives a switch. */}
          <div
            id={`${panelId}-view-facts-panel`}
            role="tabpanel"
            aria-labelledby={`${panelId}-view-facts`}
            className="memory-view"
            hidden={view !== 'facts'}
          >
            <form
              className="memory-add"
              onSubmit={(e) => {
                e.preventDefault();
                void add();
              }}
            >
              <label htmlFor={addId} className="field-label">
                {t('memoryAddLabel')}
              </label>
              <textarea
                id={addId}
                className="memory-input"
                dir="auto"
                rows={2}
                maxLength={MEMORY_TEXT_MAX}
                value={draft}
                data-focus="add"
                aria-invalid={blank || undefined}
                aria-describedby={describedBy}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (blank) setBlank(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void add();
                  }
                }}
              />
              <div className="memory-add-row">
                <p id={addHintId} className="field-hint">
                  {t('memoryAddHint')}
                </p>
                <span id={addCountId} className="field-count num-small" dir="ltr">
                  {fillTemplate(t('memoryCount'), { count: String(draft.length), max: String(MEMORY_TEXT_MAX) })}
                </span>
                <button type="submit" className="btn btn-primary" aria-disabled={busy || undefined}>
                  {t('memoryAdd')}
                </button>
              </div>
              {blank && (
                <p id={addErrorId} className="field-error">
                  {t('memoryBlank')}
                </p>
              )}
            </form>

            <MemoryImport
              bridge={bridge}
              scope={toScope(scope)}
              onAdded={(added) => {
                setStatus(fillTemplate(t('memoryImportAdded'), { count: String(added) }));
                setListReload((n) => n + 1);
              }}
            />

            {note && (
              <SuhailNote>
                <p className="suhail-note-text">{t(note)}</p>
              </SuhailNote>
            )}
            <p role="status" className="memory-status">
              {status}
            </p>

            {list.state === 'loading' && (
              <div className="memory-loading">
                <Skeleton variant="list" />
                <p className="muted small">{t('memoryLoading')}</p>
              </div>
            )}
            {list.state === 'error' && (
              <SuhailNote
                action={
                  <button type="button" className="btn btn-ghost btn-small" onClick={() => setListReload((n) => n + 1)}>
                    {t('retry')}
                  </button>
                }
              >
                <p className="suhail-note-text">{t('memoryListError')}</p>
              </SuhailNote>
            )}
            {list.state === 'ready' && entries.length === 0 && (
              <div className="memory-empty">
                <Suhail scale={3} />
                <p>{empty}</p>
              </div>
            )}
            {list.state === 'ready' && entries.length > 0 && (
              <p className="memory-pinned num-small">
                {fillTemplate(t('memoryPinnedUsage'), { used: COUNT_FORMAT[locale].format(pinnedUsed), max: COUNT_FORMAT[locale].format(list.max) })}
              </p>
            )}
            {list.state === 'ready' && entries.length > 0 && (
              <ol className="memory-facts" aria-label={t('memoryList')}>
                {entries.map((entry) => {
                  const id = entry.fact.id;
                  const factMode: FactMode = mode?.id === id ? mode.kind : 'view';
                  return (
                    <FactItem
                      key={id}
                      entry={entry}
                      mode={factMode}
                      showEarlier={showEarlier}
                      busy={busy}
                      onEdit={() => {
                        freshStep();
                        setMode({ id, kind: 'edit' });
                        focusNext.current = `editbox:${id}`;
                      }}
                      onAskForget={() => {
                        freshStep();
                        setMode({ id, kind: 'confirm' });
                        focusNext.current = `keep:${id}`;
                      }}
                      onBack={() => {
                        focusNext.current = `edit:${id}`;
                        setMode(null);
                      }}
                      onKeep={() => {
                        focusNext.current = `forget:${id}`;
                        setMode({ id, kind: 'edit' });
                      }}
                      onSave={(text) => void save(entry, text)}
                      onForget={() => void forget(entry)}
                      onPin={() => void pin(entry)}
                    />
                  );
                })}
              </ol>
            )}
          </div>
          <div
            id={`${panelId}-view-skills-panel`}
            role="tabpanel"
            aria-labelledby={`${panelId}-view-skills`}
            className="memory-view"
            hidden={view !== 'skills'}
          >
          <SkillsSection
            key={scope}
            bridge={bridge}
            botId={scope === 'user' ? null : scope}
            {...(onRecord ? { onRecord } : {})}
            {...(onTry ? { onTry } : {})}
            {...(onRoutine ? { onRoutine } : {})}
            onOpenSkills={onOpenSkills}
          />
          </div>
        </div>

        {view === 'facts' && (
          <footer className="memory-foot">
            <label className="memory-check">
              <input type="checkbox" checked={showEarlier} onChange={(e) => setShowEarlier(e.target.checked)} />
              <span>{t('memoryShowEarlier')}</span>
            </label>
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

function ScopeTab({
  id,
  panelId,
  focusKey,
  selected,
  onSelect,
  children,
}: {
  id: string;
  panelId: string;
  focusKey: string;
  selected: boolean;
  onSelect: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      id={id}
      className="scope-tab"
      aria-selected={selected}
      aria-controls={panelId}
      tabIndex={selected ? 0 : -1}
      data-focus={focusKey}
      onClick={onSelect}
    >
      {children}
    </button>
  );
}
