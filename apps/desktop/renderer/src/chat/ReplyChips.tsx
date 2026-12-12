import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { useLocale, useT, type MessageKey } from '../i18n';
import { formatRunTime } from '../usage/format';
import { PixelIcon } from '../sprites';
import type { FallbackReason, ReplyMeta } from './chatState';
import { replyChips } from './replyMeta';

const FALLBACK_TEXT: Readonly<Record<FallbackReason, MessageKey>> = {
  AUTH_REQUIRED: 'replyFallbackAuth',
  RATE_LIMITED: 'replyFallbackLimit',
  NETWORK: 'replyFallbackNetwork',
  ENGINE_CRASHED: 'replyFallbackCrash',
  UNKNOWN: 'replyFallbackMissing',
  // Without the plan's name (never sent so by main) it reads like any limit.
  PLAN_FULL: 'replyFallbackLimit',
};

/** The product name is Latin inside Arabic text: isolated so it keeps its own direction. */
const isolated = (id: string): string => `\u2068${engineName(id)}\u2069`;

/** P3-B7: says a backup wrote the reply, and why, so a switch never goes unseen. */
function FallbackNote({ meta }: { meta: ReplyMeta }) {
  const t = useT();
  const locale = useLocale();
  const by = meta.answeredBy;
  if (!by) return null;
  const engine = isolated(by.engine);
  // P3-B12: the bot's own plan was out of room: which plan, and until when if its tool said.
  if (by.reason === 'PLAN_FULL' && by.from !== undefined) {
    const from = isolated(by.from);
    const text =
      by.until === undefined
        ? fillTemplate(t('replyFallbackPlanFull'), { engine, from })
        : fillTemplate(t('replyFallbackPlanFullUntil'), { engine, from, time: formatRunTime(new Date(by.until).toISOString(), locale) });
    return <p className="reply-fallback">{text}</p>;
  }
  return <p className="reply-fallback">{fillTemplate(t(FALLBACK_TEXT[by.reason]), { engine })}</p>;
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
