import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { AuditEntry, BotSummary, MajarraBridge, RoomSummary, ThreadSummary } from '../bridge';
import { toolWords } from '../chat/toolWords';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { PlanetDot } from '../planets/PlanetDot';
import { motionStyle, useReducedMotion } from '../motion/reducedMotion';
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
  /** Bots from bot.list, to name an entry's bot and to filter by it; null until known. */
  bots: readonly BotSummary[] | null;
  rooms: readonly RoomSummary[] | null;
  /** Rail threads: which bot a run belongs to. */
  threads: readonly ThreadSummary[];
  /** Back to the chat (the button, or Esc anywhere in the screen). */
  onClose: () => void;
  /** The filter it opens with (tests). Default: everything. */
  initialFilter?: LogFilter;
}

/**
 * Logbook (P4-F1): the audit log (P4-B3), one line an entry, newest first, by local day: its time,
 * its kind (an icon, and words for a screen reader), what happened, and the bot or room it names,
 * from a summary main already redacted. One line of filters, older entries on request, and while
 * open new entries come in at the top and every run's current step stands above them.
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
  const blank = log.status === 'ready' && log.entries.length === 0 && !filtered;

  return (
    <section className="view logbook" aria-labelledby={titleId} onKeyDown={onKeyDown}>
      <header className="view-head logbook-head">
        <div>
          <div className="logbook-title-row">
            <h2 id={titleId} ref={heading} tabIndex={-1}>
              {t('logTitle')}
            </h2>
            <LiveMarker />
          </div>
          <p>{t('logIntro')}</p>
        </div>
        <button type="button" className="btn btn-quiet logbook-back" onClick={onClose} aria-keyshortcuts="Escape">
          <LineIcon name="chevron" className="logbook-back-mark" />
          {t('logBack')}
        </button>
      </header>

      {log.live.length > 0 && <HappeningNow steps={log.live} names={names} />}

      {!blank && <Filters bridge={bridge} filter={log.filter} onFilter={log.setFilter} bots={bots ?? []} entries={log.status === 'ready' ? log.entries : []} filtered={filtered} />}

      {log.status === 'loading' && (
        <div className="logbook-loading">
          <p role="status" className="logbook-end">
            {t('logLoading')}
          </p>
          <Skeleton variant="list" />
        </div>
      )}

      {log.status === 'error' && (
        <SuhailNote
          action={
            <button type="button" className="btn" onClick={log.reload}>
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
            <p className="logbook-end">{t('logFilteredEmpty')}</p>
          ) : (
            <LogbookEmpty />
          )
        ) : (
          <>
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

/** "Live": a small lamp that breathes while the screen listens; it holds still under reduced motion. */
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

interface FiltersProps {
  bridge: MajarraBridge;
  filter: LogFilter;
  onFilter: (f: LogFilter) => void;
  bots: readonly BotSummary[];
  /** The entries shown: what "Save a copy" writes. */
  entries: readonly AuditEntry[];
  filtered: boolean;
}

/** One line: what kind, which bot, and a copy of what they leave. */
function Filters({ bridge, filter, onFilter, bots, entries, filtered }: FiltersProps) {
  const t = useT();
  const noteId = useId();
  const kind = useRef<HTMLSelectElement>(null);
  const [copy, setCopy] = useState<SaveCopyResult | { status: 'saving' } | null>(null);
  const saving = copy?.status === 'saving';
  const save = () => {
    const newest = entries[0];
    const oldest = entries.at(-1);
    if (saving || !newest || !oldest) return;
    setCopy({ status: 'saving' });
    void saveAuditCopy(bridge, { from: oldest.id, through: newest.id, ...filterPayload(filter) }).then(setCopy);
  };
  return (
    <div className="logbook-tools">
      <div role="group" aria-label={t('logFilters')} className="logbook-filters">
        <select
          ref={kind}
          className="field"
          aria-label={t('logFilterKind')}
          value={filter.kind}
          onChange={(e) => onFilter({ ...filter, kind: KIND_FILTERS.find((k) => k.id === e.target.value)?.id ?? 'all' })}
        >
          {KIND_FILTERS.map((k) => (
            <option key={k.id} value={k.id}>
              {t(k.label)}
            </option>
          ))}
        </select>
        {bots.length > 0 && (
          <select className="field" aria-label={t('logFilterBot')} value={filter.botId ?? ''} onChange={(e) => onFilter({ ...filter, botId: e.target.value || null })}>
            <option value="">{t('logBotAll')}</option>
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
        {filtered && (
          <button
            type="button"
            className="btn btn-quiet btn-icon"
            aria-label={t('logFilterClear')}
            title={t('logFilterClear')}
            onClick={() => {
              onFilter(NO_FILTER);
              kind.current?.focus();
            }}
          >
            <LineIcon name="close" />
          </button>
        )}
        {entries.length > 0 && (
          <button type="button" className="btn btn-quiet logbook-save-btn" title={t('logSaveNote')} aria-describedby={noteId} aria-disabled={saving} onClick={save}>
            {saving ? t('logSaving') : t('logSave')}
          </button>
        )}
      </div>
      <span id={noteId} className="sr-only">
        {t('logSaveNote')}
      </span>
      <p role="status" className="logbook-save-status" data-status={copy?.status}>
        {copy?.status === 'saved' && fillTemplate(t('logSaved'), { count: String(copy.count) })}
        {copy?.status === 'failed' && t('logSaveFailed')}
      </p>
    </div>
  );
}

/* ---------- Names ---------- */

interface Names {
  bots: ReadonlyMap<string, BotSummary>;
  rooms: ReadonlyMap<string, RoomSummary>;
}

/** The bot or room an entry or step names; a deleted one says so. */
function Who({ botId, roomId, names, chat = false }: { botId: string | null; roomId: string | null; names: Names; chat?: boolean }) {
  const t = useT();
  if (botId !== null) {
    const bot = names.bots.get(botId);
    return (
      <span className="logbook-who">
        <PlanetDot color={bot?.avatar} />
        {bot ? <bdi>{bot.name}</bdi> : <span className="logbook-gone">{t('logWhoGoneBot')}</span>}
      </span>
    );
  }
  if (roomId !== null) {
    const room = names.rooms.get(roomId);
    return (
      <span className="logbook-who">
        <LineIcon name="room" />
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
          <bdi key={i} className={part.ltr ? 'logbook-code' : part.plain ? undefined : 'logbook-name'} dir={part.ltr ? 'ltr' : undefined} translate={part.ltr ? 'no' : undefined}>
            {part.text}
          </bdi>
        );
      })}
    </>
  );
}

