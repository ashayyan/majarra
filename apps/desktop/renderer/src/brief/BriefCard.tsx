import { useEffect, useId, useState } from 'react';
import type { BriefFirstView, BriefView, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { SuhailNote } from '../states/SuhailNote';
import { formatRunTime } from '../usage/format';
import { getBrief, onBriefMade } from './api';

/** How often the window reads today's brief again. */
export const BRIEF_READ_EVERY_MS = 5 * 60_000;

/** The draft "Plan my day" puts in a new chat. Titles are quoted; nothing runs until it is sent. */
export function briefDraft(brief: BriefView, t: (key: MessageKey) => string, locale: Locale): string {
  const parts = [t('briefDraftOpen')];
  if (brief.meetings.length > 0) {
    parts.push(fillTemplate(t('briefDraftMeetings'), { list: brief.meetings.map((m) => `${formatRunTime(m.at, locale)} "${m.title}"`).join('; ') }));
  }
  if (brief.deadlines.length > 0) parts.push(fillTemplate(t('briefDraftDeadlines'), { list: brief.deadlines.map((d) => `"${d}"`).join('; ') }));
  if (brief.messages.length > 0) {
    parts.push(fillTemplate(t('briefDraftMessages'), { list: brief.messages.map((m) => (m.where ? `#${m.where} "${m.text}"` : `"${m.text}"`)).join('; ') }));
  }
  if (brief.notes.length > 0) parts.push(fillTemplate(t('briefDraftNotes'), { list: brief.notes.map((n) => `"${n}"`).join('; ') }));
  if (brief.waiting > 0) parts.push(fillTemplate(t('briefDraftWaiting'), { count: String(brief.waiting) }));
  parts.push(t('briefDraftClose'));
  return parts.join(' ');
}

/** P12-G5: the label of one thing to look at first. */
function firstLabel(first: BriefFirstView, brief: BriefView, t: (key: MessageKey) => string, locale: Locale): string {
  switch (first.kind) {
    case 'waiting':
      return fillTemplate(t('briefFirstWaiting'), { count: String(brief.waiting) });
    case 'meeting':
      return fillTemplate(t('briefFirstMeeting'), { time: first.at ? formatRunTime(first.at, locale) : '' });
    case 'deadline':
      return t('briefFirstDeadline');
    case 'message':
      return t('briefFirstMessage');
    case 'note':
      return t('briefFirstNote');
  }
}

interface BriefCardProps {
  bridge: MajarraBridge;
  /** Put the draft in a new chat and show it. */
  onPlan: (draft: string) => void;
}

/**
 * P12-G4: today's morning brief in the corner once it is made: meetings still to come, mail that
 * names a deadline, and jobs waiting on the person. P12-G5 adds what to look at first, Slack
 * messages to the person and Notion pages with action items. "Plan my day" puts a draft in a new chat;
 * Dismiss hides it until tomorrow's brief.
 */
export function BriefCard({ bridge, onPlan }: BriefCardProps) {
  const t = useT();
  const locale = useLocale();
  const headingId = useId();
  const [brief, setBrief] = useState<BriefView | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const read = () =>
      void getBrief(bridge).then((result) => {
        if (live && result.ok) setBrief(result.value.today);
      });
    read();
    const timer = setInterval(read, BRIEF_READ_EVERY_MS);
    const stop = onBriefMade((made) => {
      setDismissed(null);
      setBrief(made);
    });
    return () => {
      live = false;
      clearInterval(timer);
      stop();
    };
  }, [bridge]);

  if (!brief || dismissed === brief.madeAt) return null;
  const nothing = !brief.calendar && !brief.mail && !brief.chat && !brief.notebook;
  return (
    <section className="brief-card" aria-labelledby={headingId}>
      <SuhailNote
        tone="notice"
        action={
          <span className="offer-notice-actions">
            <button type="button" className="btn btn-primary btn-small" onClick={() => onPlan(briefDraft(brief, t, locale))}>
              {t('briefPlan')}
            </button>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setDismissed(brief.madeAt)}>
              {t('briefDismiss')}
            </button>
          </span>
        }
      >
        <h3 id={headingId} className="brief-title">
          {t('briefCardTitle')}
        </h3>
        {nothing && <p className="suhail-note-aside">{t('briefNoApps')}</p>}
        {brief.first.length > 0 && (
          <>
            <p className="brief-label">{t('briefFirst')}</p>
            <ol className="brief-list">
              {brief.first.map((f) => (
                <li key={`${f.kind}-${f.title ?? ''}`}>
                  {firstLabel(f, brief, t, locale)}
                  {f.title !== null && (
                    <>
                      {': '}
                      <bdi>{f.title}</bdi>
                    </>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}
        {brief.calendar && (
          <>
            <p className="brief-label">{t('briefMeetings')}</p>
            {brief.meetings.length === 0 ? (
              <p className="suhail-note-aside">{t('briefNoMeetings')}</p>
            ) : (
              <ul className="brief-list">
                {brief.meetings.map((m) => (
                  <li key={`${m.at}-${m.title}`}>
                    <span className="brief-time" dir="ltr">
                      {formatRunTime(m.at, locale)}
                    </span>{' '}
                    <bdi>{m.title}</bdi>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {brief.mail && (
          <>
            <p className="brief-label">{t('briefDeadlines')}</p>
            {brief.deadlines.length === 0 ? (
              <p className="suhail-note-aside">{t('briefNoDeadlines')}</p>
            ) : (
              <ul className="brief-list">
                {brief.deadlines.map((d) => (
                  <li key={d}>
                    <bdi>{d}</bdi>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {brief.chat && (
          <>
            <p className="brief-label">{t('briefMessages')}</p>
            {brief.messages.length === 0 ? (
              <p className="suhail-note-aside">{t('briefNoMessages')}</p>
            ) : (
              <ul className="brief-list">
                {brief.messages.map((m) => (
                  <li key={`${m.where ?? ''}-${m.text}`}>
                    {m.where !== null && (
                      <>
                        <bdi className="brief-time">#{m.where}</bdi>{' '}
                      </>
                    )}
                    <bdi>{m.text}</bdi>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {brief.notebook && (
          <>
            <p className="brief-label">{t('briefNotes')}</p>
            {brief.notes.length === 0 ? (
              <p className="suhail-note-aside">{t('briefNoNotes')}</p>
            ) : (
              <ul className="brief-list">
                {brief.notes.map((n) => (
                  <li key={n}>
                    <bdi>{n}</bdi>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {brief.waiting > 0 && <p className="suhail-note-text">{fillTemplate(t('briefWaiting'), { count: String(brief.waiting) })}</p>}
      </SuhailNote>
    </section>
  );
}
