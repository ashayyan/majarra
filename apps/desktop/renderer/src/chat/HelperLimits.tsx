import { useEffect, useId, useState, type FormEvent } from 'react';
import { HELPERS_PARALLEL_MAX, HELPERS_PER_TASK_MAX, type HelperLimitsView, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { getHelperLimits, setHelperLimits } from '../jobs/api';

/** A whole number from 1 to max, or null. */
export function readLimit(text: string, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return n >= 1 && n <= max ? n : null;
}

/**
 * Agents (owner, 2026-12-19): how many helpers this chat's bot may hand parts of its work to in
 * one request, and how many work at once. Main keeps the limits; the panel only asks.
 */
export function HelperLimits({ bridge, threadId, onClose }: { bridge: MajarraBridge; threadId: string; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const [perTask, setPerTask] = useState('');
  const [parallel, setParallel] = useState('');
  const [note, setNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void getHelperLimits(bridge, threadId).then((r) => {
      if (!live || !r.ok) return;
      setPerTask(String(r.value.perTask));
      setParallel(String(r.value.parallel));
    });
    return () => {
      live = false;
    };
  }, [bridge, threadId]);

  const save = async (limits: HelperLimitsView | null) => {
    setBusy(true);
    const r = await setHelperLimits(bridge, threadId, limits);
    setBusy(false);
    if (!r.ok) return setNote({ kind: 'error', text: t('agentsHelpersFailed') });
    setPerTask(String(r.value.perTask));
    setParallel(String(r.value.parallel));
    setNote({ kind: 'ok', text: t('agentsHelpersSaved') });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const a = readLimit(perTask, HELPERS_PER_TASK_MAX);
    const b = readLimit(parallel, HELPERS_PARALLEL_MAX);
    if (a === null || b === null) {
      setNote({ kind: 'error', text: fillTemplate(t('agentsHelpersInvalid'), { perTask: String(HELPERS_PER_TASK_MAX), parallel: String(HELPERS_PARALLEL_MAX) }) });
      return;
    }
    void save({ perTask: a, parallel: b });
  };

  return (
    <form className="chat-helpers" aria-labelledby={`${id}-h`} onSubmit={submit} noValidate>
      <h3 id={`${id}-h`} className="chat-helpers-title">
        {t('agentsHelpersTitle')}
      </h3>
      <p className="field-hint">{t('agentsHelpersHint')}</p>
      <div className="chat-helpers-fields">
        <label htmlFor={`${id}-n`} className="field-label">
          {t('agentsHelpersPerTask')}
        </label>
        <input
          id={`${id}-n`}
          className="chat-helpers-input"
          type="number"
          inputMode="numeric"
          dir="ltr"
          min={1}
          max={HELPERS_PER_TASK_MAX}
          step={1}
          value={perTask}
          onChange={(e) => setPerTask(e.target.value)}
        />
        <label htmlFor={`${id}-p`} className="field-label">
          {t('agentsHelpersParallel')}
        </label>
        <input
          id={`${id}-p`}
          className="chat-helpers-input"
          type="number"
          inputMode="numeric"
          dir="ltr"
          min={1}
          max={HELPERS_PARALLEL_MAX}
          step={1}
          value={parallel}
          onChange={(e) => setParallel(e.target.value)}
        />
      </div>
      {note && (
        <p role={note.kind === 'error' ? 'alert' : 'status'} className={note.kind === 'error' ? 'field-error' : 'muted small'}>
          {note.text}
        </p>
      )}
      <div className="chat-helpers-actions">
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          {t('agentsHelpersClose')}
        </button>
        <button type="button" className="btn btn-ghost" aria-disabled={busy} onClick={() => !busy && void save(null)}>
          {t('agentsHelpersReset')}
        </button>
        <button type="submit" className="btn btn-primary" aria-disabled={busy}>
          {t('agentsHelpersSave')}
        </button>
      </div>
    </form>
  );
}