/** Engine text (a tool's own name and what it was given): always left to right. */
function Detail({ text }: { text: string }) {
  return (
    <p className="logbook-detail" title={text}>
      <bdi dir="ltr" translate="no">
        {text}
      </bdi>
    </p>
  );
}

/* ---------- Happening now ---------- */

/** What each run is doing this moment; the one waiting for an answer in the "needs you" colour. */
function HappeningNow({ steps, names }: { steps: readonly LiveStep[]; names: Names }) {
  const t = useT();
  const titleId = useId();
  return (
    <section className="view-part logbook-now" aria-labelledby={titleId}>
      <h3 id={titleId}>
        {t('logNowTitle')}
      </h3>
      <ul className="logbook-now-list">
        {steps.slice(0, LIVE_MAX).map((s) => (
          <li key={s.runId} className="logbook-now-step" data-kind={s.kind}>
            <span className="logbook-mark" aria-hidden="true">
              {s.kind === 'approval' ? <LineIcon name="shield" /> : <LineIcon name="other" />}
            </span>
            <Who botId={s.botId} roomId={null} names={names} chat />
            <span className="logbook-now-what">
              {s.kind === 'approval' ? <Line template={t('logNowWaiting')} parts={{ what: { text: toolWords(s.tool, 'thing'), plain: true } }} /> : toolWords(s.tool, 'doing')}
            </span>
            <Detail text={s.target ? `${s.tool}: ${s.target}` : s.tool} />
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
        <Day key={d.day || 'unknown'} day={d.day} entries={d.entries} fresh={fresh} names={names} focusId={focusId} onFocusEntry={setCurrent} />
      ))}
    </div>
  );
}

function Day({
  day,
  entries,
  fresh,
  names,
  focusId,
  onFocusEntry,
}: {
  day: string;
  entries: readonly AuditEntry[];
  fresh: ReadonlySet<number>;
  names: Names;
  focusId: number | null;
  onFocusEntry: (id: number) => void;
}) {
  const t = useT();
  const headId = useId();
  return (
    <section className="logbook-day" aria-labelledby={headId}>
      <h3 id={headId} className="logbook-day-title">
        {dayLabel(day)}
      </h3>
      <ol className="logbook-entries">
        {entries.map((entry) => {
          const words = describeEntry(entry);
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
                {formatRunTime(entry.at)}
              </time>
              <span className="logbook-mark" aria-hidden="true" title={t(words.tag)}>
                <LineIcon name={words.icon} />
              </span>
              <div className="logbook-body">
                <span className="logbook-tag sr-only">{t(words.tag)}</span>
                <p className="logbook-line">
                  <Line template={t(words.template)} parts={words.parts} />
                </p>
                {words.detail && <Detail text={words.detail} />}
              </div>
              <Who botId={entry.botId} roomId={entry.roomId} names={names} />
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function Older({ hasMore, state, onMore }: { hasMore: boolean; state: 'idle' | 'loading' | 'error'; onMore: () => void }) {
  const t = useT();
  if (!hasMore) return <p className="logbook-end">{t('logEnd')}</p>;
  return (
    <div className="logbook-older">
      <button type="button" className="btn" aria-disabled={state === 'loading'} onClick={() => state !== 'loading' && onMore()}>
        {state === 'loading' ? t('logLoadingOlder') : t('logOlder')}
      </button>
      {state === 'error' && (
        <p role="alert" className="field-error">
          {t('logOlderError')}
        </p>
      )}
    </div>
  );
}

/* ---------- Empty ---------- */

/** Nothing written yet (docs/UX.md §4): one sentence. */
function LogbookEmpty() {
  const t = useT();
  return (
    <section className="view-part logbook-empty">
      <LineIcon name="logbook" size={32} className="empty-mark" />
      <h3>{t('logEmptyTitle')}</h3>
      <p>{t('logEmptyHint')}</p>
    </section>
  );
}
