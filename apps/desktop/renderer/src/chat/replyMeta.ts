/**
 * Per-reply chips (UX-3, docs/UX.md §2): tokens, cost, reply time and writing speed (P11-F4)
 * under each finished reply.
 * A value the engine did not report is left out, never shown as zero.
 */
import { fillTemplate, formatTokens } from '../galaxy/model';
import { translate } from '../i18n';
import { pluralKey, type PluralKeys } from '../i18n/plural';
import type { ReplyMeta } from './chatState';
import { formatRate } from './speed';

const TOKEN_FORMS: PluralKeys = { one: 'chipTokenOne', other: 'chipTokens' };

export type ChipKind = 'tokens' | 'cost' | 'time' | 'speed';

export interface Chip {
  kind: ChipKind;
  /** What the chip shows. */
  text: string;
  /** What the value is, for screen readers (the chip itself is terse). */
  label: string;
}

const known = (n: number | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;

const USD_SMALL = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 3,
});
const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });

/** A reply usually costs a fraction of a cent: three decimals under a dollar, two above. */
export function formatCost(usd: number): string {
  if (usd > 0 && usd < 0.001) return `<${USD_SMALL.format(0.001)}`;
  return usd < 1 ? USD_SMALL.format(usd) : USD.format(usd);
}

const ONE_DECIMAL = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function formatLatency(ms: number): string {
  const seconds = ms / 1000;
  if (seconds < 10) {
    const n = ONE_DECIMAL.format(Math.max(0.1, Math.round(seconds * 10) / 10));
    return fillTemplate(translate('chipSeconds'), { n });
  }
  const whole = Math.round(seconds);
  if (whole < 60) return fillTemplate(translate('chipSeconds'), { n: String(whole) });
  return fillTemplate(translate('chipMinutes'), { m: String(Math.floor(whole / 60)), s: String(whole % 60) });
}

export function replyChips(meta: ReplyMeta): Chip[] {
  const chips: Chip[] = [];
  if (known(meta.tokens)) {
    const template = translate(pluralKey(meta.tokens, TOKEN_FORMS));
    chips.push({ kind: 'tokens', text: fillTemplate(template, { n: formatTokens(meta.tokens) }), label: translate('chipTokensLabel') });
  }
  if (known(meta.costUsd)) {
    // P3-B11: an estimate is marked, so it never reads as the engine's bill.
    chips.push(
      meta.costEstimated
        ? { kind: 'cost', text: `≈${formatCost(meta.costUsd)}`, label: translate('chipCostEstimatedLabel') }
        : { kind: 'cost', text: formatCost(meta.costUsd), label: translate('chipCostLabel') },
    );
  }
  if (known(meta.ms)) {
    chips.push({ kind: 'time', text: formatLatency(meta.ms), label: translate('chipTimeLabel') });
  }
  // P11-F4: the engine's own output tokens over the writing time.
  if (known(meta.tokensPerSecond) && meta.tokensPerSecond > 0) {
    chips.push({
      kind: 'speed',
      text: fillTemplate(translate('chipSpeed'), { n: formatRate(meta.tokensPerSecond) }),
      label: translate('chipSpeedLabel'),
    });
  }
  return chips;
}
