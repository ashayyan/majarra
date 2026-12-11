/**
 * @mention rules for room threads (P2-F2), the renderer's copy of packages/core/src/rooms/mentions.ts
 * (P2-B2; the renderer takes no dependency on core). Main routes the message; the renderer uses the
 * same rules to say who answers and who waits (the run line and Activity), and the composer's
 * autocomplete uses the same folding (NFC, lower case) to filter members as you type.
 *
 * A mention is `@` then a member's whole name: NFC + lower case, any whitespace run for a space,
 * longest name wins, the name must end the word; no mention after a letter, digit, mark or one of
 * `_ . - / : + = %` (emails), none inside URLs, inline code or fenced code. Untagged → the lead.
 */

export interface MentionCandidate {
  readonly botId: string;
  readonly name: string;
}

const WORD_CHAR = /[\p{L}\p{M}\p{N}_]/u;
const NO_MENTION_BEFORE = /[\p{L}\p{M}\p{N}_.\-/:+=%]/u;
const WHITESPACE = /\s/u;

const MASKS: readonly RegExp[] = [
  /```[\s\S]*?(?:```|$)/g,
  /~~~[\s\S]*?(?:~~~|$)/g,
  /`[^`\n]*`/g,
  /\b(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)\S*/giu,
];

const blank = (match: string): string => ' '.repeat(match.length);

function maskIgnored(text: string): string {
  let out = text;
  for (const re of MASKS) out = out.replace(re, blank);
  return out;
}

/** The comparison form of a name or of typed text: NFC, then lower case. */
export const fold = (s: string): string => s.normalize('NFC').toLowerCase();

function matchAt(text: string, pos: number, name: string): number {
  let i = pos;
  for (const ch of name) {
    if (ch === ' ') {
      if (i >= text.length || !WHITESPACE.test(text[i] as string)) return -1;
      while (i < text.length && WHITESPACE.test(text[i] as string)) i += 1;
      continue;
    }
    if (!text.startsWith(ch, i)) return -1;
    i += ch.length;
  }
  const next = text.codePointAt(i);
  if (next !== undefined && WORD_CHAR.test(String.fromCodePoint(next))) return -1;
  return i;
}

/** The character before index `at`, a whole surrogate pair when there is one. */
function charBefore(text: string, at: number): string {
  if (at <= 0) return ' ';
  const before = String.fromCodePoint(text.codePointAt(at - 1) ?? 0x20);
  return at > 1 && /[\udc00-\udfff]/.test(before) ? String.fromCodePoint(text.codePointAt(at - 2) ?? 0x20) : before;
}

/** The member bot ids `text` mentions, in order of first mention, each once. */
export function parseMentions(text: string, members: readonly MentionCandidate[]): string[] {
  const folded = fold(text);
  const scan = maskIgnored(folded);
  const names = members
    .map((m) => ({ botId: m.botId, name: fold(m.name).trim().replace(/\s+/gu, ' ') }))
    .filter((m) => m.name !== '')
    .sort((a, b) => b.name.length - a.name.length);
  const found: string[] = [];
  for (let at = scan.indexOf('@'); at >= 0; at = scan.indexOf('@', at + 1)) {
    if (at > 0 && NO_MENTION_BEFORE.test(charBefore(scan, at))) continue;
    for (const m of names) {
      if (matchAt(scan, at + 1, m.name) >= 0) {
        if (!found.includes(m.botId)) found.push(m.botId);
        break;
      }
    }
  }
  return found;
}

/** Who answers a room message: the mentioned members in order, else the lead (else the first member). */
export function routeRoomMessage(
  text: string,
  room: { readonly members: readonly MentionCandidate[]; readonly leadBotId: string | null },
): string[] {
  const mentioned = parseMentions(text, room.members);
  if (mentioned.length > 0) return mentioned;
  const lead = room.leadBotId ?? room.members[0]?.botId;
  return lead === undefined ? [] : [lead];
}

/** Longest bot name (BOT_NAME_MAX) plus room for a typed space run. */
const QUERY_MAX = 48;

/**
 * The mention being typed at `caret`, if any: where its `@` is and the text after it. Closed when
 * the `@` follows a word character (an email), sits in inline code, or the typed part ends in a
 * space, holds a line break or two spaces in a row (the name is finished).
 */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const head = text.slice(0, caret);
  const start = head.lastIndexOf('@');
  if (start < 0) return null;
  const query = head.slice(start + 1);
  if (query.length > QUERY_MAX || /[\n\r@]|\s\s|\s$/u.test(query)) return null;
  if (start > 0 && NO_MENTION_BEFORE.test(charBefore(head, start))) return null;
  const line = head.slice(head.lastIndexOf('\n', start) + 1, start);
  if ((line.match(/`/g)?.length ?? 0) % 2 === 1) return null;
  return { start, query };
}

/**
 * Members whose name fits what was typed, folded like the backend: names starting with it first,
 * then names containing it, each group in room order. An empty query keeps everyone.
 */
export function filterMembers<T extends { readonly name: string }>(members: readonly T[], query: string): T[] {
  const q = fold(query).replace(/\s+/gu, ' ');
  if (q === '') return [...members];
  const name = (m: T) => fold(m.name).replace(/\s+/gu, ' ');
  const starts = members.filter((m) => name(m).startsWith(q));
  const contains = members.filter((m) => !name(m).startsWith(q) && name(m).includes(q));
  return [...starts, ...contains];
}
