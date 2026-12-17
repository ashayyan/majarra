import { useEffect, useId, useRef, useState } from 'react';
import type { LearnProposalView, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type Locale, type MessageKey } from '../i18n';
import { discardProposal, getLearnState, keepProposal, LEARN_PROBLEM_WORDS } from '../settings/learn';
import {
  archiveSkill,
  getSkillBody,
  listArchivedSkills,
  listSkills,
  removeSkill,
  saveSkill,
  unarchiveSkill,
  type SkillView,
} from './api';
import { PROBLEM_TEXT } from './problem-text';

const DATES: Readonly<Record<Locale, Intl.DateTimeFormat>> = {
  ar: new Intl.DateTimeFormat('ar-u-nu-latn', { dateStyle: 'medium' }),
  en: new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }),
};
const ORIGIN_WORDS: Readonly<Record<SkillView['origin'], MessageKey>> = {
  learned: 'skillsStateLearned',
  user: 'skillsStateUser',
  imported: 'skillsStateImported',
};
const isAbsent = (code: string) => code === 'NOT_IMPLEMENTED' || code === 'NOT_HANDLED';
const keyOf = (s: { name: string; botId: string | null }) => `${s.botId ?? ''}/${s.name}`;

interface Loaded {
  proposals: LearnProposalView[];
  skills: SkillView[];
  off: SkillView[];
}
interface Editing {
  key: string;
  name: string;
  botId: string | null;
  description: string;
  body: string;
}

/** Suggested skills, the live skills (the bot's own and shared) and the turned-off ones. */
async function loadAll(bridge: MajarraBridge, botId: string | null): Promise<{ data: Loaded | 'error'; learnFailed: boolean }> {
  const [learn, live, offShared, offBot] = await Promise.all([
    getLearnState(bridge),
    listSkills(bridge, botId),
    listArchivedSkills(bridge, null),
    botId === null ? Promise.resolve({ ok: true as const, value: [] as SkillView[] }) : listArchivedSkills(bridge, botId),
  ]);
  if (!live.ok) return { data: 'error', learnFailed: false };
  const proposals = learn.ok ? learn.state.proposals.filter((p) => p.kind === 'skill') : [];
  const off = [...(offBot.ok ? offBot.value : []), ...(offShared.ok ? offShared.value : [])];
  return { data: { proposals, skills: live.value, off }, learnFailed: !learn.ok && !isAbsent(learn.code) };
}

/**
 * The Learned tab: suggested skills on top (Approve or Not now; nothing is kept without the
 * press), then the person's skills with their state, and the ones turned off. Each saved skill can
 * be used in this chat, edited, turned off (moved out of the bots' sight, kept on disk) or deleted
 * (a second press confirms).
 */
