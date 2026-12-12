import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ASK_BAR_TEXT_MAX, type MajarraBridge } from '../bridge';
import { useT } from '../i18n';
import { closeAskBar, submitAskBar } from './api';

/**
 * The ask bar (P12-B1): what shows in the small window the global hotkey opens over any app.
 * Enter hands the text to Majarra's window as a new chat's draft, where the person sends it;
 * Shift+Enter adds a line; Esc hides the bar. Each time the bar comes back the text is selected,
 * so typing replaces it.
 */
export function AskBar({ bridge }: { bridge: MajarraBridge | null }) {
  const t = useT();
  const [text, setText] = useState('');
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onFocus = () => {
      box.current?.focus();
      box.current?.select();
    };
    onFocus();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);

  const send = async () => {
    const value = text.trim();
    if (!bridge || value === '' || sending) return;
    setSending(true);
    const sent = await submitAskBar(bridge, value);
    setSending(false);
    setFailed(!sent);
    if (sent) setText('');
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setFailed(false);
      if (bridge) void closeAskBar(bridge);
    } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  };

  return (
    <form className="ask-bar" onSubmit={onSubmit} aria-label={t('askBarLabel')}>
      <textarea
        ref={box}
        className="ask-bar-input"
        dir="auto"
        rows={2}
        value={text}
        maxLength={ASK_BAR_TEXT_MAX}
        placeholder={t('askBarPlaceholder')}
        aria-label={t('askBarLabel')}
        aria-describedby="ask-bar-hint"
        onChange={(event) => {
          setText(event.target.value);
          setFailed(false);
        }}
        onKeyDown={onKeyDown}
      />
      <p id="ask-bar-hint" className={failed ? 'ask-bar-hint ask-bar-failed' : 'ask-bar-hint'} role={failed ? 'alert' : undefined}>
        {failed ? t('askBarSendFailed') : t('askBarHint')}
      </p>
    </form>
  );
}
