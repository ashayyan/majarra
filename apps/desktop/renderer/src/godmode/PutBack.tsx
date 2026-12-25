import { useEffect, useId, useRef, useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { putBack, type GodRestored } from './api';
import { countWords } from './words';

type Said = { kind: 'idle' } | { kind: 'asking' } | { kind: 'busy' } | { kind: 'failed'; gone: boolean } | { kind: 'back'; result: GodRestored };

/** What came back, and never more than that: with a file still missing it is not called put back whole. */
function backWords({ putBack: n, notPutBack }: GodRestored, t: (key: MessageKey) => string): string {
  if (notPutBack.length > 0) return n === 0 ? t('godBackNone') : fillTemplate(t('godBackPart'), { n: String(n), left: String(notPutBack.length) });
  return n === 0 ? t('godBackNothing') : countWords(n, 'godBackOne', 'godBackMany', t);
}

/** Puts back the copy kept before one step. It asks once, then says how many files came back and which did not. */
export function PutBack({ bridge, sessionId, snapshotId, step }: { bridge: MajarraBridge; sessionId: string; snapshotId: string; /** What the copy was kept before. */ step: string }) {
  const t = useT();
  const id = useId();
  const [said, setSaid] = useState<Said>({ kind: 'idle' });
  const yes = useRef<HTMLButtonElement>(null);
  const open = useRef<HTMLButtonElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const asking = said.kind === 'asking';
  const ended = said.kind === 'back' || said.kind === 'failed';

  // The buttons take each other's place, so the keyboard goes along.
  useEffect(() => {
    if (asking) yes.current?.focus();
    else if (ended) result.current?.focus();
  }, [asking, ended]);

  const run = async () => {
    setSaid({ kind: 'busy' });
    const r = await putBack(bridge, sessionId, snapshotId);
    setSaid(r.ok ? { kind: 'back', result: r.value } : { kind: 'failed', gone: r.code === 'NOT_FOUND' });
  };

  if (said.kind === 'idle' || (said.kind === 'failed' && !said.gone)) {
    return (
      <div className="god-back">
        {said.kind === 'failed' && (
          <div ref={result} tabIndex={-1} role="alert" className="field-error">
            {t('godBackFailed')}
          </div>
        )}
        <button ref={open} type="button" className="btn btn-small" aria-label={fillTemplate(t('godBackLabel'), { step })} onClick={() => setSaid({ kind: 'asking' })}>
          {t('godBack')}
        </button>
      </div>
    );
  }
  if (said.kind === 'asking' || said.kind === 'busy') {
    const busy = said.kind === 'busy';
    return (
      <div
        className="god-back god-back-ask"
        role="group"
        aria-labelledby={`${id}-ask`}
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || busy) return;
          e.stopPropagation();
          setSaid({ kind: 'idle' });
          requestAnimationFrame(() => open.current?.focus());
        }}
      >
        <p id={`${id}-ask`}>{t('godBackAsk')}</p>
        <div className="job-actions">
          <button ref={yes} type="button" className="btn btn-small" aria-disabled={busy || undefined} onClick={() => !busy && void run()}>
            {t(busy ? 'godBackBusy' : 'godBackYes')}
          </button>
          <button type="button" className="btn btn-quiet btn-small" disabled={busy} onClick={() => setSaid({ kind: 'idle' })}>
            {t('godBackNo')}
          </button>
        </div>
      </div>
    );
  }
  if (said.kind === 'failed') {
    return (
      <div ref={result} tabIndex={-1} role="alert" className="god-back field-error">
        {t('godBackGone')}
      </div>
    );
  }
  return (
    <div ref={result} tabIndex={-1} role="status" className="god-back god-back-said" data-whole={said.result.notPutBack.length === 0 || undefined}>
      <p>{backWords(said.result, t)}</p>
      <Paths heading="godBackLeft" paths={said.result.notPutBack} />
      <Paths heading="godBackNewer" paths={said.result.keptNewer} />
    </div>
  );
}

function Paths({ heading, paths }: { heading: MessageKey; paths: readonly string[] }) {
  const t = useT();
  const id = useId();
  if (paths.length === 0) return null;
  return (
    <>
      <p id={id} className="field-hint">
        {t(heading)}
      </p>
      <ul className="god-paths" aria-labelledby={id}>
        {paths.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </>
  );
}
