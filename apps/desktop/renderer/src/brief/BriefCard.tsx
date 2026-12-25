import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { BriefFirstView, BriefView, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { clockTime } from '../i18n/clock';
import { getBrief, onBriefMade } from './api';

/** The madeAt of the brief the person folded; a new brief opens unfolded. */
const FOLDED_KEY = 'majarra.brief.folded';

function readFolded(): string | null {
  try {
    return window.localStorage.getItem(FOLDED_KEY);
  } catch {
    return null;
  }
}

function writeFolded(madeAt: string | null) {
  try {
    if (madeAt) window.localStorage.setItem(FOLDED_KEY, madeAt);
    else window.localStorage.removeItem(FOLDED_KEY);
  } catch {
    // Unavailable storage: the fold still holds while the window is open.
  }
}

/** A list longer than this ends here, on a whole line, until Show all. */
export const BRIEF_LINES = 3;

/** How often the window reads today's brief again. */
export const BRIEF_READ_EVERY_MS = 5 * 60_000;

/** The draft "Plan my day" puts in a new chat. Titles are quoted; nothing runs until it is sent. */
export function briefDraft(brief: BriefView, t: (key: MessageKey) => string): string {
  const parts = [t('briefDraftOpen')];
  if (brief.meetings.length > 0) {
    parts.push(fillTemplate(t('briefDraftMeetings'), { list: brief.meetings.map((m) => `${clockTime(Date.parse(m.at))} "${m.title}"`).join('; ') }));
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

/** Jobs that wait are not among them: the Needs you list is on the same screen, each with its question. */
type FirstLine = BriefFirstView & { kind: Exclude<BriefFirstView['kind'], 'waiting'> };
const isFirstLine = (f: BriefFirstView): f is FirstLine => f.kind !== 'waiting';

/** P12-G5: the label of one thing to look at first. */
function firstLabel(first: FirstLine, t: (key: MessageKey) => string): string {
  switch (first.kind) {
    case 'meeting':
      return fillTemplate(t('briefFirstMeeting'), { time: first.at ? clockTime(Date.parse(first.at)) : '' });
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
  /** Unfold the card and move the focus to it, once (Show today's brief, or its notification). */
  reveal?: boolean;
  onRevealed?: () => void;
}

/**
 * P12-G4: today's morning brief, the first card on Home (UX-10, DESIGN F2), once it is made: meetings still to come and mail that
 * names a deadline. Jobs waiting on the person go in the draft and stay in the Needs you list. P12-G5 adds what to look at first, Slack
 * messages to the person and Notion pages with action items. "Plan my day" puts a draft in a new chat;
 * Fold leaves one line until tomorrow's brief, and Show opens it again.
 */
export function BriefCard({ bridge, onPlan, reveal = false, onRevealed }: BriefCardProps) {
  const t = useT();
  const headingId = useId();
  const [brief, setBrief] = useState<BriefView | null>(null);
  const [folded, setFolded] = useState<string | null>(readFolded);
  const [all, setAll] = useState(false);
  // Fold and Show replace each other: focus moves to the new button, so the keyboard keeps its place.
  const toggle = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  const fold = (madeAt: string | null) => {
    writeFolded(madeAt);
    setFolded(madeAt);
    toggled.current = true;
  };
  useLayoutEffect(() => {
    if (!toggled.current) return;
    toggled.current = false;
    toggle.current?.focus();
  }, [folded]);

  // A reveal unfolds the card first (set while rendering, so it lands before the focus moves).
  if (reveal && brief && folded !== null) {
    writeFolded(null);
    setFolded(null);
  }
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!reveal || !brief || folded !== null) return;
    card.current?.scrollIntoView?.({ block: 'nearest' });
    card.current?.focus();
    onRevealed?.();
  }, [reveal, brief, folded, onRevealed]);

  useEffect(() => {
    let live = true;
    const read = () =>
      void getBrief(bridge).then((result) => {
        if (live && result.ok) setBrief(result.value.today);
      });
    read();
    const timer = setInterval(read, BRIEF_READ_EVERY_MS);
    const stop = onBriefMade((made) => {
      setBrief(made);
    });
    return () => {
      live = false;
      clearInterval(timer);
      stop();
    };
  }, [bridge]);

  if (!brief) return null;
  if (folded === brief.madeAt) {
    return (
      <section className="brief-card brief-card-folded" aria-labelledby={headingId}>
        <h3 id={headingId} className="brief-title">
          {t('briefCardTitle')}
        </h3>
        <button ref={toggle} type="button" className="btn btn-quiet btn-small" aria-expanded={false} onClick={() => fold(null)}>
          {t('briefShow')}
        </button>
      </section>
    );
  }
  const lines = all ? Infinity : BRIEF_LINES;
  const long =
    (brief.calendar && brief.meetings.length > BRIEF_LINES) ||
    (brief.mail && brief.deadlines.length > BRIEF_LINES) ||
    (brief.chat && brief.messages.length > BRIEF_LINES) ||
    (brief.notebook && brief.notes.length > BRIEF_LINES);
  const first = brief.first.filter(isFirstLine);
  const nothing = !brief.calendar && !brief.mail && !brief.chat && !brief.notebook;
  return (
    <section ref={card} tabIndex={-1} className="brief-card" aria-labelledby={headingId}>
      <header className="brief-head">
        <h3 id={headingId} className="brief-title">
          {t('briefCardTitle')}
        </h3>
        <button type="button" className="btn btn-small" onClick={() => onPlan(briefDraft(brief, t))}>
          {t('briefPlan')}
        </button>
        <button ref={toggle} type="button" className="btn btn-quiet btn-small" aria-expanded onClick={() => fold(brief.madeAt)}>
          {t('briefFold')}
        </button>
      </header>
      <div className="brief-body">
        {nothing && <p className="brief-none">{t('briefNoApps')}</p>}
        {first.length > 0 && (
          <BriefPart heading="briefFirst">
            <ol className="brief-list brief-first">
              {first.map((f) => (
                <li key={`${f.kind}-${f.title ?? ''}`}>
                  {firstLabel(f, t)}
                  {f.title !== null && (
                    <>
                      {': '}
                      <bdi>{f.title}</bdi>
                    </>
                  )}
                </li>
              ))}
            </ol>
          </BriefPart>
        )}
        {brief.calendar && (
          <BriefPart heading="briefMeetings" none={brief.meetings.length === 0 ? 'briefNoMeetings' : null}>
            <ul className="brief-list">
              {brief.meetings.slice(0, lines).map((m) => (
                <li key={`${m.at}-${m.title}`}>
                  <span className="brief-time">{clockTime(Date.parse(m.at))}</span> <bdi>{m.title}</bdi>
                </li>
              ))}
            </ul>
          </BriefPart>
        )}
        {brief.mail && (
          <BriefPart heading="briefDeadlines" none={brief.deadlines.length === 0 ? 'briefNoDeadlines' : null}>
            <ul className="brief-list">
              {brief.deadlines.slice(0, lines).map((d) => (
                <li key={d}>
                  <bdi>{d}</bdi>
                </li>
              ))}
            </ul>
          </BriefPart>
        )}
        {brief.chat && (
          <BriefPart heading="briefMessages" none={brief.messages.length === 0 ? 'briefNoMessages' : null}>
            <ul className="brief-list">
              {brief.messages.slice(0, lines).map((m) => (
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
          </BriefPart>
        )}
        {brief.notebook && (
          <BriefPart heading="briefNotes" none={brief.notes.length === 0 ? 'briefNoNotes' : null}>
            <ul className="brief-list">
              {brief.notes.slice(0, lines).map((n) => (
                <li key={n}>
                  <bdi>{n}</bdi>
                </li>
              ))}
            </ul>
          </BriefPart>
        )}
        {long && (
          <button type="button" className="btn btn-small brief-all" aria-expanded={all} onClick={() => setAll(!all)}>
            {t(all ? 'briefLess' : 'briefAll')}
          </button>
        )}
      </div>
    </section>
  );
}

/** One part of the brief: what it is on the start side, its lines beside it, or one line that says there are none. */
function BriefPart({ heading, none = null, children }: { heading: MessageKey; none?: MessageKey | null; children: ReactNode }) {
  const t = useT();
  return (
    <div className="brief-part">
      <p className="brief-label">{t(heading)}</p>
      {none !== null ? <p className="brief-none">{t(none)}</p> : children}
    </div>
  );
}
