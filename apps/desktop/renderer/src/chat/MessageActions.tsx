import { useEffect, useState, type ReactNode } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';
import type { ReplyMeta } from './chatState';
import { ReplyChips } from './ReplyChips';

/** How long "Copied" stands in for the button's name. */
const COPIED_MS = 1600;

/**
 * What can be done with one message, and what a reply took: under it, out of the way until the
 * message is pointed at or something in the row has the focus.
 */
export function MessageActions({
  text,
  meta,
  money,
  onEdit,
  children,
}: {
  text: string;
  meta?: ReplyMeta | undefined;
  money: boolean;
  onEdit?: (() => void) | undefined;
  /** What else can be done with it, after Copy. */
  children?: ReactNode;
}) {
  const t = useT();
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  useEffect(() => {
    if (copied === null) return undefined;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  };
  return (
    <div className="msg-actions" data-said={copied ? '' : undefined}>
      {onEdit && (
        <button type="button" className="btn btn-icon btn-small chat-edit" aria-label={t('chatEditOne')} title={t('chatEdit')} onClick={onEdit}>
          <LineIcon name="edit" size={16} />
        </button>
      )}
      {text !== '' && (
        <button type="button" className="btn btn-icon btn-small" aria-label={t('chatCopyOne')} title={t('chatCopy')} onClick={() => void copy()}>
          <LineIcon name={copied === 'yes' ? 'check' : 'copy'} size={16} />
        </button>
      )}
      {children}
      <span className="msg-actions-said" aria-live="polite">
        {copied && t(copied === 'yes' ? 'chatCopied' : 'chatCopyFailed')}
      </span>
      {meta && <ReplyChips meta={meta} money={money} />}
    </div>
  );
}
