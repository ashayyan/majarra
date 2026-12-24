import { useEffect, useId, useRef, useState } from 'react';
import type { LearnProposalView, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { EmptyNote, LoadError } from '../states/Blocks';
import { RowMenu } from '../states/RowMenu';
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
import { Steps } from './Steps';
import { skillTitle } from './skillTitle';

const DATES = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });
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
 * press), then the person's skills with their state, and the ones turned off. A saved skill is one
 * row: Use in this chat (Edit where there is no chat), and in its menu Edit, Turn off (moved out of
 * the bots' sight, kept on disk) and Delete, which asks once more.
 */
interface LearnedSkillsProps {
  bridge: MajarraBridge;
  botId: string | null;
  onUse?: ((name: string) => void) | undefined;
  /** The way to the first skill: opens the Install tab. */
  onAdd: () => void;
}

export function LearnedSkills({ bridge, botId, onUse, onAdd }: LearnedSkillsProps) {
  const t = useT();
  const headingId = useId();
  const editId = useId();
  const [data, setData] = useState<Loaded | 'loading' | 'error'>('loading');
  const [note, setNote] = useState<{ text: string; alert: boolean } | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  /** The row whose menu button takes the focus back when its edit or question closes. */
  const backTo = useRef<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (confirming !== null) confirmButton.current?.focus();
  }, [confirming]);
  useEffect(() => {
    if (backTo.current === null || editing !== null || confirming !== null) return;
    root.current?.querySelector<HTMLElement>(`[data-row-menu="${CSS.escape(backTo.current)}"]`)?.focus();
    backTo.current = null;
  }, [editing, confirming]);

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
    say('skillsApproved', skillTitle(p.skillName ?? ''));
    settle();
  };

  const notNow = async (p: LearnProposalView) => {
    if (busy) return;
    setBusy(true);
    const dropped = await discardProposal(bridge, p.id);
    setBusy(false);
    if (!dropped) return say('learnSaveFailed', null, true);
    say('skillsNotNowDone', skillTitle(p.skillName ?? ''));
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
    say('skillSaved', skillTitle(editing.name));
    setEditing(null);
    settle();
  };

  const turnOff = async (s: SkillView) => {
    if (busy) return;
    setBusy(true);
    const result = await archiveSkill(bridge, { name: s.name, botId: s.botId });
    setBusy(false);
    if (!result.ok || !result.value) return say('skillsActionError', null, true);
    say('skillsTurnedOff', skillTitle(s.name));
    settle();
  };

  const turnOn = async (s: SkillView) => {
    if (busy) return;
    setBusy(true);
    const result = await unarchiveSkill(bridge, { name: s.name, botId: s.botId });
    setBusy(false);
    if (!result.ok || !result.value) return say('skillsActionError', null, true);
    say('skillsTurnedOn', skillTitle(s.name));
    settle();
  };

  const remove = async (s: SkillView) => {
    if (busy) return;
    setBusy(true);
    const result = await removeSkill(bridge, s.name, s.botId);
    setBusy(false);
    setConfirming(null);
    if (!result.ok || !result.value) return say('skillRemoveError', null, true);
    say('skillsDeleted', skillTitle(s.name));
    settle();
  };

  const stopEdit = () => {
    if (editing !== null) backTo.current = editing.key;
    setEditing(null);
  };
  const keep = () => {
    backTo.current = confirming;
    setConfirming(null);
  };

  const status = note && (
    <p className={note.alert ? 'skills-note skills-note-alert' : 'skills-note'} role={note.alert ? 'alert' : 'status'}>
      {note.text}
    </p>
  );

  if (data === 'loading') return <p className="muted">{t('skillsLoading')}</p>;
  if (data === 'error') {
    return (
      <div className="skills-pane">
        <LoadError
          onRetry={() => {
            setData('loading');
            setReload((n) => n + 1);
          }}
        >
          {t('skillsListError')}
        </LoadError>
      </div>
    );
  }

  const used = (s: SkillView): string => {
    const times = s.uses === 0 ? t('skillsNotUsed') : fillTemplate(t('skillsUsed'), { count: String(s.uses) });
    if (s.lastUsed === null) return times;
    const when = new Date(s.lastUsed);
    if (Number.isNaN(when.getTime())) return times;
    return `${times}, ${fillTemplate(t('skillsLastUsed'), { date: DATES.format(when) })}`;
  };

  return (
    <div className="skills-pane" ref={root}>
      <p className="app-part-intro">{t('skillsLearnedIntro')}</p>
      {status}
      {data.proposals.length > 0 && (
        <section className="app-part" aria-labelledby={`${headingId}-proposed`}>
          <h3 id={`${headingId}-proposed`} className="catalogue-title">
            {t('skillsProposedTitle')}
          </h3>
          <ul className="app-rows">
            {data.proposals.map((p) => (
              <li key={p.id} className="app-row skills-ask" data-plain>
                <div className="app-words">
                  <span className="app-title">
                    <span className="connection-name skills-name">{skillTitle(p.skillName ?? '')}</span>
                    {p.botName && (
                      <span className="app-state">
                        <bdi>{fillTemplate(t('learnForBot'), { name: p.botName })}</bdi>
                      </span>
                    )}
                  </span>
                  <span className="app-state" dir="auto">
                    {p.text}
                  </span>
                </div>
                <div className="app-end">
                  <button type="button" className="btn btn-small" disabled={busy} onClick={() => void approve(p)}>
                    {t('skillsApprove')}
                  </button>
                  <button type="button" className="btn btn-small btn-quiet" disabled={busy} onClick={() => void notNow(p)}>
                    {t('skillsNotNow')}
                  </button>
                </div>
                {p.skillSteps && <Steps steps={p.skillSteps} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="app-part" aria-labelledby={`${headingId}-saved`}>
        <h3 id={`${headingId}-saved`} ref={heading} tabIndex={-1} className="catalogue-title">
          {t('skillsSavedTitle')}
        </h3>
        {data.skills.length === 0 ? (
          <EmptyNote
            icon="spark"
            action={
              <button type="button" className="btn" onClick={onAdd}>
                {t('skillsAddFirst')}
              </button>
            }
          >
            {t('skillsLearnedEmpty')}
          </EmptyNote>
        ) : (
          <ul className="app-rows">
            {data.skills.map((s) => {
              const key = keyOf(s);
              if (editing?.key === key) {
                return (
                  <li key={key} className="skills-editing">
                    <form
                      className="skills-form"
                      aria-label={fillTemplate(t('skillsEditLabel'), { name: skillTitle(s.name) })}
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveEdit();
                      }}
                      onKeyDown={(e) => {
                        // Esc backs out of the edit, not the whole pop-up.
                        if (e.key === 'Escape') {
                          e.preventDefault();
                          e.stopPropagation();
                          stopEdit();
                        }
                      }}
                    >
                      <div className="app-words">
                        <span className="connection-name skills-name">{skillTitle(s.name)}</span>
                        <span className="app-state">{fillTemplate(t('skillsTyped'), { name: s.name })}</span>
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor={`${editId}-d`}>
                          {t('skillDescriptionLabel')}
                        </label>
                        <input
                          id={`${editId}-d`}
                          className="field"
                          autoFocus
                          dir="auto"
                          value={editing.description}
                          maxLength={1024}
                          onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                        />
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor={`${editId}-b`}>
                          {t('skillStepsLabel')}
                        </label>
                        <textarea
                          id={`${editId}-b`}
                          className="field"
                          dir="auto"
                          rows={8}
                          value={editing.body}
                          onChange={(e) => setEditing({ ...editing, body: e.target.value })}
                        />
                      </div>
                      <div className="app-ask">
                        <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
                          {t('skillsEditSave')}
                        </button>
                        <button type="button" className="btn btn-small" onClick={stopEdit}>
                          {t('skillsEditCancel')}
                        </button>
                      </div>
                    </form>
                  </li>
                );
              }
              return (
                <li key={key} className="app-row" data-plain>
                  <div className="app-words">
                    <span className="app-title">
                      <span className="connection-name skills-name">{skillTitle(s.name)}</span>
                      <span className="app-state">{t(ORIGIN_WORDS[s.origin])}</span>
                      {s.botId !== null && <span className="tag">{t('skillsForBot')}</span>}
                    </span>
                    <span className="app-state" dir="auto">
                      {s.description}
                    </span>
                    <span className="app-state">{used(s)}</span>
                  </div>
                  <div className="app-end">
                    {onUse ? (
                      <button type="button" className="btn btn-small" aria-label={fillTemplate(t('actionNamed'), { action: t('skillsUse'), name: skillTitle(s.name) })} onClick={() => onUse(s.name)}>
                        {t('skillsUse')}
                      </button>
                    ) : (
                      <button type="button" className="btn btn-small" disabled={busy} aria-label={fillTemplate(t('skillsEditLabel'), { name: skillTitle(s.name) })} onClick={() => void startEdit(s)}>
                        {t('skillsEditOne')}
                      </button>
                    )}
                    <RowMenu
                      label={fillTemplate(t('moreFor'), { name: skillTitle(s.name) })}
                      mark={key}
                      items={[
                        ...(onUse ? [{ id: 'edit', label: t('skillsEditOne'), icon: 'edit' as const, disabled: busy, run: () => void startEdit(s) }] : []),
                        { id: 'off', label: t('skillsTurnOff'), icon: 'power', disabled: busy, run: () => void turnOff(s) },
                        { id: 'delete', label: t('skillsDelete'), icon: 'trash', bad: true, disabled: busy, run: () => setConfirming(key) },
                      ]}
                    />
                  </div>
                  {confirming === key && (
                    <div
                      className="app-more skills-question"
                      role="alert"
                      onKeyDown={(e) => {
                        if (e.key !== 'Escape') return;
                        e.preventDefault();
                        e.stopPropagation();
                        keep();
                      }}
                    >
                      <p>{fillTemplate(t('skillsDeleteQuestion'), { name: skillTitle(s.name) })}</p>
                      <div className="app-ask">
                        <button ref={confirmButton} type="button" className="btn btn-small btn-bad" disabled={busy} onClick={() => void remove(s)}>
                          {t('skillsDeleteConfirm')}
                        </button>
                        <button type="button" className="btn btn-small" onClick={keep}>
                          {t('skillKeep')}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {data.off.length > 0 && (
        <section className="app-part" aria-labelledby={`${headingId}-off`}>
          <h3 id={`${headingId}-off`} className="catalogue-title">
            {t('skillsOffTitle')}
          </h3>
          <ul className="app-rows">
            {data.off.map((s) => (
              <li key={keyOf(s)} className="app-row" data-plain data-off>
                <div className="app-words">
                  <span className="connection-name skills-name">{skillTitle(s.name)}</span>
                  <span className="app-state" dir="auto">
                    {s.description}
                  </span>
                </div>
                <div className="app-end">
                  <button type="button" className="btn btn-small" disabled={busy} aria-label={fillTemplate(t('skillsTurnOnLabel'), { name: skillTitle(s.name) })} onClick={() => void turnOn(s)}>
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
