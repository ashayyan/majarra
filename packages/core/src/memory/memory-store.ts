import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

/**
 * P2-B3: long-lived facts about the user (scope 'user', shared by every bot) or learned by one
 * bot (scope 'bot'). Small by design (PLAN §3a, COMPETITORS "smallest context bill"): a fact is at
 * most 500 characters, retrieval returns the top 5 by FTS5 bm25, and renderMemoryBlock caps what
 * a prompt gets at 1,200 characters. Wiring into prompts is P2-B4.
 */

/** Longest fact, in UTF-16 code units (the schema checks characters, which is never more). */
export const MEMORY_TEXT_MAX = 500;
/** How many facts retrieve returns by default (PLAN §3a: top 5). */
export const MEMORY_RETRIEVE_LIMIT = 5;
/** Most facts one retrieve may ask for. */
export const MEMORY_RETRIEVE_MAX = 50;
/** Hard cap on the rendered memory block, in characters (≈ 300–600 tokens, Arabic costs more). */
export const MEMORY_BLOCK_MAX_CHARS = 1200;
/** Most query words used; the rest are dropped so a pasted paragraph stays cheap. */
const MAX_QUERY_TERMS = 32;

export type MemoryScope = 'user' | 'bot';
/** 'user': typed in the UI. 'extracted': written by the small model from a run (P2-B4 / P8). */
export type MemorySource = 'user' | 'extracted';

/** Which facts: the user's own, or one bot's. */
export type MemoryScopeRef = { scope: 'user' } | { scope: 'bot'; botId: string };

export interface MemoryFact {
  id: string;
  scope: MemoryScope;
  /** Set for scope 'bot' only. */
  botId: string | null;
  text: string;
  source: MemorySource;
  /** The run an extracted fact came from; null for user-entered facts or once the run is gone. */
  runId: string | null;
  createdAt: string;
  /** The fact that replaced this one; null while it is current. */
  supersededBy: string | null;
}

export type MemoryAddInput = MemoryScopeRef & {
  text: string;
  source?: MemorySource;
  runId?: string;
};

export interface MemoryStoreOptions {
  now?: () => Date;
  newId?: () => string;
}

/** An id that names no current fact, or a bot or run that does not exist. */
export class MemoryNotFoundError extends Error {
  constructor(readonly what: 'fact' | 'bot' | 'run') {
    super(`Memory ${what} not found`);
    this.name = 'MemoryNotFoundError';
  }
}

interface MemoryRow {
  id: string;
  scope: MemoryScope;
  bot_id: string | null;
  text: string;
  source: MemorySource;
  source_run_id: string | null;
  created_at: string;
  superseded_by: string | null;
}

const COLUMNS = 'm.id, m.scope, m.bot_id, m.text, m.source, m.source_run_id, m.created_at, m.superseded_by';

const toFact = (r: MemoryRow): MemoryFact => ({
  id: r.id,
  scope: r.scope,
  botId: r.bot_id,
  text: r.text,
  source: r.source,
  runId: r.source_run_id,
  createdAt: r.created_at,
  supersededBy: r.superseded_by,
});

const ARABIC_WORD = /^[؀-ۿ]+$/;
/** Definite article and its common clitics, longest first: وال بال كال فال لل ال. */
const ARABIC_ARTICLE = /^(?:وال|بال|كال|فال|لل|ال)/;

/**
 * Fold text for search, the same way for stored facts and queries. Arabic: drop tashkeel and
 * other combining marks (hamza and madda on alef/waw/yeh fold to the bare letter), tatweel, alef
 * wasla, alef maqsura to yeh, taa marbuta to heh, and the definite article (with و ب ك ف ل) when
 * at least two letters remain. Latin: drop accents, lower-case. Shown text is never changed.
 */
export function normalizeForSearch(text: string): string {
  const folded = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/ـ/g, '')
    .replace(/ٱ/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase();
  return folded.replace(/[\p{L}\p{N}]+/gu, (word) => {
    if (!ARABIC_WORD.test(word)) return word;
    const bare = word.replace(ARABIC_ARTICLE, '');
    return bare.length >= 2 ? bare : word;
  });
}

