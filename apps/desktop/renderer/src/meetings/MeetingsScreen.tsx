import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { MajarraBridge, MeetingSeriesView, MeetingSummaryView, MeetingsView } from '../bridge';
import { formatDay } from '../documents/day';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { forgetMeeting, forgetMeetingSeries, getMeetingSeries, getMeetingSummary, listMeetingSeries } from './api';

/**
 * P12-J3/J4: what the bots recorded from meeting notes the person gave them. Per series: the
 * decisions still in force, the actions still open and the meetings, each one's summary readable
 * and forgettable. The words came from the notes, so they are shown as text only; nothing here
 * reaches a bot.
 */

type Level = { at: 'list' } | { at: 'series'; view: MeetingsView } | { at: 'meeting'; view: MeetingsView; meeting: MeetingSummaryView };

export function MeetingsScreen({ bridge, onClose }: { bridge: MajarraBridge; onClose: () => void }) {
  const t = useT();
  const ids = { title: useId(), actions: useId(), decisions: useId(), meetings: useId() };
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  // null until the first answer; 'failed' when it could not be read.
  const [series, setSeries] = useState<MeetingSeriesView[] | 'failed' | null>(null);
  const [level, setLevel] = useState<Level>({ at: 'list' });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const loadList = async () => {
    const r = await listMeetingSeries(bridge);
    if (!alive.current) return;
    setSeries(r.ok ? r.series : 'failed');
  };

  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    void listMeetingSeries(bridge).then((r) => {
      if (!alive.current) return;
      setSeries(r.ok ? r.series : 'failed');
    });
    return () => {
      alive.current = false;
    };
  }, [bridge]);

  const where = level.at === 'list' ? 'list' : level.at === 'series' ? `s:${level.view.series}` : `m:${level.meeting.id}`;
  useEffect(() => {
    heading.current?.focus();
  }, [where]);

  const back = () => {
    setConfirm(false);
    setNote(null);
    if (level.at === 'meeting') setLevel({ at: 'series', view: level.view });
    else if (level.at === 'series') {
      setLevel({ at: 'list' });
      void loadList();
    } else onClose();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    back();
  };

  const openSeries = async (name: string) => {
    setNote(null);
    setConfirm(false);
    const r = await getMeetingSeries(bridge, name);
    if (!alive.current) return;
    if (!r.ok) {
      setNote(t('meetLoadFailed'));
      return;
    }
    setLevel({ at: 'series', view: r.view });
  };

  const openMeeting = async (view: MeetingsView, id: string) => {
    setNote(null);
    setConfirm(false);
    const r = await getMeetingSummary(bridge, id);
    if (!alive.current) return;
    if (!r.ok) {
      setNote(t(r.code === 'NOT_FOUND' ? 'meetGone' : 'meetLoadFailed'));
      if (r.code === 'NOT_FOUND') void openSeries(view.series);
      return;
    }
    setLevel({ at: 'meeting', view, meeting: r.meeting });
  };

  const forget = async () => {
    if (busy || level.at === 'list') return;
    if (!confirm) {
      setConfirm(true);
      return;
    }
    setBusy(true);
    if (level.at === 'meeting') {
      const { meeting, view } = level;
      const r = await forgetMeeting(bridge, meeting.id);
      if (!alive.current) return;
      setBusy(false);
      setConfirm(false);
      if (!r.ok && r.code !== 'NOT_FOUND') {
        setNote(t('meetForgetFailed'));
        return;
      }
      await openSeries(view.series);
      if (alive.current) setNote(fillTemplate(t('meetForgotten'), { title: meeting.title }));
      return;
    }
    const name = level.view.series;
    const r = await forgetMeetingSeries(bridge, name);
    if (!alive.current) return;
    setBusy(false);
    setConfirm(false);
    if (!r.ok) {
      setNote(t('meetForgetFailed'));
      return;
    }
    setLevel({ at: 'list' });
    await loadList();
    if (alive.current) setNote(fillTemplate(t('meetSeriesForgotten'), { series: name }));
  };

  const title = level.at === 'list' ? t('meetTitle') : level.at === 'series' ? level.view.series : level.meeting.title;

  /** "1 meeting", "2 meetings": how many of a thing. */
  const count = (n: number, one: MessageKey, many: MessageKey) => fillTemplate(t(n === 1 ? one : many), { n: String(n) });

  const intro =
    level.at === 'list' ? t('meetIntro') : level.at === 'series' ? t('meetFromNotes') : `${level.meeting.series}, ${formatDay(level.meeting.heldOn)}`;

  const head = (
    <header className="view-head documents-head">
      <div>
        <h2 id={ids.title} ref={heading} tabIndex={-1} dir="auto">
          {title}
        </h2>
        <p>{intro}</p>
      </div>
      <button type="button" className="btn btn-quiet documents-back" onClick={back} aria-keyshortcuts="Escape">
        <LineIcon name="chevron" className="documents-back-mark" />
        {level.at === 'list' ? t('connBack') : level.at === 'series' ? t('meetBackToList') : <bdi>{level.view.series}</bdi>}
      </button>
    </header>
  );

  const status = (
    <p role="status" className="documents-note">
      {note}
    </p>
  );

  const forgetButton = (label: string, confirmLabel: string) => (
    <div className="documents-actions meetings-forget">
      <button type="button" className={confirm ? 'btn btn-bad-fill' : 'btn btn-quiet btn-bad'} aria-disabled={busy} onClick={() => void forget()}>
        {confirm ? confirmLabel : label}
      </button>
    </div>
  );

  if (level.at === 'meeting') {
    return (
      <section className="view documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
        {head}
        {status}
        <p className="meetings-summary" dir="auto">
          {level.meeting.summary}
        </p>
        {forgetButton(t('meetForget'), t('meetConfirmForget'))}
      </section>
    );
  }

  if (level.at === 'series') {
    const { view } = level;
    return (
      <section className="view documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
        {head}
        {status}
        <section className="view-part" aria-labelledby={ids.actions}>
          <h3 id={ids.actions}>{t('meetActions')}</h3>
          {view.openActions.length === 0 ? (
            <p className="documents-quiet">{t('meetNoActions')}</p>
          ) : (
            <ul className="meetings-facts" aria-labelledby={ids.actions}>
              {view.openActions.map((a) => (
                <li key={a.id}>
                  <bdi>{a.text}</bdi>
                  <small className="meetings-when">
                    {a.owner !== undefined && <bdi>{fillTemplate(t('meetOwner'), { owner: a.owner })}</bdi>}
                    {a.due !== undefined && <span>{fillTemplate(t('meetDue'), { day: formatDay(a.due) })}</span>}
                    <span>{fillTemplate(t('meetSetOn'), { day: formatDay(a.setOn) })}</span>
                  </small>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="view-part" aria-labelledby={ids.decisions}>
          <h3 id={ids.decisions}>{t('meetDecisions')}</h3>
          {view.decisions.length === 0 ? (
            <p className="documents-quiet">{t('meetNoDecisions')}</p>
          ) : (
            <ul className="meetings-facts" aria-labelledby={ids.decisions}>
              {view.decisions.map((d) => (
                <li key={d.id}>
                  <bdi>{d.text}</bdi>
                  <small>{fillTemplate(t('meetDecidedOn'), { day: formatDay(d.decidedOn) })}</small>
                  {d.replaced !== undefined && <small dir="auto">{fillTemplate(t('meetReplaced'), { text: d.replaced })}</small>}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="view-part" aria-labelledby={ids.meetings}>
          <h3 id={ids.meetings}>{t('meetMeetings')}</h3>
          <ul className="rows documents-list" aria-labelledby={ids.meetings}>
            {view.meetings.map((m) => (
              <li key={m.id}>
                <button type="button" className="row" onClick={() => void openMeeting(view, m.id)}>
                  <LineIcon name="calendar" />
                  <span className="row-text">
                    <bdi>{m.title}</bdi>{' '}
                    <small>
                      {count(m.decisions, 'meetDecisionOne', 'meetDecisionMany')}, {count(m.actions, 'meetActionOne', 'meetActionMany')}
                    </small>
                  </span>{' '}
                  <time className="row-end" dateTime={m.heldOn}>
                    {formatDay(m.heldOn)}
                  </time>
                  <LineIcon name="chevron" size={16} className="documents-go" />
                </button>
              </li>
            ))}
          </ul>
        </section>
        {forgetButton(t('meetForgetSeries'), t('meetConfirmForgetSeries'))}
      </section>
    );
  }

  return (
    <section className="view documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
      {head}
      {status}
      {series === null && (
        <p role="status" className="documents-quiet">
          {t('meetLoading')}
        </p>
      )}
      {series === 'failed' && (
        <div className="documents-failed" role="alert">
          <p>{t('meetLoadFailed')}</p>
          <button type="button" className="btn" onClick={() => void loadList()}>
            {t('docTryAgain')}
          </button>
        </div>
      )}
      {Array.isArray(series) && series.length === 0 && (
        <div className="documents-none">
          <LineIcon name="calendar" size={24} className="empty-mark" />
          <p>{t('meetNone')}</p>
        </div>
      )}
      {Array.isArray(series) && series.length > 0 && (
        <ul className="rows documents-list" aria-label={t('meetSeriesLabel')}>
          {series.map((s) => (
            <li key={s.series}>
              <button type="button" className="row" onClick={() => void openSeries(s.series)}>
                <LineIcon name="calendar" />
                <span className="row-text">
                  <bdi>{s.series}</bdi>{' '}
                  <small>{count(s.meetings, 'meetSeriesLineOne', 'meetSeriesLine')}</small>
                </span>{' '}
                <span className="row-end">{fillTemplate(t('meetLast'), { day: formatDay(s.lastHeld) })}</span>
                <LineIcon name="chevron" size={16} className="documents-go" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
