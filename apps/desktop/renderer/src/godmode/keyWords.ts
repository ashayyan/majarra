/**
 * Which words of a message to offer as the key, once main has said there is one in it. Main judges;
 * this only points: a key has no spaces and is long, so the longest words come first and the person
 * picks when there are several.
 */
export interface KeyWord {
  /** Exactly as it stands in the message. */
  readonly value: string;
  /** A name to save it under: the one written before it, when there is one. */
  readonly name: string;
}

const LONG_ENOUGH = 12;
const OFFERED = 5;
const BLOCK = /-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g;
/** NAME=value or name: value, but not the scheme of an address. */
const NAMED = /^["'`]?([A-Za-z_][\w.-]*)["'`]?[=:](?!\/\/)["'`]?(.+)$/;
const EDGES = /^["'`(<[]+|["'`)>\],;]+$/g;

const asName = (words: string): string =>
  words
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);

export function keyWords(draft: string): KeyWord[] {
  const found: KeyWord[] = [...draft.matchAll(BLOCK)].map(([value]) => ({ value, name: 'private-key' }));
  const words = draft.replace(BLOCK, ' ').split(/\s+/);
  words.forEach((word, i) => {
    const named = NAMED.exec(word);
    const value = (named?.[2] ?? word).replace(EDGES, '');
    if (value.length < LONG_ENOUGH) return;
    // `token: abc…` puts the name in the word before.
    const before = /^([A-Za-z_][\w.-]*)[:=]$/.exec(words[i - 1] ?? '')?.[1];
    found.push({ value, name: asName(named?.[1] ?? before ?? '') || 'my-key' });
  });
  return [...new Map(found.map((w) => [w.value, w])).values()].sort((a, b) => b.value.length - a.value.length).slice(0, OFFERED);
}

/** Enough of it to know it again. */
export const hint = (value: string): string => `${value.slice(0, 6)}…${value.slice(-4)}`;
