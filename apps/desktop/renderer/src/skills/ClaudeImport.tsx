import { useId, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { SuhailNote } from '../states/SuhailNote';
import { applyClaudeImport, pickClaudeImport, type ClaudeImportPreview, type ClaudeSkillCandidate } from './api';
import { PROBLEM_TEXT } from './problem-text';
import { skillTitle } from './skillTitle';

interface ClaudeImportProps {
  bridge: MajarraBridge;
  /** The bot whose skills and memory get the import; null: shared skills and the person's memory. */
  botId: string | null;
  onDone: (done: { skills: number; facts: number; refused: number }) => void;
}

const keepable = (s: ClaudeSkillCandidate): boolean => s.problem === null && !s.taken;

/**
 * P8-B7: skills and CLAUDE.md from Claude Code. Main opens the folder and reads it; the person
 * sees every skill and fact it found, ticks which to keep, and only then are they kept. A skill
 * that cannot be kept (a secret in it, or one of that name already here) shows why and cannot be
 * ticked. CLAUDE.md lines that read like orders were left out by main, and the count says so.
 */
export function ClaudeImport({ bridge, botId, onDone }: ClaudeImportProps) {
  const t = useT();
  const headingId = useId();
  const factsId = useId();
  const hintId = useId();
  const [preview, setPreview] = useState<ClaudeImportPreview | null>(null);
  const [skills, setSkills] = useState<ReadonlySet<string>>(new Set());
  const [facts, setFacts] = useState<ReadonlySet<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<MessageKey | null>(null);

  const pick = async () => {
    if (busy) return;
    setNote(null);
    setBusy(true);
    const result = await pickClaudeImport(bridge, botId);
    setBusy(false);
    if (!result.ok) {
      setNote('skillImportError');
      return;
    }
    const found = result.value;
    if (!found) return;
    if (found.skills.length === 0 && found.facts.length === 0) {
      setNote(found.instructions > 0 ? 'memoryImportOnlyInstructions' : 'skillImportNothing');
      return;
    }
    setPreview(found);
    setSkills(new Set(found.skills.filter(keepable).map((s) => s.name)));
    setFacts(new Set(found.facts.map((_, i) => i)));
  };

  const keep = async () => {
    const total = skills.size + facts.size;
    if (!preview || busy || total === 0) return;
    setBusy(true);
    const result = await applyClaudeImport(bridge, {
      previewId: preview.id,
      skills: [...skills].sort(),
      facts: [...facts].sort((a, b) => a - b),
      botId,
    });
    setBusy(false);
    if (result.ok) {
      setPreview(null);
      onDone(result.value);
      return;
    }
    setNote(result.code === 'NOT_FOUND' ? 'skillImportExpired' : 'skillImportError');
    if (result.code === 'NOT_FOUND') setPreview(null);
  };

  const flip = <T,>(set: ReadonlySet<T>, item: T): ReadonlySet<T> => {
    const next = new Set(set);
    if (next.has(item)) next.delete(item);
    else next.add(item);
    return next;
  };

  const noteView = note && (
    <SuhailNote>
      <p className="suhail-note-text">{t(note)}</p>
    </SuhailNote>
  );

  if (!preview) {
    return (
      <div className="memory-import">
        <button type="button" className="row" aria-describedby={hintId} aria-disabled={busy || undefined} onClick={() => void pick()}>
          <LineIcon name="download" />
          <span className="row-text">
            <b>{t('skillImportButton')}</b>{' '}
            <small id={hintId}>{t('skillImportButtonHint')}</small>
          </span>
        </button>
        {noteView}
      </div>
    );
  }

  const left: string[] = [];
  if (preview.skills.some((s) => s.dropped > 0)) left.push(t('skillImportDropped'));
  if (preview.moreSkills > 0) left.push(fillTemplate(t('skillImportMoreSkills'), { count: String(preview.moreSkills) }));
  if (preview.instructions > 0) left.push(fillTemplate(t('memoryImportInstructions'), { count: String(preview.instructions) }));
  if (preview.tooLong > 0) left.push(fillTemplate(t('memoryImportTooLong'), { count: String(preview.tooLong) }));
  if (preview.more > 0) left.push(fillTemplate(t('skillImportMoreFacts'), { count: String(preview.more) }));
  const total = skills.size + facts.size;

  return (
    <section className="memory-import memory-import-open" aria-labelledby={headingId}>
      <h3 id={headingId} className="memory-import-title">
        {fillTemplate(t('skillImportFound'), { skills: String(preview.skills.length), facts: String(preview.facts.length) })}
      </h3>
      <p className="field-hint">{t('skillImportHint')}</p>
      {left.map((line) => (
        <p key={line} className="field-hint memory-import-left">
          {line}
        </p>
      ))}
      {preview.skills.length > 0 && (
        <ul className="memory-import-list" aria-label={t('skillsTitle')}>
          {preview.skills.map((s) => {
            const why = s.problem !== null ? t(PROBLEM_TEXT[s.problem]) : s.taken ? t('skillImportTaken') : null;
            return (
              <li key={s.name}>
                <label className="memory-import-item">
                  <input
                    type="checkbox"
                    checked={skills.has(s.name)}
                    disabled={!keepable(s)}
                    onChange={() => setSkills((prev) => flip(prev, s.name))}
                  />
                  <span>
                    <span className="connection-name">{skillTitle(s.name)}</span>
                    <span dir="auto" className="app-state">
                      {' '}
                      {s.description}
                    </span>
                    {why !== null && <span className="field-error"> {why}</span>}
                    {why === null && s.files > 0 && (
                      <span className="field-hint"> {fillTemplate(t('skillImportFiles'), { count: String(s.files) })}</span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {preview.facts.length > 0 && (
        <>
          <h4 id={factsId} className="memory-import-title">
            {t('skillImportFactsTitle')}
          </h4>
          <ul className="memory-import-list" aria-labelledby={factsId}>
            {preview.facts.map((text, i) => (
              <li key={i}>
                <label className="memory-import-item">
                  <input type="checkbox" checked={facts.has(i)} onChange={() => setFacts((prev) => flip(prev, i))} />
                  <span dir="auto">{text}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="memory-import-actions">
        <button type="button" className="btn btn-primary" aria-disabled={busy || total === 0 || undefined} onClick={() => void keep()}>
          {fillTemplate(t('memoryImportKeep'), { count: String(total) })}
        </button>
        <button type="button" className="btn" onClick={() => setPreview(null)}>
          {t('memoryCancel')}
        </button>
      </div>
      {noteView}
    </section>
  );
}
