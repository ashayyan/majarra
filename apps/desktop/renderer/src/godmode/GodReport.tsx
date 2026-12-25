/**
 * What one God mode session did, live while it runs and the same afterwards: what waits for the
 * person first, each settled where it stands, then what is done with its proof, what was left, what
 * the bot chose, changed, sent and bought, what it was refused, and the copies that can be put back.
 * A part with nothing in it is not drawn. Bot words are shown as text.
 */
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { clockOf, dayAndClock } from '../i18n/clock';
import { WorkPanelContext } from '../shell/workPanelStore';
import { LoadError } from '../states/Blocks';
import { Skeleton } from '../states/Skeleton';
import { getGodReport, type GodEntry, type GodReportView } from './api';
import { ParkedStep } from './ParkedStep';
import { PutBack } from './PutBack';
import { useReportFocus } from './reportFocus';
import { stopAllGod } from './stopAllGod';
import { useMachines } from './useMachines';
import { useGodView } from './watch';
import { ENDING_WORDS, moneyWords, placeWords, refusalWords, whenWords } from './words';

export const GOD_REPORT_POLL_MS = 3_000;
/** Lines a part shows before the rest is folded. */
const SHOWN = 5;

export interface GodReportProps {
  bridge: MajarraBridge;
  sessionId: string;
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'gone' } | { status: 'ready'; report: GodReportView };

