import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { HELD } from '../godmode/HeldKey';
import { useT, type MessageKey } from '../i18n';
import { LineIcon, type LineIconName } from '../icons/LineIcon';
import { RowMenu } from '../states/RowMenu';
import { EmptyNote, LoadError } from '../states/Blocks';
import {
  draftSkill,
  getSkillBody,
  listArchivedSkills,
  listSkills,
  removeSkill,
  saveSkill,
  startRecording,
  unarchiveSkill,
  undoSkill,
  SKILL_BODY_LIMIT,
  SKILL_DESCRIPTION_LIMIT,
  type SkillView,
} from './api';
import { ClaudeImport } from './ClaudeImport';
import { PROBLEM_TEXT } from './problem-text';
import { recordedDraft, setRecordedDraft, useRecordedDraft } from './recorded-draft';
import { skillTitle } from './skillTitle';

type ListState = { state: 'loading' } | { state: 'error' } | { state: 'ready'; skills: SkillView[] };
type View =
  | { kind: 'list' }
  | { kind: 'write'; instructions: string }
  | { kind: 'edit'; isNew: boolean; name: string; description: string; body: string; recorded?: true }
  | { kind: 'confirm'; name: string };

/**
 * Skills (P8-B3, P12-S3) inside the memory panel: shared skills on the "you" tab, one bot's on
 * its tab. Write instructions in your own words and Majarra drafts a skill; nothing is kept until
 * you save it. Mount it with a key per tab so each tab starts fresh.
 *
 * P12-S2: with `onRecord` and `onTry`, "Record steps" records what the person does in Majarra's
 * browser. The draft it makes opens here, and Save waits until the person has tried it once in a
 * chat (`onTry` starts that chat's draft; nothing is sent until they send it).
 * P12-S7: once tried, `onRoutine` offers it as a routine instead; the routine editor still asks
 * when it runs, and nothing is kept until the person saves the routine there.
 * P8-B4: a skill unused for 2 weeks or a month says so; "Undo last change" goes back one version;
 * archived skills (moved there from a curator suggestion) wait behind a disclosure to come back.
 */
