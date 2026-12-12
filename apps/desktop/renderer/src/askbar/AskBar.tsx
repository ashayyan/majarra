import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ASK_BAR_TEXT_MAX, type AskBarItem, type MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT } from '../i18n';
import { closeAskBar, getAskBarItem, submitAskBar } from './api';

/** The app's name on the chip: its program file without ".exe". */
export function chipApp(item: AskBarItem): string {
  return item.exe.replace(/\.exe$/i, '');
}

/** One line for the chip: the selected or shown text, else the control's name, else the window's title. */
export function chipText(item: AskBarItem): string {
  const first = item.text.split('\n').find((line) => line.trim() !== '');
  return (first ?? (item.name || item.title)).trim();
}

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
  // P12-F1: what the bar read as it opened, shown as a chip the person can take off.
  const [item, setItem] = useState<AskBarItem | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let alive = true;
    const onFocus = () => {
      box.current?.focus();
      box.current?.select();
      if (!bridge) return;
      void getAskBarItem(bridge).then((read) => {
        if (alive) setItem(read);
      });
    };
    onFocus();
    window.addEventListener('focus', onFocus);
    return () => {
      alive = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [bridge]);

  const send = async () => {
    const value = text.trim();
    if (!bridge || value === '' || sending) return;
    setSending(true);
    const sent = await submitAskBar(bridge, value, item !== null);
    setSending(false);
    setFailed(!sent);
    if (sent) {
      setText('');
      setItem(null);
    }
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
      {item !== null && (
        <div className="ask-bar-chip" role="group" aria-label={t('askBarChipLabel')}>
          <bdi className="ask-bar-chip-app">{chipApp(item)}</bdi>
          <span className="ask-bar-chip-text" dir="auto" title={chipText(item)}>
            {chipText(item)}
          </span>
          <button
            type="button"
            className="ask-bar-chip-remove"
            aria-label={fillTemplate(t('askBarChipRemove'), { app: chipApp(item) })}
            onClick={() => {
              setItem(null);
              box.current?.focus();
            }}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      )}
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
