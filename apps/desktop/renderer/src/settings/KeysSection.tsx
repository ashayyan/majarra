import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { APP_KEYS, appKey, resolveKey, SHORTCUTS, type KeyActionName } from '../keymap/keymap';
import { actionLabel, checkKey, clearOverrides, saveOverride, useShortcuts, type KeyCheck } from '../keymap/overrides';
import { Keys } from '../palette/CommandPalette';
import '../chat/essentials.css';

const REFUSED: Readonly<Record<Extract<KeyCheck, { refused: string }>['refused'], MessageKey>> = {
  taken: 'keysTaken',
  editing: 'keysEditing',
  window: 'keysWindow',
  answer: 'keysAnswer',
  other: 'keysOther',
  plain: 'keysPlain',
};

/** Settings: the keyboard shortcuts, each of which can be changed. Stop all keeps its own keys and can have second ones. */
export function KeysSection() {
  const t = useT();
  const id = useId();
  const { own, now } = useShortcuts();
  const [asking, setAsking] = useState<KeyActionName | null>(null);
  const [refused, setRefused] = useState<{ name: KeyActionName; words: string } | null>(null);
  const [said, setSaid] = useState('');
  const list = useRef<HTMLUListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  /** The action whose button takes the focus once its row is drawn again. */
  const back = useRef<KeyActionName | null>(null);
  useEffect(() => {
    if (asking !== null) list.current?.querySelector<HTMLElement>('[data-asking]')?.focus();
    else if (back.current !== null) list.current?.querySelector<HTMLElement>(`[data-keys-of="${back.current}"]`)?.focus();
    back.current = null;
  }, [asking, own]);

  const stop = (name: KeyActionName) => {
    back.current = name;
    setAsking(null);
    setRefused(null);
  };
  const onKeys = (e: KeyboardEvent, name: KeyActionName) => {
    // Tab alone still leaves; everything else pressed here is an answer, not a shortcut.
    if (e.key === 'Tab' && !e.ctrlKey) return;
    // Stop all is never held back, not even here: only it passes where a dialog is open.
    if (resolveKey(e.nativeEvent, { modalOpen: true, inThread: false }, own)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') return stop(name);
    const answer = checkKey(e.nativeEvent, name, own);
    if (answer === null) return;
    const pressed = appKey(e.nativeEvent.code, e.shiftKey).keys.join('+');
    if ('refused' in answer) {
      const action = answer.refused === 'taken' ? t(answer.by) : '';
      return setRefused({ name, words: fillTemplate(t(REFUSED[answer.refused]), { keys: pressed, action }) });
    }
    saveOverride(name, answer.key);
    setSaid(fillTemplate(t('keysSaved'), { action: t(actionLabel(name)), keys: pressed }));
    stop(name);
  };
  const reset = (name: KeyActionName) => {
    const by = saveOverride(name, null);
    if (by !== null) return setRefused({ name, words: fillTemplate(t('keysTaken'), { keys: SHORTCUTS[name].keys.join('+'), action: t(by) }) });
    setRefused(null);
    back.current = name;
  };

  return (
    <section className="phone" aria-labelledby={`${id}-title`}>
      <div className="catalogue-head">
        <h3 ref={heading} id={`${id}-title`} className="catalogue-title" tabIndex={-1}>
          {t('shortcutsTitle')}
        </h3>
      </div>
      <p className="field-hint">{t('keysHint')}</p>
      <ul ref={list} className="keys-list" aria-labelledby={`${id}-title`}>
        {APP_KEYS.map((name) => {
          const second = name === 'stopAll';
          const action = t(actionLabel(name));
          const mine = own[name];
          return (
            <li key={name} className="keys-row">
              <span className="keys-name">
                {action}
                {second && <small className="field-hint">{t('keysStopHint')}</small>}
              </span>
              {asking === name ? (
                <span className="keys-ask">
                  <button type="button" className="field" data-asking="" aria-describedby={`${id}-how`} onKeyDown={(e) => onKeys(e, name)} onBlur={() => asking === name && setAsking(null)}>
                    {t('keysPress')}
                  </button>
                  <small id={`${id}-how`} className="field-hint">
                    {t('keysPressHint')}
                  </small>
                </span>
              ) : (
                <>
                  <span className="keys-caps">
                    <Keys keys={now[name].keys} />
                    {second && mine && (
                      <>
                        {t('keysOr')}
                        <Keys keys={mine.keys} />
                      </>
                    )}
                  </span>
                  <span className="keys-acts">
                    {mine && (
                      <button
                        type="button"
                        className="btn btn-small"
                        aria-label={second ? undefined : fillTemplate(t('keysReset'), { action })}
                        onClick={() => reset(name)}
                      >
                        {t(second ? 'keysRemove' : 'keysResetShort')}
                      </button>
                    )}
                    {!(second && mine) && (
                      <button
                        type="button"
                        className="btn btn-small"
                        data-keys-of={name}
                        aria-label={second ? undefined : fillTemplate(t('keysChange'), { action })}
                        onClick={() => {
                          setRefused(null);
                          setAsking(name);
                        }}
                      >
                        {t(second ? 'keysAdd' : 'keysChangeShort')}
                      </button>
                    )}
                  </span>
                </>
              )}
              {refused?.name === name && (
                <p role="alert" className="keys-refused">
                  {refused.words}
                </p>
              )}
            </li>
          );
        })}
      </ul>
      {Object.keys(own).length > 0 && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            clearOverrides();
            setRefused(null);
            heading.current?.focus();
          }}
        >
          {t('keysResetAll')}
        </button>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </section>
  );
}
