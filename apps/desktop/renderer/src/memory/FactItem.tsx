import { useId, useState, type KeyboardEvent } from 'react';
import { MEMORY_TEXT_MAX, type MemoryFact } from '../bridge';
import { useLocale, useT, type Locale } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { PixelIcon } from '../sprites';
import type { FactEntry } from './api';

export type FactMode = 'view' | 'edit' | 'confirm';

// Latin digits in both languages (BRAND.md §4), as the thread list.
const DATE_FORMAT: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat('ar-u-nu-latn', { dateStyle: 'medium' }),
  en: new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }),
};

function FactDate({ at }: { at: string }) {
  const locale = useLocale();
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <time className="num-small" dateTime={at}>
      {DATE_FORMAT[locale].format(date)}
    </time>
  );
}

interface FactItemProps {
  entry: FactEntry;
  mode: FactMode;
  /** Earlier versions are on screen (the list asked for them). */
  showEarlier: boolean;
  busy: boolean;
  onEdit: () => void;
  onAskForget: () => void;
  /** Leave the edit without a change; focus goes back to Edit. */
  onBack: () => void;
  /** Keep it (or Escape) on the forget question: back to the edit, its wording as it was. */
  onKeep: () => void;
  onSave: (text: string) => void;
  onForget: () => void;
  /** P8-B1: turn Always read on or off. */
  onPin: () => void;
}

/**
 * One remembered fact (P2-F3): a star on the panel's dotted thread. Its text is user data, so it
 * keeps its own direction (dir=auto) whatever the UI language. Edit opens in place and holds Forget,
 * whose question opens in place too; Escape inside either backs out of that step only.
 */
export function FactItem({ entry, mode, showEarlier, busy, onEdit, onAskForget, onBack, onKeep, onSave, onForget, onPin }: FactItemProps) {
  const t = useT();
  const { fact, earlier } = entry;
  const textId = useId();
  const backOnEscape = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    onBack();
  };
  const keepOnEscape = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    onKeep();
  };

  return (
    <li className="fact" data-mode={mode} data-source={fact.source} data-pinned={fact.pinned || undefined}>
      <PixelIcon name="starter" scale={2} className="fact-star" />
      {mode === 'edit' || mode === 'confirm' ? (
        <>
          {/* The editor stays mounted under the question, so Keep it returns to the unsaved wording. */}
          <FactEditor fact={fact} busy={busy} onSave={onSave} onCancel={onBack} onForget={onAskForget} onKeyDown={backOnEscape} />
          {mode === 'confirm' && (
            <ForgetQuestion factId={fact.id} busy={busy} onKeep={onKeep} onForget={onForget} onKeyDown={keepOnEscape} />
          )}
        </>
      ) : (
        <>
          <p id={textId} className="fact-text" dir="auto">
            {fact.text}
          </p>
          {/* UX-11 (DESIGN F14): one visible action, Edit. Always read is a pin icon that shows on
              hover or focus, and stays shown while it is on. */}
          <div className="fact-foot list-row">
            <FactMeta fact={fact} />
            <div className="fact-actions row-actions">
              <button
                type="button"
                className="btn btn-icon btn-pin"
                data-row-hover
                data-focus={`pin:${fact.id}`}
                aria-label={t('memoryPin')}
                title={t('memoryPin')}
                aria-pressed={fact.pinned}
                aria-describedby={textId}
                aria-disabled={busy || undefined}
                onClick={() => {
                  if (!busy) onPin();
                }}
              >
                <LineIcon name="pin" filled={fact.pinned} />
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                data-focus={`edit:${fact.id}`}
                aria-describedby={textId}
                onClick={onEdit}
              >
                {t('memoryEdit')}
              </button>
            </div>
          </div>
        </>
      )}
      {showEarlier && earlier.length > 0 && <EarlierVersions versions={earlier} />}
    </li>
  );
}

function FactMeta({ fact }: { fact: MemoryFact }) {
  const t = useT();
  return (
    <p className="fact-meta">
      <FactDate at={fact.createdAt} />
      <span>{t(fact.source === 'user' ? 'memorySourceUser' : 'memorySourceExtracted')}</span>
      {fact.outside && <span className="fact-outside">{t('memorySourceOutside')}</span>}
    </p>
  );
}

function FactEditor({
  fact,
  busy,
  onSave,
  onCancel,
  onForget,
  onKeyDown,
}: {
  fact: MemoryFact;
  busy: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
  /** Asks whether to forget it: forgetting is a change of this fact, so it sits with Edit. */
  onForget: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(fact.text);
  const boxId = useId();
  const hintId = useId();
  const save = () => {
    if (!busy) onSave(draft);
  };
  return (
    <form
      className="fact-edit"
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <label htmlFor={boxId} className="field-label">
        {t('memoryEditLabel')}
      </label>
      <textarea
        id={boxId}
        className="memory-input"
        dir="auto"
        rows={3}
        maxLength={MEMORY_TEXT_MAX}
        value={draft}
        data-focus={`editbox:${fact.id}`}
        aria-describedby={hintId}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            save();
          }
        }}
      />
      <p id={hintId} className="field-hint">
        {t('memoryEditHint')}
      </p>
      <div className="fact-actions">
        <button type="submit" className="btn btn-primary btn-small" aria-disabled={busy || undefined}>
          {t('memorySave')}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={onCancel}>
          {t('memoryCancel')}
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-small btn-forget"
          data-focus={`forget:${fact.id}`}
          onClick={onForget}
        >
          {t('memoryForget')}
        </button>
      </div>
    </form>
  );
}

function ForgetQuestion({
  factId,
  busy,
  onKeep,
  onForget,
  onKeyDown,
}: {
  factId: string;
  busy: boolean;
  onKeep: () => void;
  onForget: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}) {
  const t = useT();
  const titleId = useId();
  const bodyId = useId();
  return (
    <div role="group" aria-labelledby={titleId} aria-describedby={bodyId} className="fact-forget" onKeyDown={onKeyDown}>
      <p id={titleId} className="fact-forget-title">
        {t('memoryForgetTitle')}
      </p>
      <p id={bodyId} className="fact-forget-body">
        {t('memoryForgetBody')}
      </p>
      <div className="fact-actions">
        {/* Safe looks calm (UX.md §1.5): the safe choice comes first and has focus. */}
        <button type="button" className="btn btn-ghost btn-small" data-focus={`keep:${factId}`} onClick={onKeep}>
          {t('memoryForgetKeep')}
        </button>
        <button
          type="button"
          className="btn btn-ember btn-small"
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) onForget();
          }}
        >
          {t('memoryForgetConfirm')}
        </button>
      </div>
    </div>
  );
}

function EarlierVersions({ versions }: { versions: readonly MemoryFact[] }) {
  const t = useT();
  const titleId = useId();
  return (
    <div className="fact-earlier">
      <p id={titleId} className="fact-earlier-title">
        {t('memoryEarlier')}
      </p>
      <ol className="fact-earlier-list" aria-labelledby={titleId}>
        {versions.map((v) => (
          <li key={v.id} className="fact-earlier-item">
            <p className="fact-earlier-text" dir="auto">
              {v.text}
            </p>
            <FactDate at={v.createdAt} />
          </li>
        ))}
      </ol>
    </div>
  );
}