/** Query words as quoted FTS5 strings joined by OR: input is never parsed as FTS5 syntax. */
function toMatchExpression(query: string): string | null {
  const words = [...new Set(normalizeForSearch(query).match(/[\p{L}\p{N}]+/gu) ?? [])].slice(0, MAX_QUERY_TERMS);
  if (words.length === 0) return null;
  return words.map((w) => `"${w}"`).join(' OR ');
}

function cleanText(text: string): string {
  const t = text.trim();
  if (t.length === 0 || t.length > MEMORY_TEXT_MAX) {
    throw new RangeError(`Memory text must be 1 to ${MEMORY_TEXT_MAX} characters`);
  }
  return t;
}

/** WHERE clause and parameters for "this exact scope". */
function scopeFilter(ref: MemoryScopeRef): [string, string[]] {
  return ref.scope === 'user' ? ["m.scope = 'user'", []] : ["m.scope = 'bot' AND m.bot_id = ?", [ref.botId]];
}

/**
 * Memory facts in the local database, indexed by FTS5 over a folded copy of the text.
 * Input is assumed validated by the IPC schemas; every query is parameterized.
 */
export class MemoryStore {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly db: DatabaseSync,
    options: MemoryStoreOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => randomUUID());
  }

  add(input: MemoryAddInput): MemoryFact {
    const text = cleanText(input.text);
    const source = input.source ?? 'user';
    const runId = input.runId ?? null;
    if ((source === 'extracted') !== (runId !== null)) {
      throw new RangeError('An extracted fact needs its run id; a user-entered fact has none');
    }
    const botId = input.scope === 'bot' ? input.botId : null;
    if (botId !== null && !this.db.prepare('SELECT 1 FROM bot WHERE id = ?').get(botId)) {
      throw new MemoryNotFoundError('bot');
    }
    if (runId !== null && !this.db.prepare('SELECT 1 FROM run WHERE id = ?').get(runId)) {
      throw new MemoryNotFoundError('run');
    }
    const fact: MemoryFact = {
      id: this.newId(),
      scope: input.scope,
      botId,
      text,
      source,
      runId,
      createdAt: this.now().toISOString(),
      supersededBy: null,
    };
    this.insert(fact);
    return fact;
  }

  /**
   * Replace a current fact with new text (an edit). The old fact keeps its text for audit, is
   * linked to the new one, and drops out of list (by default) and retrieve. The new fact keeps
   * the old one's scope and bot.
   */
  supersede(oldId: string, newText: string, options: { source?: MemorySource; runId?: string } = {}): MemoryFact {
    const text = cleanText(newText);
    const old = this.current(oldId);
    if (!old) throw new MemoryNotFoundError('fact');
    const source = options.source ?? 'user';
    const runId = options.runId ?? null;
    if ((source === 'extracted') !== (runId !== null)) {
      throw new RangeError('An extracted fact needs its run id; a user-entered fact has none');
    }
    const fact: MemoryFact = {
      id: this.newId(),
      scope: old.scope,
      botId: old.botId,
      text,
      source,
      runId,
      createdAt: this.now().toISOString(),
      supersededBy: null,
    };
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.insert(fact);
      this.db.prepare('UPDATE memory SET superseded_by = ? WHERE id = ?').run(fact.id, old.id);
      this.db.exec('COMMIT;');
    } catch (error) {
      this.db.exec('ROLLBACK;');
      throw error;
    }
    return fact;
  }

  /**
   * Privacy: hard-delete a fact, its FTS row (by trigger) and every earlier version it
   * superseded, so forgetting never brings an old version back. Later versions stay. Returns
   * false when there was no such fact.
   */
  forget(id: string): boolean {
    const result = this.db
      .prepare(
        `WITH RECURSIVE chain(id) AS (
           SELECT id FROM memory WHERE id = ?
           UNION SELECT m.id FROM memory m JOIN chain c ON m.superseded_by = c.id
         )
         DELETE FROM memory WHERE id IN (SELECT id FROM chain)`,
      )
      .run(id);
    return Number(result.changes) > 0;
  }

  /** One scope's facts, newest first; current ones only unless includeSuperseded. */
  list(ref: MemoryScopeRef & { includeSuperseded?: boolean | undefined }): MemoryFact[] {
    const [where, params] = scopeFilter(ref);
    const current = ref.includeSuperseded ? '' : ' AND m.superseded_by IS NULL';
    const rows = this.db
      .prepare(`SELECT ${COLUMNS} FROM memory m WHERE ${where}${current} ORDER BY m.created_at DESC, m.seq DESC`)
      .all(...params) as unknown as MemoryRow[];
    return rows.map(toFact);
  }

  /**
   * The current facts that best match `query`, best first: bm25 rank, then newest on a tie.
   * Scope 'user' searches the user's facts; scope 'bot' searches the user's facts plus that
   * bot's own, never another bot's. Superseded facts never come back.
   */
  retrieve(query: string, ref: MemoryScopeRef & { limit?: number | undefined }): MemoryFact[] {
    const match = toMatchExpression(query);
    if (match === null) return [];
    const limit = Math.min(Math.max(Math.trunc(ref.limit ?? MEMORY_RETRIEVE_LIMIT), 1), MEMORY_RETRIEVE_MAX);
    const scope =
      ref.scope === 'user' ? "m.scope = 'user'" : "(m.scope = 'user' OR (m.scope = 'bot' AND m.bot_id = ?))";
    const params: (string | number)[] = [match, ...(ref.scope === 'bot' ? [ref.botId] : []), limit];
    const rows = this.db
      .prepare(
        `SELECT ${COLUMNS} FROM memory_fts JOIN memory m ON m.seq = memory_fts.rowid
         WHERE memory_fts MATCH ? AND m.superseded_by IS NULL AND ${scope}
         ORDER BY bm25(memory_fts), m.created_at DESC, m.seq DESC
         LIMIT ?`,
      )
      .all(...params) as unknown as MemoryRow[];
    return rows.map(toFact);
  }

  private current(id: string): MemoryFact | null {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM memory m WHERE m.id = ? AND m.superseded_by IS NULL`)
      .get(id) as MemoryRow | undefined;
    return row ? toFact(row) : null;
  }

  private insert(fact: MemoryFact): void {
    this.db
      .prepare(
        `INSERT INTO memory (id, scope, bot_id, text, search_text, source, source_run_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        fact.id,
        fact.scope,
        fact.botId,
        fact.text,
        normalizeForSearch(fact.text),
        fact.source,
        fact.runId,
        fact.createdAt,
      );
  }
}