export function SkillsSection({
  bridge,
  botId,
  onRecord,
  onTry,
  onRoutine,
  onOpenSkills,
}: {
  bridge: MajarraBridge;
  botId: string | null;
  /** Dec 17 tidy-up: open the Skills pop-up, where the list lives; this section then shows no list. */
  onOpenSkills?: (() => void) | undefined;
  onRecord?: () => void;
  onTry?: (draft: string) => void;
  onRoutine?: (start: { name: string; prompt: string; botId: string | null }) => void;
}) {
  const t = useT();
  const headingId = useId();
  const writeId = useId();
  const nameId = useId();
  const descriptionId = useId();
  const bodyId = useId();
  const [reload, setReload] = useState(0);
  const [loaded, setLoaded] = useState<{ key: number; list: ListState } | null>(null);
  const [archived, setArchived] = useState<SkillView[]>([]);
  const [view, setView] = useState<View>(() => {
    const kept = recordedDraft();
    if (kept === null || kept.phase !== 'draft' || kept.botId !== botId) return { kind: 'list' };
    return { kind: 'edit', isNew: true, name: kept.name, description: kept.description, body: kept.body, recorded: true };
  });
  const recorded = useRecordedDraft();
  const recordedHere = recorded !== null && recorded.phase === 'draft' && recorded.botId === botId ? recorded : null;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [status, setStatus] = useState('');

  useEffect(() => {
    let live = true;
    void listSkills(bridge, botId).then((result) => {
      if (!live) return;
      setLoaded({ key: reload, list: result.ok ? { state: 'ready', skills: result.value } : { state: 'error' } });
    });
    void listArchivedSkills(bridge, botId).then((result) => {
      if (live) setArchived(result.ok ? result.value.filter((s) => s.botId === botId) : []);
    });
    return () => {
      live = false;
    };
  }, [bridge, botId, reload]);

  if (!bridge.channels.includes('skills.list')) return null;
  const list: ListState = loaded === null || loaded.key !== reload ? { state: 'loading' } : loaded.list;
  // On a bot's tab, its own skills; shared ones show on the "you" tab.
  const shown = list.state === 'ready' ? list.skills.filter((s) => s.botId === botId) : [];

  const back = () => {
    setProblem(null);
    if (view.kind === 'edit' && view.recorded) setRecordedDraft(null);
    setView({ kind: 'list' });
  };

  const record = async () => {
    if (!onRecord) return;
    setBusy(true);
    setProblem(null);
    const result = await startRecording(bridge);
    setBusy(false);
    if (!result.ok) {
      setProblem('skillRecordError');
      return;
    }
    setRecordedDraft({ phase: 'recording', botId });
    onRecord();
  };

  const tryIt = (form: { name: string; description: string; body: string }) => {
    if (!onTry || recordedHere === null) return;
    setRecordedDraft({ ...recordedHere, name: form.name, description: form.description, body: form.body, tried: true });
    onTry(fillTemplate(t('skillTryDraft'), { steps: form.body }));
  };

  const draft = async (instructions: string) => {
    setBusy(true);
    setProblem(null);
    const result = await draftSkill(bridge, instructions);
    setBusy(false);
    if (!result.ok || result.value === null) {
      setProblem(result.ok ? 'skillProblemSteps' : result.code === HELD ? 'skillProblemSecret' : 'skillDraftError');
      return;
    }
    setView({ kind: 'edit', isNew: true, ...result.value });
  };

  const edit = async (skill: SkillView) => {
    setBusy(true);
    setProblem(null);
    const result = await getSkillBody(bridge, skill.name, botId);
    setBusy(false);
    if (!result.ok || result.value === null) {
      setProblem('skillOpenError');
      return;
    }
    setView({ kind: 'edit', isNew: false, name: skill.name, description: skill.description, body: result.value });
  };

  const save = async (form: { name: string; description: string; body: string }) => {
    setBusy(true);
    setProblem(null);
    // Only these four keys: main's schema refuses any other.
    const result = await saveSkill(bridge, { name: form.name.trim(), description: form.description.trim(), body: form.body, botId });
    setBusy(false);
    if (!result.ok) {
      setProblem('skillSaveError');
      return;
    }
    if ('problem' in result.value) {
      setProblem(PROBLEM_TEXT[result.value.problem]);
      return;
    }
    if (view.kind === 'edit' && view.recorded) setRecordedDraft(null);
    setStatus(fillTemplate(t('skillSaved'), { name: skillTitle(result.value.saved.name) }));
    setView({ kind: 'list' });
    setReload((n) => n + 1);
  };

  const remove = async (name: string) => {
    setBusy(true);
    const result = await removeSkill(bridge, name, botId);
    setBusy(false);
    if (!result.ok) {
      setProblem('skillRemoveError');
      return;
    }
    setStatus(fillTemplate(t('skillRemoved'), { name: skillTitle(name) }));
    setView({ kind: 'list' });
    setReload((n) => n + 1);
  };

  const undo = async (skill: SkillView) => {
    setBusy(true);
    setProblem(null);
    const result = await undoSkill(bridge, { name: skill.name, botId });
    setBusy(false);
    if (!result.ok || result.value === null) {
      setProblem('skillUndoError');
      return;
    }
    setStatus(fillTemplate(t('skillUndone'), { name: skillTitle(skill.name), version: String(result.value.version) }));
    setReload((n) => n + 1);
  };

  const restore = async (skill: SkillView) => {
    setBusy(true);
    setProblem(null);
    const result = await unarchiveSkill(bridge, { name: skill.name, botId });
    setBusy(false);
    if (!result.ok || !result.value) {
      setProblem('skillRestoreError');
      return;
    }
    setStatus(fillTemplate(t('skillRestored'), { name: skillTitle(skill.name) }));
    setReload((n) => n + 1);
  };

  return (
    <section className="skills-section" aria-labelledby={headingId}>
      <h3 id={headingId} className="catalogue-title">
        {t('skillsTitle')}
      </h3>
      <p className="app-part-intro">{t(botId === null ? 'skillsHintShared' : 'skillsHintBot')}</p>
      <p className="skills-status" aria-live="polite">
        {status}
      </p>
      {problem !== null && (
        <p role="alert" className="connections-error">
          {t(problem)}
        </p>
      )}

      {view.kind === 'list' && (
        <>
          {/* Dec 17 tidy-up: the list of skills lives in the Skills pop-up only; here, a way to it. */}
          {!onOpenSkills && (
            <>
              {list.state === 'loading' && <p className="connections-empty">{t('skillsLoading')}</p>}
              {list.state === 'error' && (
                <LoadError onRetry={() => setReload((n) => n + 1)}>{t('skillsListError')}</LoadError>
              )}
              {list.state === 'ready' && shown.length === 0 && <EmptyNote icon="spark">{t('skillsEmpty')}</EmptyNote>}
              {shown.length > 0 && (
                <ul className="app-rows" aria-label={t('skillsTitle')}>
                  {shown.map((skill) => (
                    <li key={skill.name} className="app-row" data-plain>
                      <div className="app-words">
                        <span className="connection-name skills-name">{skillTitle(skill.name)}</span>
                        <span className="app-state">{skill.description}</span>
                        <span className="app-state">{fillTemplate(t('skillMeta'), { version: String(skill.version), uses: String(skill.uses) })}</span>
                        {skill.idle !== 'active' && <span className="app-state">{t(skill.idle === 'due' ? 'skillIdleDue' : 'skillIdleStale')}</span>}
                      </div>
                      <div className="app-end">
                        <button type="button" className="btn btn-small" disabled={busy} aria-label={fillTemplate(t('skillsEditLabel'), { name: skillTitle(skill.name) })} onClick={() => void edit(skill)}>
                          {t('skillEdit')}
                        </button>
                        <RowMenu
                          label={fillTemplate(t('moreFor'), { name: skillTitle(skill.name) })}
                          items={[
                            ...(skill.version > 1 && bridge.channels.includes('skills.undo')
                              ? [{ id: 'undo', label: t('skillUndo'), icon: 'undo' as const, disabled: busy, run: () => void undo(skill) }]
                              : []),
                            {
                              id: 'remove',
                              label: t('skillRemove'),
                              icon: 'trash',
                              bad: true,
                              disabled: busy,
                              run: () => {
                                setProblem(null);
                                setView({ kind: 'confirm', name: skill.name });
                              },
                            },
                          ]}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <div className="skills-start">
            {/* Dec 17 tidy-up: the list of skills lives in the Skills pop-up only; here, a way to it. */}
            {onOpenSkills && <StartRow icon="spark" label={t('skillsOpenPopup')} hint={t('skillsLiveInPopup')} onPress={onOpenSkills} />}
            <StartRow
              icon="plus"
              label={t('skillNew')}
              hint={t('skillNewHint')}
              disabled={busy}
              onPress={() => {
                setProblem(null);
                setView({ kind: 'write', instructions: '' });
              }}
            />
            {onRecord && onTry && bridge.channels.includes('recording.start') && (
              <StartRow icon="play" label={t('skillRecord')} hint={t('skillRecordHint')} disabled={busy} onPress={() => void record()} />
            )}
          </div>
          {bridge.channels.includes('skills.importPick') && (
            <ClaudeImport
              bridge={bridge}
              botId={botId}
              onDone={(done) => {
                const line = fillTemplate(t('skillImportDone'), { skills: String(done.skills), facts: String(done.facts) });
                setStatus(done.refused > 0 ? `${line} ${fillTemplate(t('skillImportRefused'), { count: String(done.refused) })}` : line);
                setReload((n) => n + 1);
              }}
            />
          )}
          {!onOpenSkills && archived.length > 0 && (
            <details className="setup-fold">
              <summary>
                <LineIcon name="chevron" className="setup-fold-mark" />
                {fillTemplate(t('skillArchivedTitle'), { count: String(archived.length) })}
              </summary>
              <p className="field-hint">{t('skillArchivedHint')}</p>
              <ul className="app-rows">
                {archived.map((skill) => (
                  <li key={skill.name} className="app-row" data-plain data-off>
                    <div className="app-words">
                      <span className="connection-name skills-name">{skillTitle(skill.name)}</span>
                      <span className="app-state">{skill.description}</span>
                    </div>
                    <div className="app-end">
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={busy}
                        aria-label={fillTemplate(t('skillRestoreLabel'), { name: skillTitle(skill.name) })}
                        onClick={() => void restore(skill)}
                      >
                        {t('skillRestore')}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}

      {view.kind === 'write' && (
        <form
          className="skills-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (view.instructions.trim() !== '') void draft(view.instructions);
          }}
        >
          <div className="field-group">
            <label className="field-label" htmlFor={writeId}>
              {t('skillWriteLabel')}
            </label>
            <textarea
              id={writeId}
              className="field"
              rows={6}
              maxLength={SKILL_BODY_LIMIT}
              value={view.instructions}
              placeholder={t('skillWritePlaceholder')}
              onChange={(e) => setView({ kind: 'write', instructions: e.target.value })}
            />
          </div>
          <div className="app-ask">
            <button type="submit" className="btn btn-primary btn-small" disabled={busy || view.instructions.trim() === ''}>
              {t('skillDraft')}
            </button>
            <button type="button" className="btn btn-small" disabled={busy} onClick={back}>
              {t('memoryCancel')}
            </button>
          </div>
        </form>
      )}

      {view.kind === 'edit' && (
        <form
          className="skills-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save(view);
          }}
        >
          <p className="field-hint">{t(view.isNew ? 'skillDraftNote' : 'skillEditNote')}</p>
          {view.recorded && recordedHere !== null && recordedHere.secret > 0 && (
            <p className="field-hint">{fillTemplate(t('skillRecordedSecret'), { count: String(recordedHere.secret) })}</p>
          )}
          {view.recorded && recordedHere !== null && !recordedHere.tried && <p className="field-hint">{t('skillTryFirst')}</p>}
          <div className="field-group">
            <label className="field-label" htmlFor={nameId}>
              {t('skillNameLabel')}
            </label>
            <input
              id={nameId}
              className="field"
              value={view.name}
              readOnly={!view.isNew}
              maxLength={64}
              onChange={(e) => setView({ ...view, name: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={descriptionId}>
              {t('skillDescriptionLabel')}
            </label>
            <input
              id={descriptionId}
              className="field"
              value={view.description}
              maxLength={SKILL_DESCRIPTION_LIMIT}
              onChange={(e) => setView({ ...view, description: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={bodyId}>
              {t('skillStepsLabel')}
            </label>
            <textarea
              id={bodyId}
              className="field"
              rows={8}
              value={view.body}
              maxLength={SKILL_BODY_LIMIT}
              onChange={(e) => setView({ ...view, body: e.target.value })}
            />
          </div>
          <div className="app-ask">
            <button
              type="submit"
              className="btn btn-primary btn-small"
              disabled={busy || (view.recorded === true && (recordedHere === null || !recordedHere.tried))}
            >
              {t('skillSave')}
            </button>
            {view.recorded && recordedHere !== null && recordedHere.tried && onRoutine && (
              <button
                type="button"
                className="btn btn-small"
                disabled={busy}
                onClick={() => {
                  setRecordedDraft({ ...recordedHere, name: view.name, description: view.description, body: view.body });
                  onRoutine({ name: view.name, prompt: fillTemplate(t('skillRoutinePrompt'), { steps: view.body }), botId });
                }}
              >
                {t('skillAsRoutine')}
              </button>
            )}
            {view.recorded && recordedHere !== null && onTry && (
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => tryIt(view)}>
                {t('skillTry')}
              </button>
            )}
            <button type="button" className="btn btn-small" disabled={busy} onClick={back}>
              {t('memoryCancel')}
            </button>
          </div>
        </form>
      )}

      {view.kind === 'confirm' && (
        <div className="confirm" role="group" aria-label={t('skillRemove')}>
          <p>{fillTemplate(t('skillRemoveQuestion'), { name: skillTitle(view.name) })}</p>
          <div className="app-ask">
            <button type="button" className="btn btn-bad-fill btn-small" disabled={busy} onClick={() => void remove(view.name)}>
              {t('skillRemove')}
            </button>
            <button type="button" className="btn btn-small" disabled={busy} onClick={back}>
              {t('skillKeep')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

/** One way to begin, as a row: what it is called and what happens. */
function StartRow({ icon, label, hint, disabled, onPress }: { icon: LineIconName; label: string; hint: string; disabled?: boolean; onPress: () => void }) {
  const hintId = useId();
  return (
    <button type="button" className="row" aria-describedby={hintId} disabled={disabled} onClick={onPress}>
      <LineIcon name={icon} />
      <span className="row-text">
        <b>{label}</b>{' '}
        <small id={hintId}>{hint}</small>
      </span>
    </button>
  );
}
