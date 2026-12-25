import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { HELD } from '../godmode/HeldKey';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { foldText } from '../palette/foldText';
import { EmptyNote, LoadError } from '../states/Blocks';
import { Sheet } from '../states/Sheet';
import { listPrompts, PROMPT_NAME_MAX, removePrompt, SAVED_PROMPTS_MAX, savePrompt, type SavedPrompt } from './essentialsApi';

/** From this many on there is a box to find one. */
const FIND_FROM = 8;
/** As much as a message holds. */
const TEXT_MAX = 32_000;

interface SavedPromptsProps {
  bridge: MajarraBridge;
  /** What the message box holds: a new prompt begins with it. */
  draft: string;
  /** Puts the words in the message box. Nothing is sent. */
  onUse: (text: string) => void;
  onClose: () => void;
}

/** The words a person uses often: pick one for the message box, or write, change and remove them. */
export function SavedPrompts({ bridge, draft, onUse, onClose }: SavedPromptsProps) {
  const t = useT();
  const formId = useId();
  const [prompts, setPrompts] = useState<readonly SavedPrompt[] | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [writing, setWriting] = useState<{ id?: string; name: string; text: string } | null>(null);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [gone, setGone] = useState<SavedPrompt | null>(null);
  const body = useRef<HTMLDivElement>(null);
  /** The prompt whose row takes the focus once the list is back, or "new" for the button that adds one. */
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    void listPrompts(bridge).then((r) => {
      if (live) setPrompts(r.ok ? r.data : 'failed');
    });
    return () => {
      live = false;
    };
  }, [bridge, attempt]);
  useEffect(() => {
    const to = focusNext.current;
    if (to === null || writing) return;
    focusNext.current = null;
    const dialog = body.current?.closest('[role="dialog"]');
    (dialog?.querySelector<HTMLElement>(`[data-prompt="${CSS.escape(to)}"]`) ?? dialog?.querySelector<HTMLElement>('[data-prompt="new"]') ?? dialog?.querySelector<HTMLElement>('h2'))?.focus();
  }, [prompts, writing]);

  const all = Array.isArray(prompts) ? (prompts as readonly SavedPrompt[]) : [];
  const words = foldText(query.trim());
  const shown = all.filter((p) => foldText(`${p.name} ${p.text}`).includes(words));
  const full = all.length >= SAVED_PROMPTS_MAX;

  const back = (to: string) => {
    focusNext.current = to;
    setWriting(null);
    setProblem(null);
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!writing || writing.name.trim() === '' || writing.text.trim() === '') return;
    const r = await savePrompt(bridge, { ...writing, name: writing.name.trim() });
    if (!r.ok) return setProblem(r.code === HELD ? 'chatPromptSecret' : 'chatPromptFailed');
    setPrompts(r.data);
    setGone(null);
    back(writing.id ?? r.data.find((p) => !all.some((x) => x.id === p.id))?.id ?? 'new');
  };
  const remove = async (prompt: SavedPrompt) => {
    const r = await removePrompt(bridge, prompt.id);
    if (!r.ok) return setProblem('chatPromptFailed');
    const at = shown.indexOf(prompt);
    focusNext.current = (shown[at + 1] ?? shown[at - 1])?.id ?? 'new';
    setProblem(null);
    setGone(prompt);
    setPrompts(r.data);
  };
  const undo = async (prompt: SavedPrompt) => {
    const r = await savePrompt(bridge, { name: prompt.name, text: prompt.text });
    if (!r.ok) {
      setProblem(r.code === HELD ? 'chatPromptSecret' : 'chatPromptFailed');
      // One from before keys were held back: its words are not lost, the key only has to go.
      if (r.code === HELD) setWriting({ name: prompt.name, text: prompt.text });
      return;
    }
    focusNext.current = r.data.at(-1)?.id ?? 'new';
    setProblem(null);
    setGone(null);
    setPrompts(r.data);
  };

  return (
    <Sheet
      small
      title={t('chatPrompts')}
      onClose={onClose}
      foot={
        writing ? (
          <>
            <button type="button" className="btn" onClick={() => back(writing.id ?? 'new')}>
              {t('chatPromptBack')}
            </button>
            <button type="submit" form={formId} className="btn btn-primary" disabled={writing.name.trim() === '' || writing.text.trim() === ''}>
              {t('chatPromptSave')}
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" data-prompt="new" disabled={full || !Array.isArray(prompts)} onClick={() => setWriting({ name: '', text: draft.trim() })}>
            {t('chatPromptNew')}
          </button>
        )
      }
    >
      <div ref={body} className="chat-prompts">
        {writing ? (
          <form
            id={formId}
            className="chat-prompt-form"
            onSubmit={(e) => void save(e)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
              // Back to the list first.
              e.preventDefault();
              e.stopPropagation();
              back(writing.id ?? 'new');
            }}
          >
            <label className="field-group">
              <span className="field-label">{t('chatPromptName')}</span>
              <input autoFocus className="field" dir="auto" autoComplete="off" maxLength={PROMPT_NAME_MAX} value={writing.name} onChange={(e) => setWriting({ ...writing, name: e.target.value })} />
            </label>
            <label className="field-group">
              <span className="field-label">{t('chatPromptText')}</span>
              <textarea className="field chat-prompt-text" dir="auto" rows={6} maxLength={TEXT_MAX} value={writing.text} onChange={(e) => setWriting({ ...writing, text: e.target.value })} />
            </label>
          </form>
        ) : (
          <>
            {prompts === 'failed' && (
              <LoadError
                onRetry={() => {
                  setPrompts(null);
                  setAttempt((n) => n + 1);
                }}
              >
                {t('chatPromptsFailed')}
              </LoadError>
            )}
            {Array.isArray(prompts) && all.length === 0 && <EmptyNote icon="copy">{t('chatPromptsEmpty')}</EmptyNote>}
            {all.length >= FIND_FROM && (
              <input type="search" className="field" aria-label={t('chatPromptsFind')} placeholder={t('chatPromptsFind')} value={query} onChange={(e) => setQuery(e.target.value)} />
            )}
            {shown.length > 0 && (
              <ul className="rows chat-prompt-list">
                {shown.map((p) => (
                  <li key={p.id} className="chat-prompt-row">
                    <button type="button" className="row" data-prompt={p.id} onClick={() => onUse(p.text)}>
                      <span className="row-text">
                        <b dir="auto">{p.name}</b>
                        <small dir="auto">{p.text}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      aria-label={fillTemplate(t('chatPromptEdit'), { name: p.name })}
                      title={fillTemplate(t('chatPromptEdit'), { name: p.name })}
                      onClick={() => setWriting({ id: p.id, name: p.name, text: p.text })}
                    >
                      <LineIcon name="edit" />
                    </button>
                    <button
                      type="button"
                      className="btn btn-icon"
                      aria-label={fillTemplate(t('chatPromptRemove'), { name: p.name })}
                      title={fillTemplate(t('chatPromptRemove'), { name: p.name })}
                      onClick={() => void remove(p)}
                    >
                      <LineIcon name="trash" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {full && <p className="field-hint">{fillTemplate(t('chatPromptsFull'), { count: String(SAVED_PROMPTS_MAX) })}</p>}
          </>
        )}
        <div role="status">
          {!writing && all.length > 0 && shown.length === 0 && <p className="field-hint">{fillTemplate(t('chatPromptsNone'), { query: `\u2068${query.trim()}\u2069` })}</p>}
          {!writing && gone && (
            <p className="chat-prompt-gone">
              {fillTemplate(t('chatPromptGone'), { name: `\u2068${gone.name}\u2069` })}{' '}
              <button type="button" className="btn btn-small" onClick={() => void undo(gone)}>
                {t('chatGoneUndo')}
              </button>
            </p>
          )}
        </div>
        {problem && (
          <p role="alert" className="chat-dialog-failed">
            {t(problem)}
          </p>
        )}
      </div>
    </Sheet>
  );
}
