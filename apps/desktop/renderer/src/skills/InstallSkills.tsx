import { useEffect, useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type MessageKey } from '../i18n';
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
import { STARTER_SKILLS } from './starters';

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
 * The Install tab: add a skill from scratch in one of three ways. A starter (written for Majarra
 * in both languages) is saved on Add; a skill the person writes is saved on Save; a SKILL.md file
 * or folder they pick is read by main and shown in full, and only the skills they tick are kept,
 * on Keep. Text from a file is the skill's steps, a guide a bot reads for a task: never an order
 * to Majarra itself, and the tool permissions written in it are left out. Every skill added here
 * is shared by every bot.
 */
export function InstallSkills({ bridge, onUse }: { bridge: MajarraBridge; onUse?: ((name: string) => void) | undefined }) {
  const t = useT();
  const locale = useLocale();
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

  const fail = (key: MessageKey) => setNote({ text: t(key), alert: true });
  const kept = (name: string) => {
    setNote({ text: fillTemplate(t('skillSaved'), { name }), alert: false, use: name });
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
    void save({ name: starter.name, description: starter.description[locale], body: starter.steps[locale] });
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
    <div className="skills-install">
      <p className="muted small">{t('skillsInstallIntro')}</p>
      <div className="skills-ways" role="group" aria-label={t('skillsInstallWays')}>
        {WAYS.map((w) => (
          <button
            key={w.id}
            type="button"
            className="skills-way"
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
              className="btn btn-ghost btn-small"
              aria-label={fillTemplate(t('skillsUseLabel'), { name: note.use })}
              onClick={() => onUse(note.use ?? '')}
            >
              {t('skillsUse')}
            </button>
          )}
        </div>
      )}

      {way === 'starters' && (
        <>
          <p className="muted small">{t('skillsStarterNote')}</p>
          <ul className="skills-list">
            {STARTER_SKILLS.map((s) => {
              const added = have.has(s.name);
              return (
                <li key={s.name} className="skills-row">
                  <div className="skills-row-main">
                    <span className="skills-name" dir="ltr">
                      {s.name}
                    </span>
                    <p className="skills-line">{s.description[locale]}</p>
                    <details className="skills-steps">
                      <summary>{t('learnShowSteps')}</summary>
                      <pre>{s.steps[locale]}</pre>
                    </details>
                  </div>
                  <div className="skills-row-actions">
                    {added ? (
                      <span className="skills-chip">{t('skillsStarterAdded')}</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        disabled={busy}
                        aria-label={fillTemplate(t('skillsStarterAddLabel'), { name: s.name })}
                        onClick={() => addStarter(s.name)}
                      >
                        {t('skillsStarterAdd')}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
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
          <label htmlFor={`${id}-name`}>{t('skillNameLabel')}</label>
          <input
            id={`${id}-name`}
            dir="ltr"
            autoComplete="off"
            spellCheck={false}
            value={form.name}
            maxLength={64}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <label htmlFor={`${id}-when`}>{t('skillDescriptionLabel')}</label>
          <input
            id={`${id}-when`}
            dir="auto"
            value={form.description}
            maxLength={SKILL_DESCRIPTION_LIMIT}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
          <label htmlFor={`${id}-steps`}>{t('skillStepsLabel')}</label>
          <textarea id={`${id}-steps`} dir="auto" rows={6} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          <p className="muted small">{t('skillsWriteNote')}</p>
          <div className="skills-row-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {t('skillsWriteSave')}
            </button>
          </div>
        </form>
      )}

      {way === 'file' && !preview && (
        <div className="skills-file">
          <p className="muted small">{t('skillsFileIntro')}</p>
          <div className="skills-row-actions">
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void pick('file')}>
              {t('skillsFilePickFile')}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => void pick('folder')}>
              {t('skillsFilePickFolder')}
            </button>
          </div>
        </div>
      )}

      {way === 'file' && preview && (
        <section className="skills-file" aria-labelledby={`${id}-found`}>
          <h3 id={`${id}-found`} className="skills-section-title">
            {fillTemplate(t('skillsFileFound'), { count: String(preview.skills.length) })}
          </h3>
          <p className="muted small">{t('skillsFileDataNote')}</p>
          {preview.skills.some((s) => s.dropped > 0) && <p className="muted small">{t('skillImportDropped')}</p>}
          {preview.moreSkills > 0 && (
            <p className="muted small">{fillTemplate(t('skillImportMoreSkills'), { count: String(preview.moreSkills) })}</p>
          )}
          <ul className="skills-list">
            {preview.skills.map((s) => {
              const can = keepable(s);
              return (
                <li key={s.name} className="skills-row skills-row-preview">
                  <div className="skills-row-main">
                    <label className="skills-tick">
                      <input type="checkbox" checked={can && ticked.has(s.name)} disabled={!can} onChange={() => toggle(s.name)} />
                      <span>{fillTemplate(t('skillsFileTick'), { name: s.name })}</span>
                    </label>
                    {s.problem !== null && (
                      <p className="skills-note-alert small">{t(PROBLEM_TEXT[s.problem])}</p>
                    )}
                    {s.problem === null && s.taken && <p className="muted small">{t('skillImportTaken')}</p>}
                    {s.problem === null && (
                      <>
                        <p className="skills-line" dir="auto">
                          <span className="muted">{t('skillDescriptionLabel')}: </span>
                          <bdi>{s.description}</bdi>
                        </p>
                        <p className="muted small">{t('skillStepsLabel')}</p>
                        <pre className="skills-full" dir="auto" data-testid={`install-steps-${s.name}`}>
                          {s.body}
                        </pre>
                      </>
                    )}
                    {s.files > 0 && <p className="muted small">{fillTemplate(t('skillImportFiles'), { count: String(s.files) })}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="skills-row-actions">
            <button type="button" className="btn btn-primary" disabled={busy || ticked.size === 0} onClick={() => void keepPicked()}>
              {fillTemplate(t('skillsFileKeep'), { count: String(ticked.size) })}
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setPreview(null)}>
              {t('skillsFileCancel')}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
