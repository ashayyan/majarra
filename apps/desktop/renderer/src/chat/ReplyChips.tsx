import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type MessageKey } from '../i18n';
import { PixelIcon } from '../sprites';
import type { FallbackReason, ReplyMeta } from './chatState';
import { replyChips } from './replyMeta';

const FALLBACK_TEXT: Readonly<Record<FallbackReason, MessageKey>> = {
  AUTH_REQUIRED: 'replyFallbackAuth',
  RATE_LIMITED: 'replyFallbackLimit',
  NETWORK: 'replyFallbackNetwork',
  ENGINE_CRASHED: 'replyFallbackCrash',
  UNKNOWN: 'replyFallbackMissing',
};

/** P3-B7: says a backup wrote the reply, and why, so a switch never goes unseen. */
function FallbackNote({ meta }: { meta: ReplyMeta }) {
  const t = useT();
  if (!meta.answeredBy) return null;
  // The product name is Latin inside Arabic text: isolated so it keeps its own direction.
  const engine = `\u2068${engineName(meta.answeredBy.engine)}\u2069`;
  return <p className="reply-fallback">{fillTemplate(t(FALLBACK_TEXT[meta.answeredBy.reason]), { engine })}</p>;
}

/** Tokens, cost and reply time under a finished reply (UX-3). Nothing when nothing was measured. */
export function ReplyChips({ meta }: { meta: ReplyMeta }) {
  const t = useT();
  const locale = useLocale();
  const chips = replyChips(meta, locale);
  if (chips.length === 0) return <FallbackNote meta={meta} />;
  return (
    <>
      <FallbackNote meta={meta} />
      <ul className="reply-chips" aria-label={t('chipsLabel')}>
        {chips.map((chip) => (
          <li key={chip.kind} className="reply-chip" data-kind={chip.kind}>
            <PixelIcon name={chip.kind} className="reply-chip-icon" />
            <span className="sr-only">{chip.label} </span>
            <bdi>{chip.text}</bdi>
          </li>
        ))}
      </ul>
    </>
  );
}