export interface MemoryBlock {
  /** The block for the prompt, or '' when no fact fits. */
  text: string;
  /** The facts it holds, in order, for the audit of what a prompt carried. */
  factIds: string[];
  chars: number;
}

const BLOCK_HEADER = 'Known facts (may be out of date):';
const EMPTY_BLOCK: MemoryBlock = Object.freeze({ text: '', factIds: [], chars: 0 }) as MemoryBlock;

/**
 * Render retrieved facts (best first) into a compact block for a prompt, never longer than
 * maxChars (default 1,200). Each fact is one line with its whitespace collapsed, so a fact cannot
 * fake prompt structure. A fact that does not fit is skipped and a smaller later one may still go
 * in. Not wired into prompts yet: P2-B4's context budgeter does that.
 */
export function renderMemoryBlock(
  facts: readonly Pick<MemoryFact, 'id' | 'text'>[],
  options: { maxChars?: number } = {},
): MemoryBlock {
  const max = options.maxChars ?? MEMORY_BLOCK_MAX_CHARS;
  let text = BLOCK_HEADER;
  const factIds: string[] = [];
  for (const fact of facts) {
    const line = `\n- ${fact.text.replace(/\s+/gu, ' ').trim()}`;
    if (text.length + line.length > max) continue;
    text += line;
    factIds.push(fact.id);
  }
  if (factIds.length === 0) return { ...EMPTY_BLOCK, factIds: [] };
  return { text, factIds, chars: text.length };
}
