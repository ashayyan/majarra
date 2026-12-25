import { useEffect, useId, useState } from 'react';
import type { JobEvidence, JobView, MajarraBridge } from '../bridge';
import { openFileView } from '../fileview/api';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { isSkipped } from '../jobs/steps';
import { jobStepsText } from '../jobs/JobPanel';
import { useMessageTools } from '../messages/messageTools';

export type GoalResult = { kind: 'site'; url: string } | { kind: 'file'; path: string };

const resultOf = (e: JobEvidence | null): GoalResult | null =>
  e?.kind === 'site' || e?.kind === 'url' ? { kind: 'site', url: e.url } : e?.kind === 'file' || e?.kind === 'document' ? { kind: 'file', path: e.path } : null;

/** What a finished goal made: the last page it put up, else the last file it wrote. */
export function goalResult(job: Pick<JobView, 'items'>): GoalResult | null {
  const made = job.items.filter((i) => i.status === 'done').flatMap((i) => resultOf(i.evidence) ?? []);
  return made.findLast((r) => r.kind === 'site') ?? made.at(-1) ?? null;
}

const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
const PREVIEW_LINES = 4;

/**
 * The end of a goal: what was asked, the thing itself with a way to open it, and the way to the
 * steps that prove it. A file main can read shows its first lines.
 */
export function ResultCard({ bridge, job, onSteps }: { bridge: MajarraBridge | null; job: JobView; onSteps?: (() => void) | undefined }) {
  const t = useT();
  const id = useId();
  const { openFile } = useMessageTools();
  const result = goalResult(job);
  const path = result?.kind === 'file' ? result.path : null;
  const [seen, setSeen] = useState<{ path: string; lines: string } | null>(null);
  useEffect(() => {
    if (!bridge || path === null) return undefined;
    let live = true;
    void openFileView(bridge, { threadId: job.threadId, path }).then((r) => {
      if (live && r.ok) setSeen({ path, lines: r.file.text.split('\n').filter((l) => l.trim() !== '').slice(0, PREVIEW_LINES).join('\n') });
    });
    return () => {
      live = false;
    };
  }, [bridge, job.threadId, path]);
  const lines = seen && seen.path === path ? seen.lines : '';
  const total = job.items.length;
  const proven = job.items.some(isSkipped) ? jobStepsText(job, t) : fillTemplate(t(total === 1 ? 'goalResultProvenOne' : 'goalResultProven'), { n: String(total) });
  return (
    <section className="result-card" aria-labelledby={`${id}-h`}>
      <span className="result-mark" aria-hidden="true">
        <LineIcon name={result?.kind === 'site' ? 'globe' : result ? 'file' : 'check'} size={24} />
      </span>
      <div className="result-words">
        <h3 id={`${id}-h`} className="result-title" dir="auto">
          {job.goal}
        </h3>
        <p className="result-line">
          {result && <bdi className="result-where">{result.kind === 'site' ? host(result.url) : result.path}</bdi>}{' '}
          <span>{proven}</span>
        </p>
      </div>
      <div className="result-actions">
        {onSteps && (
          <button type="button" className="btn btn-quiet" onClick={onSteps}>
            {t('goalResultSteps')}
          </button>
        )}
        {result?.kind === 'site' && (
          <a className="btn btn-primary" href={result.url} target="_blank" rel="noreferrer noopener">
            {t('goalResultOpenSite')}
          </a>
        )}
        {result?.kind === 'file' && openFile && (
          <button type="button" className="btn btn-primary" onClick={() => openFile(result.path)}>
            {t('goalResultOpenFile')}
          </button>
        )}
      </div>
      {lines !== '' && (
        <pre className="result-preview" dir="auto" tabIndex={0} aria-label={path ?? undefined} role="region">
          {lines}
        </pre>
      )}
    </section>
  );
}
