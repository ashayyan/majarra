import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { AuditEntry, BotSummary, MajarraBridge, RoomSummary, ThreadSummary } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type Locale } from '../i18n';
import { Dunes, PixelIcon, Starfield, Suhail, motionStyle, useReducedMotion } from '../sprites';
import { Skeleton } from '../states/Skeleton';
import { SuhailNote } from '../states/SuhailNote';
import { formatRunTime } from '../usage/format';
import { saveAuditCopy, type SaveCopyResult } from './api';
import {
  KIND_FILTERS,
  LIVE_MAX,
  NO_FILTER,
  dayLabel,
  describeEntry,
  filterPayload,
  groupByDay,
  type LinePart,
  type LiveStep,
  type LogFilter,
} from './model';
import { useLogbook } from './useLogbook';

interface LogbookScreenProps {
  bridge: MajarraBridge;
  /** Bots from bot.list, to name an entry's planet and to filter by it; null until known. */
  bots: readonly BotSummary[] | null;
  rooms: readonly RoomSummary[] | null;
  /** Rail threads: which bot a run belongs to on the road. */
  threads: readonly ThreadSummary[];
  /** Back to the conversation (the button, or Esc anywhere in the screen). */
  onClose: () => void;
  /** The filter it opens with (tests). Default: everything. */
  initialFilter?: LogFilter;
}

/**
 * Logbook (P4-F1): the audit log (P4-B3) as a caravan's logbook. Entries newest first, grouped
 * by local day, each with its time, kind (icon and words), the planet or constellation involved
 * and a short summary main already redacted. Filters by kind and planet, pages older entries,
 * and while open shows new entries at the top and every run's current step "on the road".
 * "Save a copy" asks main to write the entries shown as JSON through its own save dialog.
 */
export function LogbookScreen({ bridge, bots, rooms, threads, onClose, initialFilter = NO_FILTER }: LogbookScreenProps) {
  const t = useT();
  const titleId = useId();
  const log = useLogbook(bridge, threads, initialFilter);
  const heading = useRef<HTMLHeadingElement>(null);
  // Opened from the palette or the run panel: start reading at the screen's title.
  useEffect(() => heading.current?.focus(), []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault();
      onClose();
    }
  };

  const names = { bots: new Map((bots ?? []).map((b) => [b.id, b])), rooms: new Map((rooms ?? []).map((r) => [r.id, r])) };
  const filtered = log.filter.kind !== 'all' || log.filter.botId !== null;

  return (
    <section className="logbook" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <header className="logbook-head">
        <div className="logbook-head-words">
          <div className="logbook-title-row">
            <h2 id={titleId} className="logbook-title" ref={heading} tabIndex={-1}>
              {t('logTitle')}
            </h2>
            <LiveMarker />
          </div>
          <p className="sand small">{t('logIntro')}</p>
        </div>
        <button type="button" className="btn btn-ghost logbook-back" onClick={onClose} aria-keyshortcuts="Escape">
          <PixelIcon name="chevron" scale={2} className="logbook-back-mark" />
          {t('logBack')}
        </button>
      </header>

      <Filters filter={log.filter} onFilter={log.setFilter} bots={bots ?? []} />

      {log.live.length > 0 && <OnTheRoad steps={log.live} names={names} />}

      {log.status === 'loading' && (
        <div className="logbook-loading">
          <p role="status" className="sand small">
            {t('logLoading')}
          </p>
          <Skeleton variant="list" />
        </div>
      )}

      {log.status === 'error' && (
        <SuhailNote
          action={
            <button type="button" className="btn btn-ghost" onClick={log.reload}>
              {t('logRetry')}
            </button>
          }
        >
          <p className="suhail-note-text">{t('logError')}</p>
        </SuhailNote>
      )}

      {log.status === 'ready' &&
        (log.entries.length === 0 ? (
          filtered ? (
            <p className="logbook-none sand">{t('logFilteredEmpty')}</p>
          ) : (
            <LogbookEmpty />
          )
        ) : (
          <>
            <SaveCopy bridge={bridge} entries={log.entries} filter={log.filter} />
            <Entries entries={log.entries} fresh={log.fresh} names={names} />
            <Older hasMore={log.hasMore} state={log.older} onMore={log.loadOlder} />
          </>
        ))}

      <p role="status" aria-live="polite" className="sr-only">
        {log.arrived > 0 ? fillTemplate(t('logNewAnnounce'), { count: String(log.arrived) }) : ''}
      </p>
    </section>
  );
}

