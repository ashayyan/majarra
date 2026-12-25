import { engineName } from '../bots/engineNames';
import { fillTemplate } from '../galaxy/model';
import { useT, type MessageKey } from '../i18n';
import { clockTime } from '../i18n/clock';
import { useLocalStore } from '../shell/localStore';
import { payerOf } from '../usage/engineKinds';
import type { FallbackReason, ReplyMeta } from './chatState';
import { replyChips, type ChipKind } from './replyMeta';
import { stepsShown } from './stepsShown';

const FALLBACK_TEXT: Readonly<Record<FallbackReason, MessageKey>> = {
  AUTH_REQUIRED: 'replyFallbackAuth',
  RATE_LIMITED: 'replyFallbackLimit',
  NETWORK: 'replyFallbackNetwork',
  ENGINE_CRASHED: 'replyFallbackCrash',
  UNKNOWN: 'replyFallbackMissing',
  // Without the plan's name (never sent so by main) it reads like any limit.
  PLAN_FULL: 'replyFallbackLimit',
};

/** P3-B7: says a backup wrote the reply, and why, so a switch never goes unseen. */
export function FallbackNote({ meta }: { meta: ReplyMeta }) {
  const t = useT();
  const by = meta.answeredBy;
  if (!by) return null;
  const engine = engineName(by.engine);
  // P3-B12: the bot's own plan was out of room: which plan, and until when if its tool said.
  if (by.reason === 'PLAN_FULL' && by.from !== undefined) {
    const from = engineName(by.from);
    const text =
      by.until === undefined
        ? fillTemplate(t('replyFallbackPlanFull'), { engine, from })
        : fillTemplate(t('replyFallbackPlanFullUntil'), { engine, from, time: clockTime(by.until) });
    return <p className="reply-fallback">{text}</p>;
  }
  return <p className="reply-fallback">{fillTemplate(t(FALLBACK_TEXT[by.reason]), { engine })}</p>;
}

/** Numbers for a person who wants to see how the work goes: shown with every step. */
const INSIDE: ReadonlySet<ChipKind> = new Set<ChipKind>(['tokens', 'speed']);

/**
 * Cost and reply time of a finished reply (UX-3), and with every step on show its tokens and speed.
 * Nothing when nothing was measured.
 * `money`: the person's own API key paid. A plan's reply says no price, and neither does one that a
 * backup on a plan wrote.
 */
export function ReplyChips({ meta, money }: { meta: ReplyMeta; money: boolean }) {
  const t = useT();
  const priced = money && (meta.answeredBy === undefined || payerOf(meta.answeredBy.engine) === 'key');
  const full = useLocalStore(stepsShown) === 'full';
  const chips = replyChips(meta).filter((chip) => (chip.kind !== 'cost' || priced) && (full || !INSIDE.has(chip.kind)));
  if (chips.length === 0) return null;
  return (
    <ul className="reply-chips" aria-label={t('chipsLabel')}>
      {chips.map((chip) => (
        <li key={chip.kind} className="reply-chip" data-kind={chip.kind}>
          <span className="sr-only">{chip.label} </span>
          <bdi>{chip.text}</bdi>
        </li>
      ))}
    </ul>
  );
}
