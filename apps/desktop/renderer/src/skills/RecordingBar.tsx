import { useState } from 'react';
import type { MajarraBridge } from '../bridge';
import { useT, type MessageKey } from '../i18n';
import { stopRecording } from './api';
import { setRecordedDraft, useRecordedDraft } from './recorded-draft';

/**
 * The bar that shows while Majarra records the person's steps (P12-S2), with Stop and draft.
 * A draft opens in the memory panel for its bot; nothing is kept until it is tried and saved.
 */
export function RecordingBar({ bridge, onDraft }: { bridge: MajarraBridge | null; onDraft: () => void }) {
  const t = useT();
  const state = useRecordedDraft();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);

  if (!bridge || state === null || state.phase === 'draft') return null;

  const stop = async () => {
    setBusy(true);
    setProblem(null);
    const result = await stopRecording(bridge);
    setBusy(false);
    if (!result.ok) {
      setProblem('skillRecordError');
      return;
    }
    const { draft, secret } = result.value;
    if (draft === null) {
      setRecordedDraft({ phase: 'empty', botId: state.botId });
      return;
    }
    setRecordedDraft({ phase: 'draft', botId: state.botId, ...draft, secret, tried: false });
    onDraft();
  };

  return (
    <div className="pc-bar recording-bar" role="status">
      <span className="pc-bar-dot" aria-hidden="true" />
      {state.phase === 'recording' ? (
        <>
          <span>{t(problem ?? 'skillRecordingNote')}</span>
          <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => void stop()}>
            {t('skillRecordingStop')}
          </button>
        </>
      ) : (
        <>
          <span>{t('skillRecordingEmpty')}</span>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => setRecordedDraft(null)}>
            {t('skillRecordingClose')}
          </button>
        </>
      )}
    </div>
  );
}
