import { useId, useState, type KeyboardEvent } from 'react';
import { MEMORY_TEXT_MAX, type MajarraBridge, type MemoryFact } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { PastedKeyNotice } from '../godmode/PastedKeyNotice';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { RowMenu } from '../states/RowMenu';
import type { FactEntry } from './api';

export type FactMode = 'view' | 'edit' | 'confirm';

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' });

function FactDate({ at }: { at: string }) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  return (
    <time dateTime={at}>
      {DATE_FORMAT.format(date)}
    </time>
  );
}

interface FactItemProps {
  bridge: MajarraBridge;
  /** Main held the change back: it found a key in it. */
  held: boolean;
  entry: FactEntry;
  mode: FactMode;
  /** Earlier versions are on screen (the list asked for them). */
  showEarlier: boolean;
  busy: boolean;
  onEdit: () => void;
  onAskForget: () => void;
  /** Leave the edit without a change; focus goes back to Edit. */
  onBack: () => void;
  /** Keep it (or Escape) on the forget question: nothing changes, and the focus goes back to the row's menu. */
  onKeep: () => void;
  onSave: (text: string, secretOk?: true) => void;
  onForget: () => void;
  /** P8-B1: turn Always read on or off. */
  onPin: () => void;
}

/** Long memories make long button names: enough of the words to tell them apart. */
const SHORT = 40;
const short = (text: string) => (text.length > SHORT ? `${text.slice(0, SHORT).trimEnd()}…` : text);

/**
 * One remembered fact (P2-F3), as a plain row: its words, when and from whom, one visible action,
 * Edit, and a menu with Always read and Forget. Its text is user data, so it keeps its own
 * direction (dir=auto). Edit and the forget question open in place; Escape inside either backs out
 * of that step only.
 */
export function FactItem({ bridge, held, entry, mode, showEarlier, busy, onEdit, onAskForget, onBack, onKeep, onSave, onForget, onPin }: FactItemProps) {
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

  if (mode === 'edit') {
    return (
      <li className="fact" data-mode={mode} data-source={fact.source}>
        <FactEditor bridge={bridge} held={held} fact={fact} busy={busy} onSave={onSave} onCancel={onBack} onKeyDown={backOnEscape} />
      </li>
    );
  }

  return (
    <li className="fact" data-mode={mode} data-source={fact.source} data-pinned={fact.pinned || undefined}>
      <div className="app-row" data-plain>
        <div className="app-words">
          <p id={textId} className="fact-text" dir="auto">
            {fact.text}
          </p>
          <FactMeta fact={fact} />
        </div>
        <div className="app-end">
          <button type="button" className="btn btn-small btn-quiet" data-focus={`edit:${fact.id}`} aria-describedby={textId} onClick={onEdit}>
            {t('memoryEdit')}
          </button>
          <RowMenu
            label={fillTemplate(t('moreFor'), { name: short(fact.text) })}
            mark={fact.id}
            items={[
              { id: 'pin', label: t(fact.pinned ? 'memoryUnpin' : 'memoryPin'), icon: 'pin', disabled: busy, run: onPin },
              { id: 'forget', label: t('memoryForget'), icon: 'trash', bad: true, disabled: busy, run: onAskForget },
            ]}
          />
        </div>
      </div>
      {mode === 'confirm' && <ForgetQuestion factId={fact.id} busy={busy} onKeep={onKeep} onForget={onForget} onKeyDown={keepOnEscape} />}
      {showEarlier && earlier.length > 0 && <EarlierVersions versions={earlier} />}
    </li>
  );
}

function FactMeta({ fact }: { fact: MemoryFact }) {
  const t = useT();
  return (
    <p className="fact-meta">
      {fact.pinned && (
        <span className="fact-pinned">
          <LineIcon name="pin" size={14} />
          {t('memoryPin')}
        </span>
      )}
      <FactDate at={fact.createdAt} />
      <span>{t(fact.source === 'user' ? 'memorySourceUser' : 'memorySourceExtracted')}</span>
      {fact.outside && <span className="fact-outside">{t('memorySourceOutside')}</span>}
    </p>
  );
}

function FactEditor({
  bridge,
  held,
  fact,
  busy,
  onSave,
  onCancel,
  onKeyDown,
}: {
  bridge: MajarraBridge;
  held: boolean;
  fact: MemoryFact;
  busy: boolean;
  onSave: (text: string, secretOk?: true) => void;
  onCancel: () => void;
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
      <PastedKeyNotice bridge={bridge} saves draft={draft} setDraft={setDraft} refused={held} onSendAsIs={() => !busy && onSave(draft, true)} />
      <div className="fact-actions">
        <button type="submit" className="btn btn-primary btn-small" aria-disabled={busy || undefined}>
          {t('memorySave')}
        </button>
        <button type="button" className="btn btn-small" onClick={onCancel}>
          {t('memoryCancel')}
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
        <button type="button" className="btn btn-small" data-focus={`keep:${factId}`} onClick={onKeep}>
          {t('memoryForgetKeep')}
        </button>
        <button
          type="button"
          className="btn btn-bad-fill btn-small"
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
