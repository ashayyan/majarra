import { APP_LANG, type MessageKey } from './index';

/** The two forms of one counted phrase. A phrase with no singular gives only `other`. */
export interface PluralKeys {
  readonly one?: MessageKey;
  readonly other: MessageKey;
}

const RULES = new Intl.PluralRules(APP_LANG);

/** The key whose text agrees with `n`: "1 day", "2 days". */
export function pluralKey(n: number, keys: PluralKeys): MessageKey {
  return RULES.select(n) === 'one' ? (keys.one ?? keys.other) : keys.other;
}
