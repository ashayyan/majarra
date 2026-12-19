import { useId, useState } from 'react';
import { useT } from '../i18n';
import { useMessageTools } from '../messages/messageTools';
import './viz.css';

/** The attributes every bot HTML frame gets: scripts in an opaque origin, nothing else. */
export const VIZ_FRAME_SANDBOX = 'allow-scripts';

/**
 * A bot's ```html block. Its code shows first; "Show interactive view" hands it to main, which
 * serves it at a frame address under a strict policy (inline script only, no network, sandboxed),
 * and only then is it framed here: sandbox="allow-scripts" without allow-same-origin, so it
 * cannot reach the app, its storage or the bridge.
 */
export function HtmlVisual({ code }: { code: string }) {
  const t = useT();
  const { frame } = useMessageTools();
  const codeId = useId();
  const [state, setState] = useState<{ kind: 'code' } | { kind: 'busy' } | { kind: 'shown'; url: string } | { kind: 'failed' }>({ kind: 'code' });
  const [showCode, setShowCode] = useState(false);
  const show = async () => {
    if (!frame) return;
    setState({ kind: 'busy' });
    const url = await frame(code).catch(() => null);
    setState(url ? { kind: 'shown', url } : { kind: 'failed' });
  };
  return (
    <div className="viz-html">
      <div className="viz-html-bar">
        <span className="small">{t('vizHtmlTitle')}</span>
        {frame && state.kind !== 'shown' && (
          <button type="button" className="btn btn-ghost btn-small" disabled={state.kind === 'busy'} onClick={() => void show()}>
            {t('vizHtmlShow')}
          </button>
        )}
        {state.kind === 'shown' && (
          <button type="button" className="btn btn-ghost btn-small" aria-expanded={showCode} aria-controls={codeId} onClick={() => setShowCode((s) => !s)}>
            {showCode ? t('vizHtmlHideCode') : t('vizHtmlCode')}
          </button>
        )}
      </div>
      {state.kind === 'failed' && (
        <p className="muted small" role="status">
          {t('vizHtmlFailed')}
        </p>
      )}
      {state.kind === 'shown' && (
        <iframe
          className="viz-frame"
          src={state.url}
          sandbox={VIZ_FRAME_SANDBOX}
          referrerPolicy="no-referrer"
          loading="lazy"
          title={t('vizHtmlFrame')}
        />
      )}
      {(state.kind !== 'shown' || showCode) && (
        <pre id={codeId} dir="ltr" className="viz-html-code" tabIndex={0}>
          <code>{code}</code>
        </pre>
      )}
      <p className="muted small">{t('vizHtmlNote')}</p>
    </div>
  );
}
