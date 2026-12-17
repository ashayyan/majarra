import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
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
      setProblem(result.ok ? 'skillProblemSteps' : 'skillDraftError');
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
    setStatus(fillTemplate(t('skillSaved'), { name: result.value.saved.name }));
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
    setStatus(fillTemplate(t('skillRemoved'), { name }));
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
    setStatus(fillTemplate(t('skillUndone'), { name: skill.name, version: String(result.value.version) }));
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
    setStatus(fillTemplate(t('skillRestored'), { name: skill.name }));
    setReload((n) => n + 1);
  };

  return (
    <section className="skills-section" aria-labelledby={headingId}>
      <h3 id={headingId} className="skills-title">
        {t('skillsTitle')}
      </h3>
      <p className="muted small">{t(botId === null ? 'skillsHintShared' : 'skillsHintBot')}</p>
      <p className="skills-status" aria-live="polite">
        {status}
      </p>
      {problem !== null && (
        <p role="alert" className="skills-problem">
          {t(problem)}
        </p>
      )}

      {view.kind === 'list' && (
        <>
          {/* Dec 17 tidy-up: the list of skills lives in the Skills pop-up only; here, a way to it. */}
          {onOpenSkills ? (
            <p className="skills-elsewhere muted small">
              {t('skillsLiveInPopup')}{' '}
              <button type="button" className="btn btn-ghost btn-small" onClick={onOpenSkills}>
                {t('skillsOpenPopup')}
              </button>
            </p>
          ) : (
            <>
            {list.state === 'loading' && <p className="muted small">{t('skillsLoading')}</p>}
            {list.state === 'error' && (
              <p className="muted small">
                {t('skillsListError')}{' '}
                <button type="button" className="btn btn-ghost btn-small" onClick={() => setReload((n) => n + 1)}>
                  {t('retry')}
                </button>
              </p>
            )}
            {list.state === 'ready' && shown.length === 0 && <p className="muted small">{t('skillsEmpty')}</p>}
            {shown.length > 0 && (
              <ul className="skills-list" aria-label={t('skillsTitle')}>
                {shown.map((skill) => (
                  <li key={skill.name} className="skills-item">
                    <div className="skills-item-text">
                      <span className="skills-name" dir="ltr">
                        {skill.name}
                      </span>
                      <span className="skills-description">{skill.description}</span>
                      <span className="muted small">
                        {fillTemplate(t('skillMeta'), { version: String(skill.version), uses: String(skill.uses) })}
                      </span>
                      {skill.idle !== 'active' && <span className="muted small">{t(skill.idle === 'due' ? 'skillIdleDue' : 'skillIdleStale')}</span>}
                    </div>
                    <div className="skills-actions">
                      <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void edit(skill)}>
                        {t('skillEdit')}
                      </button>
                      {skill.version > 1 && bridge.channels.includes('skills.undo') && (
                        <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void undo(skill)}>
                          {t('skillUndo')}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        disabled={busy}
                        onClick={() => {
                          setProblem(null);
                          setView({ kind: 'confirm', name: skill.name });
                        }}
                      >
                        {t('skillRemove')}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            </>
          )}
          <button
            type="button"
            className="btn btn-primary btn-small"
            disabled={busy}
            onClick={() => {
              setProblem(null);
              setView({ kind: 'write', instructions: '' });
            }}
          >
            {t('skillNew')}
          </button>
          {onRecord && onTry && bridge.channels.includes('recording.start') && (
            <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void record()}>
              {t('skillRecord')}
            </button>
          )}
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
            <details className="skills-archived">
              <summary>{fillTemplate(t('skillArchivedTitle'), { count: String(archived.length) })}</summary>
              <p className="muted small">{t('skillArchivedHint')}</p>
              <ul className="skills-list">
                {archived.map((skill) => (
                  <li key={skill.name} className="skills-item">
                    <div className="skills-item-text">
                      <span className="skills-name" dir="ltr">
                        {skill.name}
                      </span>
                      <span className="skills-description">{skill.description}</span>
                    </div>
                    <div className="skills-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        disabled={busy}
                        aria-label={fillTemplate(t('skillRestoreLabel'), { name: skill.name })}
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
          <label htmlFor={writeId}>{t('skillWriteLabel')}</label>
          <textarea
            id={writeId}
            rows={6}
            maxLength={SKILL_BODY_LIMIT}
            value={view.instructions}
            placeholder={t('skillWritePlaceholder')}
            onChange={(e) => setView({ kind: 'write', instructions: e.target.value })}
          />
          <div className="skills-actions">
            <button type="submit" className="btn btn-primary btn-small" disabled={busy || view.instructions.trim() === ''}>
              {t('skillDraft')}
            </button>
            <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={back}>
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
          <p className="muted small">{t(view.isNew ? 'skillDraftNote' : 'skillEditNote')}</p>
          {view.recorded && recordedHere !== null && recordedHere.secret > 0 && (
            <p className="muted small">{fillTemplate(t('skillRecordedSecret'), { count: String(recordedHere.secret) })}</p>
          )}
          {view.recorded && recordedHere !== null && !recordedHere.tried && <p className="muted small">{t('skillTryFirst')}</p>}
          <label htmlFor={nameId}>{t('skillNameLabel')}</label>
          <input
            id={nameId}
            dir="ltr"
            value={view.name}
            readOnly={!view.isNew}
            maxLength={64}
            onChange={(e) => setView({ ...view, name: e.target.value })}
          />
          <label htmlFor={descriptionId}>{t('skillDescriptionLabel')}</label>
          <input
            id={descriptionId}
            value={view.description}
            maxLength={SKILL_DESCRIPTION_LIMIT}
            onChange={(e) => setView({ ...view, description: e.target.value })}
          />
          <label htmlFor={bodyId}>{t('skillStepsLabel')}</label>
          <textarea
            id={bodyId}
            rows={8}
            value={view.body}
            maxLength={SKILL_BODY_LIMIT}
            onChange={(e) => setView({ ...view, body: e.target.value })}
          />
          <div className="skills-actions">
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
                className="btn btn-ghost btn-small"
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
              <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => tryIt(view)}>
                {t('skillTry')}
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={back}>
              {t('memoryCancel')}
            </button>
          </div>
        </form>
      )}

      {view.kind === 'confirm' && (
        <div className="skills-confirm" role="group" aria-label={t('skillRemove')}>
          <p>{fillTemplate(t('skillRemoveQuestion'), { name: view.name })}</p>
          <div className="skills-actions">
            <button type="button" className="btn btn-ember btn-small" disabled={busy} onClick={() => void remove(view.name)}>
              {t('skillRemove')}
            </button>
            <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={back}>
              {t('skillKeep')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
