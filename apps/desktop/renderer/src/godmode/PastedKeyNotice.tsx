import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import type { MajarraBridge } from '../bridge';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import { hasSecret, keepSecret, SECRET_NAME, secretProblem } from './api';
import { HeldKey } from './HeldKey';
import { hint, keyWords } from './keyWords';

export interface PastedKeyNoticeProps {
  bridge: MajarraBridge;
  draft: string;
  setDraft: (change: (now: string) => string) => void;
  /** Main held the message back: it found a secret in it. */
  refused: boolean;
  /** Sends the same words again, with the person's yes. */
  onSendAsIs: () => void;
  /** The words are kept by a form, not sent as a message. */
  saves?: boolean;
}

/**
 * Said over the words in the composer when main held them back for a key: move it to the vault, which
 * puts its name in the message in its place, or send it as it is.
 */
export function PastedKeyNotice({ bridge, draft, setDraft, refused, onSendAsIs, saves = false }: PastedKeyNoticeProps) {
  const t = useT();
  /** The name the last key was saved under, until another message is held back. */
  const [moved, setMoved] = useState<string | null>(null);
  const [was, setWas] = useState(refused);
  /** The words as main held them. */
  const [held, setHeld] = useState(draft);
  if (was !== refused) {
    setWas(refused);
    if (refused) {
      setMoved(null);
      setHeld(draft);
    }
  }
  const found = useMemo(() => (refused ? keyWords(draft) : []), [refused, draft]);

  if (moved !== null && draft.includes(moved)) {
    return (
      <p className="note held-key" role="status">
        <LineIcon name="lock" className="held-key-mark" />
        <span>{fillTemplate(t(saves ? 'keyMovedSave' : 'godKeyMoved'), { name: moved })}</span>
      </p>
    );
  }
  // The person took it out: there is nothing left to say.
  if (!refused || (found.length === 0 && draft !== held)) return null;
  return (
    <HeldKey onSendAsIs={onSendAsIs} saves={saves}>
      {found.length > 0 && (
        <MoveKey
          key={found.map((w) => w.value.length).join()}
          bridge={bridge}
          found={found}
          onMoved={(value, name) => {
            setDraft((now) => now.split(value).join(fillTemplate(t('godKeyInDraft'), { name })));
            setMoved(name);
          }}
        />
      )}
    </HeldKey>
  );
}

function MoveKey({ bridge, found, onMoved }: { bridge: MajarraBridge; found: ReturnType<typeof keyWords>; onMoved: (value: string, name: string) => void }) {
  const t = useT();
  const id = useId();
  const [at, setAt] = useState(0);
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const word = found[at] ?? found[0];
  if (!word) return null;
  const name = typed ?? word.name;

  const move = async () => {
    if (busy) return;
    const label = name.trim();
    if (!SECRET_NAME.test(label)) return setProblem('godSecretBadName');
    setBusy(true);
    // Saving under a name that is taken would replace what is there.
    const taken = await hasSecret(bridge, label);
    const saved = !taken.ok ? secretProblem(taken.code) : taken.value.is ? 'godSecretTaken' : await keepSecret(bridge, label, word.value);
    setBusy(false);
    if (saved === true) onMoved(word.value, label);
    else setProblem(saved);
  };

  // It stands in the message's own form, so Enter in the name is not Send.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    void move();
  };

  return (
    <div className="held-key-move" role="group" aria-label={t('godKeyMove')}>
      {found.length > 1 && (
        <label className="field-group">
          <span className="field-label">{t('godKeyWhich')}</span>
          <select className="field" value={at} onChange={(e) => setAt(Number(e.target.value))}>
            {found.map((w, i) => (
              <option key={w.value} value={i}>
                {hint(w.value)}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="field-group">
        <span className="field-label">{t('godKeyName')}</span>
        <input className="field" type="text" autoComplete="off" spellCheck={false} maxLength={64} value={name} aria-invalid={problem === 'godSecretBadName' || problem === 'godSecretTaken'} aria-describedby={problem ? `${id}-p` : undefined} onChange={(e) => setTyped(e.target.value)} onKeyDown={onKeyDown} />
      </label>
      <button type="button" className="btn" aria-disabled={busy || undefined} onClick={() => void move()}>
        {t('godKeyMove')}
      </button>
      {problem && (
        <p id={`${id}-p`} className="field-error" role="alert">
          {t(problem)}
        </p>
      )}
    </div>
  );
}