function useReport(bridge: MajarraBridge, sessionId: string) {
  const [slot, setSlot] = useState<{ sessionId: string; load: Load }>({ sessionId, load: { status: 'loading' } });
  const load: Load = slot.sessionId === sessionId ? slot.load : { status: 'loading' };
  const [round, setRound] = useState(0);
  const ended = load.status === 'gone' || (load.status === 'ready' && load.report.ended !== null);
  useEffect(() => {
    let live = true;
    const read = async () => {
      const r = await getGodReport(bridge, sessionId);
      if (!live) return;
      setSlot((was) => {
        const next: Load = r.ok ? (r.value.report ? { status: 'ready', report: r.value.report } : { status: 'gone' }) : { status: 'error' };
        // A look that failed keeps what is on screen; the next one comes soon.
        const kept = was.sessionId === sessionId && was.load.status === 'ready' && next.status === 'error';
        return kept || JSON.stringify(was) === JSON.stringify({ sessionId, load: next }) ? was : { sessionId, load: next };
      });
    };
    void read();
    const timer = ended ? undefined : setInterval(() => void read(), GOD_REPORT_POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [bridge, sessionId, round, ended]);
  return { load, again: () => setRound((n) => n + 1) };
}

export function GodReport({ bridge, sessionId }: GodReportProps) {
  const t = useT();
  const { load, again } = useReport(bridge, sessionId);
  if (load.status === 'loading') {
    return (
      <section className="god-report" aria-label={t('godReportTitle')} aria-busy="true">
        <p className="sr-only">{t('godReportLoading')}</p>
        <Skeleton variant="list" />
      </section>
    );
  }
  if (load.status !== 'ready') {
    return (
      <section className="god-report" aria-label={t('godReportTitle')}>
        {load.status === 'error' ? <LoadError onRetry={again}>{t('godReportFailed')}</LoadError> : <p className="field-hint">{t('godReportGone')}</p>}
      </section>
    );
  }
  return <Report key={sessionId} bridge={bridge} report={load.report} onChanged={again} />;
}

function Report({ bridge, report, onChanged }: { bridge: MajarraBridge; report: GodReportView; onChanged: () => void }) {
  const t = useT();
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  /** Settled here, before main's next report says so. */
  const [settled, setSettled] = useState<ReadonlySet<string>>(() => new Set());
  const [said, setSaid] = useState('');
  const { session, items, entries } = report;
  const machines = useMachines(bridge, session.target.kind === 'machine');
  const of = (...kinds: readonly GodEntry['kind'][]) => entries.filter((e) => kinds.includes(e.kind));

  const waiting = entries.filter((e) => e.kind === 'parked' && e.answer === null && !settled.has(e.id));
  // The plan's own steps, then what was finished outside of it.
  const positions = new Set(items.map((i) => i.position));
  const done: Line[] = [
    ...items.filter((i) => i.status === 'done').map((i) => ({ id: `step-${String(i.position)}`, text: i.title, why: i.proof })),
    ...of('done').filter((e) => e.itemPosition === null || !positions.has(e.itemPosition)).map(lineOf),
  ];
  const left: Line[] = report.ended === null ? [] : items.filter((i) => i.status !== 'done').map((i) => ({ id: `left-${String(i.position)}`, text: i.title, why: i.parked?.text ?? i.lastFailure }));
  const refused: Line[] = of('refused').map((e) => ({ ...lineOf(e), why: e.why && refusalWords(e.why, t) }));
  const copies = of('snapshot').filter((e) => e.snapshotId !== null);
  const nothing = entries.length === 0 && done.length === 0;
  useReportFocus(session.id, title);

  // Where the panel covers the window it covers the bar with its Stop too.
  const covered = useContext(WorkPanelContext)?.onlyAsked === true;
  const [stopFailed, setStopFailed] = useState(false);
  const stop = async () => {
    title.current?.focus();
    setStopFailed(!(await stopAllGod(bridge)));
    onChanged();
  };

  const onAnswer = (entry: GodEntry) => {
    setSettled((was) => new Set(was).add(entry.id));
    setSaid(fillTemplate(t('godSettled'), { step: entry.text }));
    // The step and its buttons are gone: the keyboard goes on from the report's top.
    title.current?.focus();
    onChanged();
  };

  return (
    <section className="god-report" aria-labelledby={`${id}-h`}>
      <header className="god-report-head">
        <h3 id={`${id}-h`} ref={title} className="god-report-title" tabIndex={-1} data-focus="title">
          {t(report.ended === null ? 'godReportLive' : 'godReportTitle')}
        </h3>
        <SessionLine bridge={bridge} report={report} place={placeWords(session.target, machines, t)} />
        {covered && report.ended === null && (
          <button type="button" className="btn btn-bad-fill btn-small god-report-stop" onClick={() => void stop()}>
            {t('godBarStop')}
          </button>
        )}
        {stopFailed && report.ended === null && (
          <p className="field-error" role="alert">
            {t('godBarFailed')}
          </p>
        )}
      </header>
      <dl className="god-figures">
        <Figure what="godFigDone" value={String(done.length)} />
        <Figure what="godFigWaits" value={String(waiting.length)} needsYou={waiting.length > 0} />
        <Figure what="godFigRefused" value={String(refused.length)} />
        <Figure what="godFigSpent" value={moneyWords(session.spent, session.currency)} />
      </dl>
      <p className="sr-only" role="status">
        {said}
      </p>

      {nothing && <p className="field-hint">{t(report.ended === null ? 'godReportEmpty' : 'godReportEmptyEnded')}</p>}
      {waiting.length > 0 && (
        <Part heading="godPartWaits">
          {waiting.map((entry) => (
            <ParkedStep key={entry.id} bridge={bridge} entry={entry} onAnswer={() => onAnswer(entry)} />
          ))}
        </Part>
      )}
      <Lines heading="godPartDone" lines={done} />
      <Lines heading="godPartLeft" lines={left} />
      <Lines heading="godPartChose" lines={of('chose').map(lineOf)} />
      <Lines heading="godPartChanged" lines={of('changed').map(lineOf)} />
      <Lines heading="godPartKeeps" lines={of('keeps_running').map(lineOf)} />
      <Lines heading="godPartSent" lines={of('sent').map(lineOf)} />
      <Lines heading="godPartBought" lines={of('bought').map(lineOf)} />
      <Lines heading="godPartRefused" lines={refused} />
      <Lines heading="godPartSentBack" lines={of('sent_back').map(lineOf)} />
      <Lines
        heading="godPartCopies"
        hint="godCopiesHint"
        lines={copies.map((e) => ({ ...lineOf(e), end: <PutBack bridge={bridge} sessionId={session.id} snapshotId={e.snapshotId ?? ''} step={e.text} /> }))}
      />
      {report.more && <p className="field-hint">{t('godReportMore')}</p>}
    </section>
  );
}

/** Where it works and until when, or when it began and how it ended. */
function SessionLine({ bridge, report, place }: { bridge: MajarraBridge; report: GodReportView; place: string }) {
  const t = useT();
  const { session, ended } = report;
  // What the bar says now comes before a report that is a moment old.
  const now = useGodView(ended === null ? bridge : null)?.sessions.find((s) => s.id === session.id) ?? session;
  const words =
    ended !== null
      ? fillTemplate(t('godReportEnded'), { place, start: dayAndClock(session.startedAt), how: t(ENDING_WORDS[ended]) })
      : now.status === 'paused'
        ? fillTemplate(t('godReportPaused'), { place })
        : fillTemplate(t('godReportOn'), { place, time: whenWords(Date.parse(now.endsAt)) });
  return <p className="god-report-state">{words}</p>;
}

function Figure({ what, value, needsYou = false }: { what: MessageKey; value: string; needsYou?: boolean }) {
  const t = useT();
  return (
    <div data-needs-you={needsYou ? '' : undefined}>
      <dt>{t(what)}</dt>
      <dd>{value}</dd>
    </div>
  );
}

interface Line {
  id: string;
  text: string;
  why?: string | null;
  at?: string;
  end?: ReactNode;
}
const lineOf = ({ id, text, why, at }: GodEntry): Line => ({ id, text, why, at });

function Part({ heading, hint, children }: { heading: MessageKey; hint?: MessageKey; children: ReactNode }) {
  const t = useT();
  const id = useId();
  return (
    <section className="god-part" aria-labelledby={id}>
      <h4 id={id}>{t(heading)}</h4>
      {hint && <p className="field-hint">{t(hint)}</p>}
      {children}
    </section>
  );
}

function Lines({ heading, hint, lines }: { heading: MessageKey; hint?: MessageKey; lines: readonly Line[] }) {
  const t = useT();
  const [all, setAll] = useState(false);
  if (lines.length === 0) return null;
  // One line over is shown: a button for it would take as much room.
  const folds = lines.length > SHOWN + 1;
  const shown = folds && !all ? lines.slice(0, SHOWN) : lines;
  return (
    <Part heading={heading} {...(hint && { hint })}>
      <ul className="god-lines">
        {shown.map((line) => (
          <li key={line.id}>
            <span className="god-line-text" dir="auto">
              {line.text}
            </span>
            {line.at && (
              <time className="god-line-time" dateTime={line.at}>
                {clockOf(line.at)}
              </time>
            )}
            {line.why && (
              <span className="god-line-why" dir="auto">
                {line.why}
              </span>
            )}
            {line.end}
          </li>
        ))}
      </ul>
      {folds && (
        <button type="button" className="btn btn-quiet btn-small god-more" aria-expanded={all} onClick={() => setAll((a) => !a)}>
          {all ? t('godShowLess') : fillTemplate(t('godShowAll'), { n: String(lines.length) })}
        </button>
      )}
    </Part>
  );
}