export function LearnedSkills({ bridge, botId, onUse }: { bridge: MajarraBridge; botId: string | null; onUse?: ((name: string) => void) | undefined }) {
  const t = useT();
  const locale = useLocale();
  const headingId = useId();
  const editId = useId();
  const [data, setData] = useState<Loaded | 'loading' | 'error'>('loading');
  const [note, setNote] = useState<{ text: string; alert: boolean } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    void loadAll(bridge, botId).then((got) => {
      if (!live) return;
      setData(got.data);
      if (got.learnFailed) setNote({ text: t('learnLoadFailed'), alert: true });
    });
    return () => {
      live = false;
    };
  }, [bridge, botId, reload, t]);

  const say = (key: MessageKey, name: string | null, alert = false) =>
    setNote({ text: name === null ? t(key) : fillTemplate(t(key), { name }), alert });
  // After a row leaves, focus goes to the list heading, never to the page.
  const settle = () => {
    setReload((n) => n + 1);
    heading.current?.focus();
  };

  const approve = async (p: LearnProposalView) => {
    if (busy) return;
    setBusy(true);
    const result = await keepProposal(bridge, p.id);
    setBusy(false);
    if (!result.ok) return say('learnSaveFailed', null, true);
    if (!result.kept) {
      say(LEARN_PROBLEM_WORDS[result.problem], null, true);
      if (result.problem === 'gone' || result.problem === 'replay') settle();
      return;
    }
    say('skillsApproved', p.skillName ?? '');
    settle();
  };

  const notNow = async (p: LearnProposalView) => {
    if (busy) return;
    setBusy(true);
    const dropped = await discardProposal(bridge, p.id);
    setBusy(false);
    if (!dropped) return say('learnSaveFailed', null, true);
    say('skillsNotNowDone', p.skillName ?? '');
    settle();
  };

  const startEdit = async (s: SkillView) => {
    if (busy) return;
    setBusy(true);
    const body = await getSkillBody(bridge, s.name, s.botId);
    setBusy(false);
    if (!body.ok || body.value === null) return say('skillOpenError', null, true);
    setConfirming(null);
    setEditing({ key: keyOf(s), name: s.name, botId: s.botId, description: s.description, body: body.value });
  };

  const saveEdit = async () => {
    if (!editing || busy) return;
    setBusy(true);
    const result = await saveSkill(bridge, { name: editing.name, description: editing.description.trim(), body: editing.body.trim(), botId: editing.botId });
    setBusy(false);
    if (!result.ok) return say('skillSaveError', null, true);
    if ('problem' in result.value) return say(PROBLEM_TEXT[result.value.problem], null, true);
    say('skillSaved', editing.name);
    setEditing(null);
    settle();
  };

  const turnOff = async (s: SkillView) => {
    if (busy) return;
    setBusy(true);
    const result = await archiveSkill(bridge, { name: s.name, botId: s.botId });
    setBusy(false);
    if (!result.ok || !result.value) return say('skillsActionError', null, true);
    say('skillsTurnedOff', s.name);
    settle();
  };

  const turnOn = async (s: SkillView) => {
    if (busy) return;
    setBusy(true);
    const result = await unarchiveSkill(bridge, { name: s.name, botId: s.botId });
    setBusy(false);
    if (!result.ok || !result.value) return say('skillsActionError', null, true);
    say('skillsTurnedOn', s.name);
    settle();
  };

  const remove = async (s: SkillView) => {
    if (busy) return;
    if (confirming !== keyOf(s)) {
      setConfirming(keyOf(s));
      return;
    }
    setBusy(true);
    const result = await removeSkill(bridge, s.name, s.botId);
    setBusy(false);
    setConfirming(null);
    if (!result.ok || !result.value) return say('skillRemoveError', null, true);
    say('skillsDeleted', s.name);
    settle();
  };

  const status = note && (
    <p className={note.alert ? 'skills-note skills-note-alert' : 'skills-note'} role={note.alert ? 'alert' : 'status'}>
      {note.text}
    </p>
  );

  if (data === 'loading') return <p className="muted">{t('skillsLoading')}</p>;
  if (data === 'error') return <p role="alert">{t('skillsListError')}</p>;

  const used = (s: SkillView): string => {
    const times = s.uses === 0 ? t('skillsNotUsed') : fillTemplate(t('skillsUsed'), { count: String(s.uses) });
    if (s.lastUsed === null) return times;
    const when = new Date(s.lastUsed);
    if (Number.isNaN(when.getTime())) return times;
    return `${times} · ${fillTemplate(t('skillsLastUsed'), { date: DATES[locale].format(when) })}`;
  };

  return (
    <div className="skills-learned">
      <p className="muted small">{t('skillsLearnedIntro')}</p>
      {status}
      {data.proposals.length > 0 && (
        <section aria-labelledby={`${headingId}-proposed`}>
          <h3 id={`${headingId}-proposed`} className="skills-section-title">
            {t('skillsProposedTitle')}
          </h3>
          <ul className="skills-list">
            {data.proposals.map((p) => (
              <li key={p.id} className="skills-row skills-row-proposed">
                <div className="skills-row-main">
                  <span className="skills-name" dir="ltr">
                    {p.skillName}
                  </span>
                  <span className="skills-chip">{t('skillsStateProposed')}</span>
                  <p className="skills-line" dir="auto">
                    {p.text}
                  </p>
                  {p.botName && (
                    <p className="muted small">
                      <bdi>{fillTemplate(t('learnForBot'), { name: p.botName })}</bdi>
                    </p>
                  )}
                  {p.skillSteps && (
                    <details className="skills-steps">
                      <summary>{t('learnShowSteps')}</summary>
                      <pre dir="auto">{p.skillSteps}</pre>
                    </details>
                  )}
                </div>
                <div className="skills-row-actions">
                  <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => void approve(p)}>
                    {t('skillsApprove')}
                  </button>
                  <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void notNow(p)}>
                    {t('skillsNotNow')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby={`${headingId}-saved`}>
        <h3 id={`${headingId}-saved`} ref={heading} tabIndex={-1} className="skills-section-title">
          {t('skillsSavedTitle')}
        </h3>
        {data.skills.length === 0 ? (
          <p className="muted">{t('skillsLearnedEmpty')}</p>
        ) : (
          <ul className="skills-list">
            {data.skills.map((s) => {
              const key = keyOf(s);
              const asking = confirming === key;
              if (editing?.key === key) {
                return (
                  <li key={key} className="skills-row">
                    <form
                      className="skills-form"
                      aria-label={fillTemplate(t('skillsEditLabel'), { name: s.name })}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveEdit();
                      }}
                      onKeyDown={(e) => {
                        // Esc backs out of the edit, not the whole pop-up.
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditing(null);
                          heading.current?.focus();
                        }
                      }}
                    >
                      <span className="skills-name" dir="ltr">
                        {s.name}
                      </span>
                      <label htmlFor={`${editId}-d`}>{t('skillDescriptionLabel')}</label>
                      <input
                        id={`${editId}-d`}
                        autoFocus
                        dir="auto"
                        value={editing.description}
                        maxLength={1024}
                        onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                      />
                      <label htmlFor={`${editId}-b`}>{t('skillStepsLabel')}</label>
                      <textarea
                        id={`${editId}-b`}
                        dir="auto"
                        rows={6}
                        value={editing.body}
                        onChange={(e) => setEditing({ ...editing, body: e.target.value })}
                      />
                      <div className="skills-row-actions">
                        <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
                          {t('skillsEditSave')}
                        </button>
                        <button type="button" className="btn btn-ghost btn-small" onClick={() => setEditing(null)}>
                          {t('skillsEditCancel')}
                        </button>
                      </div>
                    </form>
                  </li>
                );
              }
              return (
                <li key={key} className="skills-row">
                  <div className="skills-row-main">
                    <span className="skills-name" dir="ltr">
                      {s.name}
                    </span>
                    <span className="skills-chip">{t(ORIGIN_WORDS[s.origin])}</span>
                    {s.botId !== null && <span className="skills-chip">{t('skillsForBot')}</span>}
                    <p className="skills-line" dir="auto">
                      {s.description}
                    </p>
                    <p className="muted small">{used(s)}</p>
                    {asking && (
                      <p className="skills-note-alert small" role="alert">
                        {fillTemplate(t('skillsDeleteQuestion'), { name: s.name })}
                      </p>
                    )}
                  </div>
                  <div className="skills-row-actions">
                    {onUse && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        aria-label={fillTemplate(t('skillsUseLabel'), { name: s.name })}
                        onClick={() => onUse(s.name)}
                      >
                        {t('skillsUse')}
                      </button>
                    )}
                    <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void startEdit(s)}>
                      {t('skillsEditOne')}
                    </button>
                    <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void turnOff(s)}>
                      {t('skillsTurnOff')}
                    </button>
                    <button
                      type="button"
                      className={asking ? 'btn btn-small btn-danger-fill' : 'btn btn-ghost btn-small btn-danger'}
                      disabled={busy}
                      onClick={() => void remove(s)}
                      onBlur={() => setConfirming((now) => (now === key ? null : now))}
                    >
                      {t(asking ? 'skillsDeleteConfirm' : 'skillsDelete')}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {data.off.length > 0 && (
        <section aria-labelledby={`${headingId}-off`}>
          <h3 id={`${headingId}-off`} className="skills-section-title">
            {t('skillsOffTitle')}
          </h3>
          <ul className="skills-list">
            {data.off.map((s) => (
              <li key={keyOf(s)} className="skills-row skills-row-off">
                <div className="skills-row-main">
                  <span className="skills-name" dir="ltr">
                    {s.name}
                  </span>
                  <p className="skills-line" dir="auto">
                    {s.description}
                  </p>
                </div>
                <div className="skills-row-actions">
                  <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void turnOn(s)}>
                    {t('skillsTurnOn')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
