import { useEffect, useRef, useState } from 'react';
import type { AccountChatView, MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { SuhailNote } from '../states/SuhailNote';
import { answerSwitch, openHandover, readAccountChat } from './api';

/** A switch older than this is history, not news: the notice shows only fresher ones. */
const FRESH_MS = 12 * 60 * 60 * 1000;

/**
 * Accounts (owner, 2026-12-17): in the chat, the news that it moved to another account ("Switched
 * from Claude Max (90%) to Codex Pro. Handover attached.") with a button that opens HANDOVER.md, or,
 * with "Ask before switching" on, the question with Switch now / Not now. Read when the chat opens
 * and again each time a run ends. Calm, like the budget notes: nothing failed.
 */
export function AccountSwitchNotice({ bridge, threadId, running, now = Date.now }: { bridge: MajarraBridge; threadId: string; running: boolean; now?: () => number }) {
  const t = useT();
  const [view, setView] = useState<AccountChatView | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [opened, setOpened] = useState<'idle' | 'failed'>('idle');
  const alive = useRef(true);

  const read = () =>
    void readAccountChat(bridge, threadId).then((r) => {
      if (alive.current) setView(r.ok ? r.value : null);
    });

  useEffect(() => {
    alive.current = true;
    if (!running) read();
    return () => {
      alive.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, threadId, running]);

  if (view === null) return null;

  if (view.ask) {
    const ask = view.ask;
    return (
      <SuhailNote tone="notice">
        <p className="suhail-note-text">{fillTemplate(t('accAskSwitch'), { from: ask.fromLabel, percent: String(ask.percent), to: ask.toLabel })}</p>
        <div className="account-switch-actions">
          <button type="button" className="btn btn-primary" onClick={() => void answerSwitch(bridge, threadId, true).then(() => read())}>
            {fillTemplate(t('accSwitchNow'), { to: ask.toLabel })}
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void answerSwitch(bridge, threadId, false).then(() => read())}>
            {t('accNotNow')}
          </button>
        </div>
      </SuhailNote>
    );
  }

  const last = view.switches[0];
  if (!last || last.switchId === dismissed || now() - Date.parse(last.at) > FRESH_MS) return null;
  return (
    <SuhailNote tone="notice">
      <p className="suhail-note-text account-switch-text">
        {fillTemplate(t(last.handover ? 'accSwitched' : 'accSwitchedNoFile'), { from: last.fromLabel, percent: String(last.percent), to: last.toLabel })}
      </p>
      {opened === 'failed' && <p className="suhail-note-aside">{t('accHandoverOpenFailed')}</p>}
      <div className="account-switch-actions">
        {last.handover && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() =>
              void openHandover(bridge, threadId).then((ok) => {
                if (alive.current) setOpened(ok ? 'idle' : 'failed');
              })
            }
          >
            {t('accOpenHandover')}
          </button>
        )}
        <button type="button" className="btn btn-ghost" onClick={() => setDismissed(last.switchId)}>
          {t('accGotIt')}
        </button>
      </div>
    </SuhailNote>
  );
}
