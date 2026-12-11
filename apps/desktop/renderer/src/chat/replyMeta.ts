/**
 * Per-reply chips (UX-3, docs/UX.md §2): tokens, cost, reply time and writing speed (P11-F4)
 * under each finished reply.
 * Latin digits in both languages, like the header KPI (BRAND.md §4: Western digits by default).
 * A value the engine did not report is left out, never shown as zero.
 */
import { fillTemplate, formatTokens } from '../galaxy/model';
import { translate, type Locale } from '../i18n';
import { pluralKey, type PluralKeys } from '../i18n/plural';
import type { ReplyMeta } from './chatState';
import { formatRate } from './speed';

/** توكن واحد، توكنان، 5 توكنات، 15 توكنًا، 100 توكن (docs/ARABIC.md §4). */
const TOKEN_FORMS: PluralKeys = {
  one: 'chipTokenOne',
  two: 'chipTokenTwo',
  few: 'chipTokensFew',
  many: 'chipTokensMany',
  other: 'chipTokens',
};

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

export function formatLatency(ms: number, locale: Locale): string {
  const seconds = ms / 1000;
  if (seconds < 10) {
    const n = ONE_DECIMAL.format(Math.max(0.1, Math.round(seconds * 10) / 10));
    return fillTemplate(translate(locale, 'chipSeconds'), { n });
  }
  const whole = Math.round(seconds);
  if (whole < 60) return fillTemplate(translate(locale, 'chipSeconds'), { n: String(whole) });
  return fillTemplate(translate(locale, 'chipMinutes'), { m: String(Math.floor(whole / 60)), s: String(whole % 60) });
}

export function replyChips(meta: ReplyMeta, locale: Locale): Chip[] {
  const chips: Chip[] = [];
  if (known(meta.tokens)) {
    // From 1000 the chip shows 1.2K: the noun then follows ألف/مليون, the `other` form.
    const key = meta.tokens >= 1000 ? TOKEN_FORMS.other : pluralKey(locale, meta.tokens, TOKEN_FORMS);
    const template = translate(locale, key);
    chips.push({ kind: 'tokens', text: fillTemplate(template, { n: formatTokens(meta.tokens) }), label: translate(locale, 'chipTokensLabel') });
  }
  if (known(meta.costUsd)) {
    // P3-B11: an estimate is marked, so it never reads as the engine's bill.
    chips.push(
      meta.costEstimated
        ? { kind: 'cost', text: `≈${formatCost(meta.costUsd)}`, label: translate(locale, 'chipCostEstimatedLabel') }
        : { kind: 'cost', text: formatCost(meta.costUsd), label: translate(locale, 'chipCostLabel') },
    );
  }
  if (known(meta.ms)) {
    chips.push({ kind: 'time', text: formatLatency(meta.ms, locale), label: translate(locale, 'chipTimeLabel') });
  }
  // P11-F4: the engine's own output tokens over the writing time.
  if (known(meta.tokensPerSecond) && meta.tokensPerSecond > 0) {
    chips.push({
      kind: 'speed',
      text: fillTemplate(translate(locale, 'chipSpeed'), { n: formatRate(meta.tokensPerSecond) }),
      label: translate(locale, 'chipSpeedLabel'),
    });
  }
  return chips;
}
