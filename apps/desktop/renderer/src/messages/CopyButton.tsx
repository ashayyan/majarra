import { useCallback, useEffect, useState } from 'react';
import { useT } from '../i18n';
import { LineIcon } from '../icons/LineIcon';

/** How long "Copied" stands beside the button. */
const COPIED_MS = 1600;

/** Copies words, and says for a moment whether it worked. */
export function useCopy(): { copied: 'yes' | 'no' | null; copy: (text: string) => Promise<void> } {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  useEffect(() => {
    if (copied === null) return undefined;
    const timer = setTimeout(() => setCopied(null), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  }, []);
  return { copied, copy };
}

/** A quiet Copy beside what it copies. */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const t = useT();
  const { copied, copy } = useCopy();
  return (
    <>
      <span className="msg-copied" aria-live="polite">
        {copied && t(copied === 'yes' ? 'chatCopied' : 'chatCopyFailed')}
      </span>
      <button type="button" className="btn btn-icon btn-small btn-quiet" aria-label={label} title={t('chatCopy')} onClick={() => void copy(text)}>
        <LineIcon name={copied === 'yes' ? 'check' : 'copy'} size={16} />
      </button>
    </>
  );
}
