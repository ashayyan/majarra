import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { useLandFocus } from '../states/useLandFocus';
import {
  applySkillInstall,
  listSkills,
  pickSkillInstall,
  saveSkill,
  SKILL_DESCRIPTION_LIMIT,
  SKILL_NAME,
  type InstallCandidate,
  type InstallPreview,
} from './api';
import { PROBLEM_TEXT } from './problem-text';
import { Steps } from './Steps';
import { STARTER_SKILLS } from './starters';
import { skillTitle } from './skillTitle';

type Way = 'starters' | 'write' | 'file';
const WAYS: readonly { id: Way; words: MessageKey }[] = [
  { id: 'starters', words: 'skillsWayStarters' },
  { id: 'write', words: 'skillsWayWrite' },
  { id: 'file', words: 'skillsWayFile' },
];
const keepable = (s: InstallCandidate): boolean => s.problem === null && !s.taken;

interface Note {
  text: string;
  alert: boolean;
  /** A skill just kept, offered for this chat. */
  use?: string;
}

/**
 * The Install tab: add a skill from scratch in one of three ways. A starter (written for Majarra)
 * is saved on Add; a skill the person writes is saved on Save; a SKILL.md file
 * or folder they pick is read by main and shown in full, and only the skills they tick are kept,
 * on Keep. Text from a file is the skill's steps, a guide a bot reads for a task: never an order
 * to Majarra itself, and the tool permissions written in it are left out. Every skill added here
 * is shared by every bot.
 */
