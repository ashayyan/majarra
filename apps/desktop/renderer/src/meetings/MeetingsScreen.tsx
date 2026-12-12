import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { MajarraBridge, MeetingSeriesView, MeetingSummaryView, MeetingsView } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { PixelIcon } from '../sprites';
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
  const ids = { title: useId(), note: useId() };
  const heading = useRef<HTMLHeadingElement>(null);
  const alive = useRef(true);
  const [series, setSeries] = useState<MeetingSeriesView[] | null>(null);
  const [level, setLevel] = useState<Level>({ at: 'list' });
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const loadList = async () => {
    const r = await listMeetingSeries(bridge);
    if (!alive.current) return;
    setSeries(r.ok ? r.series : []);
    if (!r.ok) setNote(t('meetLoadFailed'));
  };

  useEffect(() => {
    alive.current = true;
    heading.current?.focus();
    void listMeetingSeries(bridge).then((r) => {
      if (!alive.current) return;
      setSeries(r.ok ? r.series : []);
      if (!r.ok) setNote(t('meetLoadFailed'));
    });
    return () => {
      alive.current = false;
    };
  }, [bridge, t]);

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

  const head = (
    <header className="connections-head">
      <div className="connections-head-words">
        <h2 id={ids.title} className="connections-title" ref={heading} tabIndex={-1} dir="auto">
          {title}
        </h2>
        <p className="sand small">{level.at === 'list' ? t('meetIntro') : t('meetFromNotes')}</p>
      </div>
      <button type="button" className="btn btn-ghost connections-back" onClick={back} aria-keyshortcuts="Escape">
        <PixelIcon name="chevron" scale={2} className="connections-back-mark" />
        {level.at === 'list' ? t('connBack') : t('meetBack')}
      </button>
    </header>
  );

  const status = (
    <p id={ids.note} role="status" className="documents-note">
      {note}
    </p>
  );

  const forgetButton = (label: string, confirmLabel: string) => (
    <div className="documents-actions">
      <button type="button" className="btn btn-ember" disabled={busy} onClick={() => void forget()}>
        {confirm ? confirmLabel : label}
      </button>
    </div>
  );

  if (level.at === 'meeting') {
    const { meeting } = level;
    return (
      <section className="connections documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
        {head}
        <p className="sand small">
          <bdi>{meeting.series}</bdi> · {meeting.heldOn}
        </p>
        <p className="meetings-summary" dir="auto">
          {meeting.summary}
        </p>
        {forgetButton(t('meetForget'), t('meetConfirmForget'))}
        {status}
      </section>
    );
  }

  if (level.at === 'series') {
    const { view } = level;
    return (
      <section className="connections documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
        {head}
        <h3 className="field-label">{t('meetDecisions')}</h3>
        {view.decisions.length === 0 ? (
          <p className="sand small">{t('meetNoDecisions')}</p>
        ) : (
          <ul className="documents-list" aria-label={t('meetDecisions')}>
            {view.decisions.map((d) => (
              <li key={d.id} className="documents-item-words">
                <bdi className="documents-item-name">{d.text}</bdi>
                <span className="sand small">
                  {fillTemplate(t('meetDecidedOn'), { day: d.decidedOn })}
                  {d.replaced !== undefined && (
                    <>
                      {' · '}
                      {fillTemplate(t('meetReplaced'), { text: d.replaced })}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        <h3 className="field-label">{t('meetActions')}</h3>
        {view.openActions.length === 0 ? (
          <p className="sand small">{t('meetNoActions')}</p>
        ) : (
          <ul className="documents-list" aria-label={t('meetActions')}>
            {view.openActions.map((a) => (
              <li key={a.id} className="documents-item-words">
                <bdi className="documents-item-name">{a.text}</bdi>
                <span className="sand small">
                  {[
                    a.owner !== undefined ? fillTemplate(t('meetOwner'), { owner: a.owner }) : null,
                    a.due !== undefined ? fillTemplate(t('meetDue'), { day: a.due }) : null,
                    fillTemplate(t('meetSetOn'), { day: a.setOn }),
                  ]
                    .filter((x) => x !== null)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        )}
        <h3 className="field-label">{t('meetMeetings')}</h3>
        <ul className="documents-list" aria-label={t('meetMeetings')}>
          {view.meetings.map((m) => (
            <li key={m.id} className="documents-item">
              <span className="documents-item-words">
                <bdi className="documents-item-name">{m.title}</bdi>
                <span className="sand small">
                  {fillTemplate(t('meetMeetingLine'), { day: m.heldOn, decisions: String(m.decisions), actions: String(m.actions) })}
                </span>
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                aria-label={fillTemplate(t('meetReadOne'), { title: m.title })}
                onClick={() => void openMeeting(view, m.id)}
              >
                {t('meetRead')}
              </button>
            </li>
          ))}
        </ul>
        {forgetButton(t('meetForgetSeries'), t('meetConfirmForgetSeries'))}
        {status}
      </section>
    );
  }

  return (
    <section className="connections documents-screen" aria-labelledby={ids.title} onKeyDown={onKeyDown}>
      {head}
      {series !== null && series.length === 0 && <p className="sand">{t('meetNone')}</p>}
      {series !== null && series.length > 0 && (
        <ul className="documents-list" aria-label={t('meetSeriesLabel')}>
          {series.map((s) => (
            <li key={s.series} className="documents-item">
              <span className="documents-item-words">
                <bdi className="documents-item-name">{s.series}</bdi>
                <span className="sand small">{fillTemplate(t('meetSeriesLine'), { n: String(s.meetings), day: s.lastHeld })}</span>
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                aria-label={fillTemplate(t('meetOpenOne'), { series: s.series })}
                onClick={() => void openSeries(s.series)}
              >
                {t('meetOpen')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {status}
    </section>
  );
}
