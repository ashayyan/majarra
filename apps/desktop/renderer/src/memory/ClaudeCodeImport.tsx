import { useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { PROBLEM_TEXT } from '../skills/SkillsSection';
import { SuhailNote } from '../states/SuhailNote';
import { applyClaudeCodeImport, pickClaudeCodeImport, type ClaudeCodeApplied, type ClaudeCodePreview, type MemoryScope } from './api';

interface ClaudeCodeImportProps {
  bridge: MajarraBridge;
  scope: MemoryScope;
  /** Called with what was kept, so the facts and skills lists can reload. */
  onAdded: (applied: ClaudeCodeApplied) => void;
}

/**
 * P8-B7: CLAUDE.md facts and skills from Claude Code. Main opens its own folder dialog and reads
 * only CLAUDE.md files and skills in the folder picked; the person sees every fact and every skill
 * (with its steps and what was left out of it) and ticks what to keep. A skill that may not be kept
 * (a key in it, no steps) shows why and cannot be ticked. Nothing is kept until Keep.
 */
export function ClaudeCodeImport({ bridge, scope, onAdded }: ClaudeCodeImportProps) {
  const t = useT();
  const headingId = useId();
  const [preview, setPreview] = useState<ClaudeCodePreview | null>(null);
  const [facts, setFacts] = useState<ReadonlySet<number>>(new Set());
  const [skills, setSkills] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);
  const [refused, setRefused] = useState<string[]>([]);

  const pick = async () => {
    if (busy) return;
    setNote(null);
    setRefused([]);
    setBusy(true);
    const result = await pickClaudeCodeImport(bridge);
    setBusy(false);
    if (!result.ok) {
      setNote('claudeCodeImportError');
      return;
    }
    const found = result.value;
    if (!found) return;
    if (found.facts.length === 0 && found.skills.length === 0) {
      setNote(found.instructions > 0 ? 'claudeCodeImportOnlyInstructions' : 'claudeCodeImportNothing');
      return;
    }
    setPreview(found);
    setFacts(new Set(found.facts.map((_, i) => i)));
    setSkills(new Set(found.skills.flatMap((s, i) => (s.problem === null ? [i] : []))));
  };

  const keep = async () => {
    if (!preview || busy || facts.size + skills.size === 0) return;
    setBusy(true);
    const byPlace = (set: ReadonlySet<number>) => [...set].sort((a, b) => a - b);
    const result = await applyClaudeCodeImport(bridge, scope, preview.id, byPlace(facts), byPlace(skills));
    setBusy(false);
    if (result.ok) {
      setPreview(null);
      setRefused(result.value.refused.map((r) => fillTemplate(t('claudeCodeImportRefused'), { name: r.name, why: t(PROBLEM_TEXT[r.problem]) })));
      onAdded(result.value);
    } else {
      setNote(result.code === 'NOT_FOUND' ? 'claudeCodeImportExpired' : 'claudeCodeImportError');
      if (result.code === 'NOT_FOUND') setPreview(null);
    }
  };

  const toggle = (set: (fn: (prev: ReadonlySet<number>) => ReadonlySet<number>) => void, i: number) =>
    set((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const notes = (
    <>
      {note && (
        <SuhailNote>
          <p className="suhail-note-text">{t(note)}</p>
        </SuhailNote>
      )}
      {refused.length > 0 && (
        <SuhailNote>
          {refused.map((line) => (
            <p key={line} className="suhail-note-text">
              {line}
            </p>
          ))}
        </SuhailNote>
      )}
    </>
  );

  if (!preview) {
    return (
      <div className="memory-import">
        <button type="button" className="btn btn-ghost btn-small" aria-disabled={busy || undefined} onClick={() => void pick()}>
          {t('claudeCodeImportButton')}
        </button>
        {notes}
      </div>
    );
  }

  const left: string[] = [];
  const counted = (key: MessageKey, n: number) => {
    if (n > 0) left.push(fillTemplate(t(key), { count: String(n) }));
  };
  counted('memoryImportInstructions', preview.instructions);
  counted('memoryImportTooLong', preview.tooLong);
  counted('claudeCodeImportLinks', preview.links);
  counted('claudeCodeImportSkipped', preview.skipped);
  counted('memoryImportMore', preview.more);
  counted('claudeCodeImportMoreSkills', preview.moreSkills);

  return (
    <section className="memory-import memory-import-open" aria-labelledby={headingId}>
      <h3 id={headingId} className="memory-import-title">
        {fillTemplate(t('claudeCodeImportFound'), { folder: preview.folder, facts: String(preview.facts.length), skills: String(preview.skills.length) })}
      </h3>
      <p className="field-hint">{t('memoryImportHint')}</p>
      <p className="field-hint">
        {t('claudeCodeImportRead')} <bdi dir="ltr">{preview.files.join(', ')}</bdi>
      </p>
      {left.map((line) => (
        <p key={line} className="field-hint memory-import-left">
          {line}
        </p>
      ))}

      {preview.facts.length > 0 && (
        <fieldset className="memory-import-group">
          <legend>{t('claudeCodeImportFacts')}</legend>
          <ul className="memory-import-list">
            {preview.facts.map((text, i) => (
              <li key={i}>
                <label className="memory-import-item">
                  <input type="checkbox" checked={facts.has(i)} onChange={() => toggle(setFacts, i)} />
                  <span dir="auto">{text}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      {preview.skills.length > 0 && (
        <fieldset className="memory-import-group">
          <legend>{t('claudeCodeImportSkills')}</legend>
          <p className="field-hint">{t(scope.scope === 'user' ? 'claudeCodeImportSkillsShared' : 'claudeCodeImportSkillsBot')}</p>
          <ul className="memory-import-list">
            {preview.skills.map((skill, i) => (
              <li key={skill.name} className="memory-import-skill">
                <label className="memory-import-item">
                  <input
                    type="checkbox"
                    checked={skills.has(i)}
                    disabled={skill.problem !== null}
                    onChange={() => toggle(setSkills, i)}
                  />
                  <span>
                    <bdi dir="ltr" className="memory-import-skill-name">
                      {skill.name}
                    </bdi>{' '}
                    <span dir="auto">{skill.description}</span>
                  </span>
                </label>
                {skill.problem !== null && <p className="field-error">{t(PROBLEM_TEXT[skill.problem])}</p>}
                {skill.dropped.length > 0 && (
                  <p className="field-hint">
                    {t('claudeCodeImportDropped')} <bdi dir="ltr">{skill.dropped.join(', ')}</bdi>
                  </p>
                )}
                {skill.otherFiles > 0 && <p className="field-hint">{fillTemplate(t('claudeCodeImportOtherFiles'), { count: String(skill.otherFiles) })}</p>}
                <details className="memory-import-steps">
                  <summary>{t('claudeCodeImportSteps')}</summary>
                  <pre dir="auto">{skill.body}</pre>
                </details>
              </li>
            ))}
          </ul>
        </fieldset>
      )}

      <div className="memory-import-actions">
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={busy || facts.size + skills.size === 0 || undefined}
          onClick={() => void keep()}
        >
          {fillTemplate(t('memoryImportKeep'), { count: String(facts.size + skills.size) })}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setPreview(null)}>
          {t('memoryCancel')}
        </button>
      </div>
      {notes}
    </section>
  );
}
