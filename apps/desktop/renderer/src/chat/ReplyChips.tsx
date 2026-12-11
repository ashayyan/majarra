import { useLocale, useT } from '../i18n';
import { PixelIcon } from '../sprites';
import type { ReplyMeta } from './chatState';
import { replyChips } from './replyMeta';

/** Tokens, cost and reply time under a finished reply (UX-3). Nothing when nothing was measured. */
export function ReplyChips({ meta }: { meta: ReplyMeta }) {
  const t = useT();
  const locale = useLocale();
  const chips = replyChips(meta, locale);
  if (chips.length === 0) return null;
  return (
    <ul className="reply-chips" aria-label={t('chipsLabel')}>
      {chips.map((chip) => (
        <li key={chip.kind} className="reply-chip" data-kind={chip.kind}>
          <PixelIcon name={chip.kind} className="reply-chip-icon" />
          <span className="sr-only">{chip.label} </span>
          <bdi>{chip.text}</bdi>
        </li>
      ))}
    </ul>
  );
}
