import type { MessageKey } from './index';
import type { Locale } from './locales';

/**
 * Message keys for one counted phrase (docs/ARABIC.md §4). Arabic needs five forms: one (1),
 * two (2), few (3-10), many (11-99) and other (100+, 0). `other` is required; a missing form
 * falls back to it. English only ever picks `one` or `other`, so its catalogue repeats the
 * plural text under the extra keys.
 */
export interface PluralKeys {
  readonly one?: MessageKey;
  readonly two?: MessageKey;
  readonly few?: MessageKey;
  readonly many?: MessageKey;
  readonly other: MessageKey;
}

const RULES: Readonly<Record<Locale, Intl.PluralRules>> = {
  ar: new Intl.PluralRules('ar'),
  en: new Intl.PluralRules('en'),
};

/** The key whose text agrees with `n` in `locale`. */
export function pluralKey(locale: Locale, n: number, keys: PluralKeys): MessageKey {
  const category = RULES[locale].select(n);
  switch (category) {
    case 'one':
    case 'two':
    case 'few':
    case 'many':
      return keys[category] ?? keys.other;
    default:
      return keys.other;
  }
}