export function InstallSkills({ bridge, onUse }: { bridge: MajarraBridge; onUse?: ((name: string) => void) | undefined }) {
  const t = useT();
  const id = useId();
  const [way, setWay] = useState<Way>('starters');
  const [have, setHave] = useState<ReadonlySet<string>>(new Set());
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', description: '', body: '' });
  const [preview, setPreview] = useState<InstallPreview | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());

  const [reload, setReload] = useState(0);
  useEffect(() => {
    let live = true;
    void listSkills(bridge, null).then((result) => {
      if (live && result.ok) setHave(new Set(result.value.map((s) => s.name)));
    });
    return () => {
      live = false;
    };
  }, [bridge, reload]);

  // Add turns into the word Added.
  const root = useRef<HTMLDivElement>(null);
  useLandFocus(root);

  const fail = (key: MessageKey) => setNote({ text: t(key), alert: true });
  const kept = (name: string) => {
    setNote({ text: fillTemplate(t('skillSaved'), { name: skillTitle(name) }), alert: false, use: name });
    setHave((now) => new Set([...now, name]));
  };

  const save = async (skill: { name: string; description: string; body: string }): Promise<boolean> => {
    setBusy(true);
    setNote(null);
    const result = await saveSkill(bridge, { ...skill, botId: null });
    setBusy(false);
    if (!result.ok) {
      fail('skillSaveError');
      return false;
    }
    if ('problem' in result.value) {
      fail(PROBLEM_TEXT[result.value.problem]);
      return false;
    }
    kept(result.value.saved.name);
    return true;
  };

  const addStarter = (name: string) => {
    const starter = STARTER_SKILLS.find((s) => s.name === name);
    if (!starter || busy) return;
    void save({ name: starter.name, description: starter.description, body: starter.steps });
  };

  const submitWritten = async () => {
    if (busy) return;
    const skill = { name: form.name.trim(), description: form.description.trim(), body: form.body.trim() };
    if (!SKILL_NAME.test(skill.name)) return fail(PROBLEM_TEXT.name);
    if (skill.description === '') return fail(PROBLEM_TEXT.description);
    if (skill.body === '') return fail(PROBLEM_TEXT.steps);
    if (await save(skill)) setForm({ name: '', description: '', body: '' });
  };

  const pick = async (from: 'file' | 'folder') => {
    if (busy) return;
    setNote(null);
    setBusy(true);
    const result = await pickSkillInstall(bridge, from);
    setBusy(false);
    if (!result.ok) return fail('skillsFileError');
    const found = result.value;
    if (found === null) return;
    if (found.skills.length === 0) return fail('skillsFileNothing');
    setPreview(found);
    setTicked(new Set(found.skills.filter(keepable).map((s) => s.name)));
  };

  const keepPicked = async () => {
    if (!preview || busy || ticked.size === 0) return;
    setBusy(true);
    const result = await applySkillInstall(bridge, preview.id, [...ticked]);
    setBusy(false);
    setPreview(null);
    if (!result.ok) return fail(result.code === 'NOT_FOUND' ? 'skillImportExpired' : 'skillsFileError');
    const { skills, refused } = result.value;
    const done = fillTemplate(t('skillsFileDone'), { count: String(skills) });
    const only = skills === 1 && ticked.size === 1 ? [...ticked][0] : undefined;
    setNote({
      text: refused > 0 ? `${done} ${fillTemplate(t('skillImportRefused'), { count: String(refused) })}` : done,
      alert: refused > 0,
      ...(only !== undefined && { use: only }),
    });
    setReload((n) => n + 1);
  };

  const toggle = (name: string) =>
    setTicked((now) => {
      const next = new Set(now);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  return (
    <div className="skills-pane" ref={root}>
      <p className="app-part-intro">{t('skillsInstallIntro')}</p>
      <div className="chip-row skills-ways" role="group" aria-label={t('skillsInstallWays')}>
        {WAYS.map((w) => (
          <button
            key={w.id}
            type="button"
            className="chip"
            aria-pressed={way === w.id}
            onClick={() => {
              setWay(w.id);
              setNote(null);
            }}
          >
            {t(w.words)}
          </button>
        ))}
      </div>
      {note && (
        <div className="skills-note-row">
          <p className={note.alert ? 'skills-note skills-note-alert' : 'skills-note'} role={note.alert ? 'alert' : 'status'}>
            {note.text}
          </p>
          {note.use !== undefined && onUse && (
            <button
              type="button"
              className="btn btn-small"
              aria-label={fillTemplate(t('actionNamed'), { action: t('skillsUse'), name: skillTitle(note.use) })}
              onClick={() => onUse(note.use ?? '')}
            >
              {t('skillsUse')}
            </button>
          )}
        </div>
      )}

      {way === 'starters' && (
        <>
          <p className="field-hint">{t('skillsStarterNote')}</p>
          <ul className="app-rows">
            {STARTER_SKILLS.map((s) => (
              <li key={s.name} className="app-row" data-plain data-land tabIndex={-1}>
                <div className="app-words">
                  <span className="connection-name skills-name">{skillTitle(s.name)}</span>
                  <span className="app-state">{s.description}</span>
                </div>
                <div className="app-end">
                  {have.has(s.name) ? (
                    <span className="app-state">{t('skillsStarterAdded')}</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy}
                      aria-label={fillTemplate(t('skillsStarterAddLabel'), { name: skillTitle(s.name) })}
                      onClick={() => addStarter(s.name)}
                    >
                      {t('skillsStarterAdd')}
                    </button>
                  )}
                </div>
                <Steps steps={s.steps} />
              </li>
            ))}
          </ul>
        </>
      )}

      {way === 'write' && (
        <form
          className="skills-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submitWritten();
          }}
        >
          <div className="field-group">
            <label className="field-label" htmlFor={`${id}-name`}>
              {t('skillNameLabel')}
            </label>
            <input
              id={`${id}-name`}
              className="field"
              autoComplete="off"
              spellCheck={false}
              value={form.name}
              maxLength={64}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`${id}-when`}>
              {t('skillDescriptionLabel')}
            </label>
            <input
              id={`${id}-when`}
              className="field"
              dir="auto"
              value={form.description}
              maxLength={SKILL_DESCRIPTION_LIMIT}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`${id}-steps`}>
              {t('skillStepsLabel')}
            </label>
            <textarea id={`${id}-steps`} className="field" dir="auto" rows={8} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          </div>
          <p className="field-hint">{t('skillsWriteNote')}</p>
          <div className="app-ask">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {t('skillsWriteSave')}
            </button>
          </div>
        </form>
      )}

      {way === 'file' && !preview && (
        <div className="skills-file">
          <p className="app-part-intro">{t('skillsFileIntro')}</p>
          <div className="app-ask">
            <button type="button" className="btn" disabled={busy} onClick={() => void pick('file')}>
              {t('skillsFilePickFile')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => void pick('folder')}>
              {t('skillsFilePickFolder')}
            </button>
          </div>
        </div>
      )}

      {way === 'file' && preview && (
        <section className="skills-file" aria-labelledby={`${id}-found`}>
          <h3 id={`${id}-found`} className="catalogue-title">
            {fillTemplate(t('skillsFileFound'), { count: String(preview.skills.length) })}
          </h3>
          <p className="field-hint">{t('skillsFileDataNote')}</p>
          {preview.skills.some((s) => s.dropped > 0) && <p className="field-hint">{t('skillImportDropped')}</p>}
          {preview.moreSkills > 0 && (
            <p className="field-hint">{fillTemplate(t('skillImportMoreSkills'), { count: String(preview.moreSkills) })}</p>
          )}
          <ul className="app-rows skills-found">
            {preview.skills.map((s) => {
              const can = keepable(s);
              return (
                <li key={s.name}>
                  <label className="check">
                    <input type="checkbox" checked={can && ticked.has(s.name)} disabled={!can} onChange={() => toggle(s.name)} />
                    <span>{fillTemplate(t('skillsFileTick'), { name: skillTitle(s.name) })}</span>
                  </label>
                  {s.problem !== null && (
                    <p className="field-error">{t(PROBLEM_TEXT[s.problem])}</p>
                  )}
                  {s.problem === null && s.taken && <p className="field-hint">{t('skillImportTaken')}</p>}
                  {s.problem === null && (
                    <>
                      <p className="skills-when" dir="auto">
                        <span className="muted">{t('skillDescriptionLabel')}: </span>
                        <bdi>{s.description}</bdi>
                      </p>
                      <p className="field-hint">{t('skillStepsLabel')}</p>
                      <pre className="skills-full" dir="auto" data-testid={`install-steps-${s.name}`}>
                        {s.body}
                      </pre>
                    </>
                  )}
                  {s.files > 0 && <p className="field-hint">{fillTemplate(t('skillImportFiles'), { count: String(s.files) })}</p>}
                </li>
              );
            })}
          </ul>
          <div className="app-ask">
            <button type="button" className="btn btn-primary" disabled={busy || ticked.size === 0} onClick={() => void keepPicked()}>
              {fillTemplate(t('skillsFileKeep'), { count: String(ticked.size) })}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => setPreview(null)}>
              {t('skillsFileCancel')}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