/* ---------- Live marker ---------- */

/** "Live": a gold lamp that steps on and off while the screen listens; it holds still under reduced motion. */
function LiveMarker() {
  const t = useT();
  const still = useReducedMotion();
  return (
    <p className="logbook-live" data-motion={still ? 'still' : 'step'} title={t('logLiveHint')}>
      <span className="logbook-live-lamp" aria-hidden="true" style={motionStyle(still)} />
      <span>{t('logLive')}</span>
      <span className="sr-only">{t('logLiveHint')}</span>
    </p>
  );
}

/* ---------- Filters ---------- */

function Filters({ filter, onFilter, bots }: { filter: LogFilter; onFilter: (f: LogFilter) => void; bots: readonly BotSummary[] }) {
  const t = useT();
  const kindId = useId();
  const botId = useId();
  return (
    <div role="group" aria-label={t('logFilters')} className="logbook-filters">
      <div className="logbook-filter">
        <span id={kindId} className="logbook-filter-label">
          {t('logFilterKind')}
        </span>
        <div role="group" aria-labelledby={kindId} className="logbook-chips">
          {KIND_FILTERS.map((k) => (
            <button
              key={k.id}
              type="button"
              className="logbook-chip"
              aria-pressed={filter.kind === k.id}
              onClick={() => onFilter({ ...filter, kind: k.id })}
            >
              {t(k.label)}
            </button>
          ))}
        </div>
      </div>
      {bots.length > 0 && (
        <div className="logbook-filter">
          <span id={botId} className="logbook-filter-label">
            {t('logFilterBot')}
          </span>
          <div role="group" aria-labelledby={botId} className="logbook-chips">
            <button
              type="button"
              className="logbook-chip"
              aria-pressed={filter.botId === null}
              onClick={() => onFilter({ ...filter, botId: null })}
            >
              {t('logBotAll')}
            </button>
            {bots.map((b) => (
              <button
                key={b.id}
                type="button"
                className="logbook-chip"
                aria-pressed={filter.botId === b.id}
                onClick={() => onFilter({ ...filter, botId: b.id })}
              >
                <span className="speaker-planet" data-planet={b.avatar} aria-hidden="true" />
                <bdi>{b.name}</bdi>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Save a copy ---------- */

function SaveCopy({ bridge, entries, filter }: { bridge: MajarraBridge; entries: readonly AuditEntry[]; filter: LogFilter }) {
  const t = useT();
  const noteId = useId();
  const [state, setState] = useState<SaveCopyResult | { status: 'saving' } | null>(null);
  const saving = state?.status === 'saving';
  const save = () => {
    const newest = entries[0];
    const oldest = entries.at(-1);
    if (saving || !newest || !oldest) return;
    setState({ status: 'saving' });
    void saveAuditCopy(bridge, { from: oldest.id, through: newest.id, ...filterPayload(filter) }).then(setState);
  };
  return (
    <div className="logbook-save">
      <button type="button" className="btn btn-ghost logbook-save-btn" aria-describedby={noteId} aria-disabled={saving} onClick={save}>
        {saving ? t('logSaving') : t('logSave')}
      </button>
      <p id={noteId} className="logbook-save-note sand small">
        {t('logSaveNote')}
      </p>
      <p role="status" className="logbook-save-status small" data-status={state?.status}>
        {state?.status === 'saved' && fillTemplate(t('logSaved'), { count: String(state.count) })}
        {state?.status === 'failed' && t('logSaveFailed')}
      </p>
    </div>
  );
}

/* ---------- Names ---------- */

interface Names {
  bots: ReadonlyMap<string, BotSummary>;
  rooms: ReadonlyMap<string, RoomSummary>;
}

/** The planet or constellation an entry or step names, in its colour; a gone one says so. */
function Who({ botId, roomId, names, chat = false }: { botId: string | null; roomId: string | null; names: Names; chat?: boolean }) {
  const t = useT();
  if (botId !== null) {
    const bot = names.bots.get(botId);
    return (
      <span className="logbook-who">
        <span className="speaker-planet" data-planet={bot?.avatar ?? 'none'} aria-hidden="true" />
        {bot ? <bdi>{bot.name}</bdi> : <span className="logbook-gone">{t('logWhoGoneBot')}</span>}
      </span>
    );
  }
  if (roomId !== null) {
    const room = names.rooms.get(roomId);
    return (
      <span className="logbook-who">
        <PixelIcon name="stars" scale={2} />
        {room ? <bdi>{room.name}</bdi> : <span className="logbook-gone">{t('logWhoGoneRoom')}</span>}
      </span>
    );
  }
  return chat ? <span className="logbook-who">{t('logWhoChat')}</span> : null;
}

/** A translated template with each {slot} isolated in its own direction (names, tool names). */
function Line({ template, parts }: { template: string; parts: Readonly<Record<string, LinePart>> }) {
  const pieces = template.split(/(\{\w+\})/);
  return (
    <>
      {pieces.map((piece, i) => {
        const slot = /^\{(\w+)\}$/.exec(piece)?.[1];
        const part = slot === undefined ? undefined : parts[slot];
        if (!part) return piece;
        return (
          <bdi key={i} className={part.ltr ? 'logbook-code' : 'logbook-name'} dir={part.ltr ? 'ltr' : undefined} translate={part.ltr ? 'no' : undefined}>
            {part.text}
          </bdi>
        );
      })}
    </>
  );
}

/**
 * Engine text (a tool's target): left to right inside, but the line sits at the start of the
 * reading direction, so in Arabic it hangs from the right like the words above it.
 */
function Detail({ text }: { text: string }) {
  return (
    <p className="logbook-detail">
      <bdi dir="ltr" translate="no">
        {text}
      </bdi>
    </p>
  );
}

/* ---------- On the road now ---------- */

function OnTheRoad({ steps, names }: { steps: readonly LiveStep[]; names: Names }) {
  const t = useT();
  const titleId = useId();
  return (
    <section className="logbook-road" aria-labelledby={titleId}>
      <h3 id={titleId} className="logbook-road-title">
        {t('logNowTitle')}
      </h3>
      <ul className="logbook-road-list">
        {steps.slice(0, LIVE_MAX).map((s) => (
          <li key={s.runId} className="logbook-road-step" data-kind={s.kind}>
            <span className="logbook-mark" aria-hidden="true">
              {s.kind === 'approval' ? <Suhail scale={1} state="idle" reducedMotion /> : <PixelIcon name="other" scale={2} />}
            </span>
            <Who botId={s.botId} roomId={null} names={names} chat />
            <span className="logbook-road-what">
              <Line template={t(s.kind === 'approval' ? 'logNowWaiting' : 'logNowUsing')} parts={{ tool: { text: s.tool, ltr: true } }} />
            </span>
            {s.target && <Detail text={s.target} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- Entries ---------- */

const ENTRY = '[data-entry]';

function Entries({ entries, fresh, names }: { entries: readonly AuditEntry[]; fresh: ReadonlySet<number>; names: Names }) {
  const t = useT();
  const locale = useLocale();
  const hintId = useId();
  const still = useReducedMotion();
  const list = useRef<HTMLDivElement>(null);
  // Roving tab stop: one entry is in the tab order; the arrows move it.
  const [current, setCurrent] = useState<number | null>(null);
  const focusId = current !== null && entries.some((e) => e.id === current) ? current : (entries[0]?.id ?? null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(list.current?.querySelectorAll<HTMLElement>(ENTRY) ?? [])];
    const at = items.findIndex((el) => el === document.activeElement);
    if (at < 0) return;
    const next =
      e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const el = items[Math.max(0, Math.min(items.length - 1, next))];
    if (!el) return;
    setCurrent(Number(el.dataset.entry));
    el.focus();
  };

  const days = groupByDay(entries);
  return (
    <div
      ref={list}
      className="logbook-days"
      role="region"
      aria-label={t('logListLabel')}
      aria-describedby={hintId}
      data-motion={still ? 'still' : 'step'}
      onKeyDown={onKeyDown}
    >
      <p id={hintId} className="sr-only">
        {t('logKeysHint')}
      </p>
      {days.map((d) => (
        <Day key={d.day || 'unknown'} day={d.day} entries={d.entries} fresh={fresh} names={names} locale={locale} focusId={focusId} onFocusEntry={setCurrent} />
      ))}
    </div>
  );
}

function Day({
  day,
  entries,
  fresh,
  names,
  locale,
  focusId,
  onFocusEntry,
}: {
  day: string;
  entries: readonly AuditEntry[];
  fresh: ReadonlySet<number>;
  names: Names;
  locale: Locale;
  focusId: number | null;
  onFocusEntry: (id: number) => void;
}) {
  const t = useT();
  const headId = useId();
  return (
    <section className="logbook-day" aria-labelledby={headId}>
      <h3 id={headId} className="logbook-day-title">
        <span className="logbook-day-star" aria-hidden="true" />
        {dayLabel(day, locale)}
      </h3>
      <ol className="logbook-entries">
        {entries.map((entry) => {
          const words = describeEntry(entry, locale);
          return (
            <li
              key={entry.id}
              className="logbook-entry"
              data-entry={entry.id}
              data-kind={entry.kind}
              data-fresh={fresh.has(entry.id) ? 'true' : undefined}
              tabIndex={entry.id === focusId ? 0 : -1}
              onFocus={() => onFocusEntry(entry.id)}
            >
              <time className="logbook-time" dateTime={entry.at}>
                {formatRunTime(entry.at, locale)}
              </time>
              <span className="logbook-mark" aria-hidden="true">
                <PixelIcon name={words.icon} scale={2} />
              </span>
              <div className="logbook-body">
                <p className="logbook-line">
                  <Line template={t(words.template)} parts={words.parts} />
                </p>
                <p className="logbook-meta">
                  <span className="logbook-tag">{t(words.tag)}</span>
                  <Who botId={entry.botId} roomId={entry.roomId} names={names} />
                </p>
                {words.detail && <Detail text={words.detail} />}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Older({ hasMore, state, onMore }: { hasMore: boolean; state: 'idle' | 'loading' | 'error'; onMore: () => void }) {
  const t = useT();
  if (!hasMore) return <p className="logbook-end sand small">{t('logEnd')}</p>;
  return (
    <div className="logbook-older">
      <button type="button" className="btn btn-ghost" aria-disabled={state === 'loading'} onClick={() => state !== 'loading' && onMore()}>
        {state === 'loading' ? t('logLoadingOlder') : t('logOlder')}
      </button>
      {state === 'error' && (
        <p role="alert" className="logbook-older-error small">
          {t('logOlderError')}
        </p>
      )}
    </div>
  );
}

/* ---------- Empty ---------- */

/** Nothing written yet (docs/UX.md §4): Suhail low over the dunes, an open page, one sentence. */
function LogbookEmpty() {
  const t = useT();
  const still = useReducedMotion();
  return (
    <div className="logbook-empty">
      <div className="logbook-empty-sky" aria-hidden="true">
        <Starfield scale={4} className="logbook-empty-stars" />
        <div className="logbook-empty-star" style={motionStyle(still)}>
          <Suhail scale={4} />
        </div>
        <Dunes scale={4} className="logbook-empty-dunes" />
      </div>
      <div className="logbook-empty-words">
        <h3 className="logbook-empty-title">{t('logEmptyTitle')}</h3>
        <p className="sand">{t('logEmptyHint')}</p>
      </div>
    </div>
  );
}
