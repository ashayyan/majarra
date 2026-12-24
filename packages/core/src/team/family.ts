import type { DatabaseSync, StatementSync } from 'node:sqlite';

/**
 * The chat family: the chats that work for a chat. A helper has a row in `delegate_task`, a
 * team's role in `model_team_role_run` (its team run belongs to a chat) and a chat another bot was
 * handed the task in has one in `bot_handoff`. This is the only walk over those rows: God mode's
 * cover, delete, spend and approvals all ask here. Every walk ends after FAMILY_STEPS_MAX levels
 * and never visits a chat twice, so a bad row cannot make it loop.
 */

export const FAMILY_STEPS_MAX = 20;

export type FamilyKind = 'role' | 'helper' | 'handoff';

export interface FamilyMember {
  readonly threadId: string;
  readonly kind: FamilyKind;
  /** The team role this chat is, or works for; null when it works for none. */
  readonly roleLabel: string | null;
}

const HELPER_PARENT_SQL = 'SELECT parent_thread_id AS id FROM delegate_task WHERE child_thread_id = ?';
const ROLE_PARENT_SQL = `SELECT DISTINCT r.thread_id AS id FROM model_team_role_run m JOIN model_team_run r ON r.id = m.team_run_id
  WHERE m.thread_id = ? AND r.thread_id IS NOT NULL`;
const HANDOFF_PARENT_SQL = 'SELECT from_thread_id AS id FROM bot_handoff WHERE to_thread_id = ?';
const HELPERS_SQL = 'SELECT child_thread_id AS id FROM delegate_task WHERE parent_thread_id = ? ORDER BY created_at, rowid';
const HELPERS_SINCE_SQL = 'SELECT child_thread_id AS id FROM delegate_task WHERE parent_thread_id = ? AND created_at >= ? ORDER BY created_at, rowid';
/** The newest team run first, so a role chat used again has the name it has now. */
const ROLES_SQL = `SELECT m.thread_id AS id, m.role_json AS role FROM model_team_run r JOIN model_team_role_run m ON m.team_run_id = r.id
  WHERE r.thread_id = ? ORDER BY r.started_at DESC, r.rowid DESC, m.position`;
const HANDOFFS_SQL = 'SELECT to_thread_id AS id FROM bot_handoff WHERE from_thread_id = ? ORDER BY created_at, rowid';

const ROLE_SQL = 'SELECT 1 FROM model_team_role_run WHERE thread_id = ? LIMIT 1';

/** Every query of the family, for the index test. */
export const FAMILY_SQL: readonly string[] = [HELPER_PARENT_SQL, ROLE_PARENT_SQL, HANDOFF_PARENT_SQL, HELPERS_SQL, HELPERS_SINCE_SQL, ROLES_SQL, HANDOFFS_SQL, ROLE_SQL];

function labelOf(roleJson: string): string | null {
  try {
    const { label } = JSON.parse(roleJson) as { label?: unknown };
    return typeof label === 'string' && label.trim() !== '' ? label.trim() : null;
  } catch {
    return null;
  }
}

export class ChatFamily {
  readonly #helperParent: StatementSync;
  readonly #roleParent: StatementSync;
  readonly #handoffParent: StatementSync;
  readonly #helpers: StatementSync;
  readonly #helpersSince: StatementSync;
  readonly #roles: StatementSync;
  readonly #handoffs: StatementSync;
  readonly #role: StatementSync;

  constructor(db: DatabaseSync) {
    this.#helperParent = db.prepare(HELPER_PARENT_SQL);
    this.#roleParent = db.prepare(ROLE_PARENT_SQL);
    this.#handoffParent = db.prepare(HANDOFF_PARENT_SQL);
    this.#helpers = db.prepare(HELPERS_SQL);
    this.#helpersSince = db.prepare(HELPERS_SINCE_SQL);
    this.#roles = db.prepare(ROLES_SQL);
    this.#handoffs = db.prepare(HANDOFFS_SQL);
    this.#role = db.prepare(ROLE_SQL);
  }

  /** The chat the person opened: a helper's or a role's asking chat, and that chat's, up to the top. */
  topChat(threadId: string): string {
    return this.#climb(threadId, (id) => this.#one(this.#helperParent, id) ?? this.#one(this.#roleParent, id)).at(-1) ?? threadId;
  }

  /** True for a chat that works for no other: no helper's, and no role's of a team that a chat started. */
  isTop(threadId: string): boolean {
    return this.topChat(threadId) === threadId;
  }

  /** True for a team role's chat, also when the team was started from no chat and it is its own top. */
  isRole(threadId: string): boolean {
    return this.#role.get(threadId) !== undefined;
  }

  /** 0 for a chat nobody delegated to, 1 for a helper's, 2 for a helper's helper's. */
  helperDepth(threadId: string): number {
    return this.#climb(threadId, (id) => this.#one(this.#helperParent, id)).length;
  }

  /** Every chat this one works for, over helpers, roles and handoffs, nearest first. */
  parentsOf(threadId: string): string[] {
    const seen = new Set([threadId]);
    let level = [threadId];
    for (let step = 0; step < FAMILY_STEPS_MAX && level.length > 0; step++) {
      const next: string[] = [];
      for (const id of level) {
        for (const parent of [...this.#all(this.#helperParent, id), ...this.#all(this.#roleParent, id), ...this.#all(this.#handoffParent, id)]) {
          if (seen.has(parent)) continue;
          seen.add(parent);
          next.push(parent);
        }
      }
      level = next;
    }
    seen.delete(threadId);
    return [...seen];
  }

  /**
   * Every chat that works for this one, all levels, nearest first. Without handoffs, a chat the
   * task was handed to stays out with everything under it: it is the person's own chat with that bot.
   */
  descendants(threadId: string, options: { readonly handoffs?: boolean } = {}): FamilyMember[] {
    const seen = new Set([threadId]);
    const found: FamilyMember[] = [];
    let level: { id: string; roleLabel: string | null }[] = [{ id: threadId, roleLabel: null }];
    for (let step = 0; step < FAMILY_STEPS_MAX && level.length > 0; step++) {
      const next: typeof level = [];
      const add = (id: string, kind: FamilyKind, roleLabel: string | null): void => {
        if (seen.has(id)) return;
        seen.add(id);
        found.push({ threadId: id, kind, roleLabel });
        next.push({ id, roleLabel });
      };
      for (const { id, roleLabel } of level) {
        for (const r of this.#roles.all(id) as { id: string; role: string }[]) add(r.id, 'role', labelOf(r.role));
        for (const child of this.#all(this.#helpers, id)) add(child, 'helper', roleLabel);
        if (options.handoffs !== false) for (const child of this.#all(this.#handoffs, id)) add(child, 'handoff', roleLabel);
      }
      level = next;
    }
    return found;
  }

  /**
   * The helpers under these chats that started since a time, all levels, nearest first, each with
   * the role its chat works for. Unlike `descendants` it reads no team run, so it costs the same in
   * a chat with a long past.
   */
  helpersUnder(chats: readonly Pick<FamilyMember, 'threadId' | 'roleLabel'>[], since: string): FamilyMember[] {
    const seen = new Set(chats.map((c) => c.threadId));
    const found: FamilyMember[] = [];
    let level = chats;
    for (let step = 0; step < FAMILY_STEPS_MAX && level.length > 0; step++) {
      const next: FamilyMember[] = [];
      for (const { threadId, roleLabel } of level) {
        for (const { id } of this.#helpersSince.all(threadId, since) as { id: string }[]) {
          if (seen.has(id)) continue;
          seen.add(id);
          next.push({ threadId: id, kind: 'helper', roleLabel });
        }
      }
      found.push(...next);
      level = next;
    }
    return found;
  }

  /** True for the chat itself and for every chat that works for it. Never upwards. */
  covers(topThreadId: string, threadId: string): boolean {
    return topThreadId === threadId || this.parentsOf(threadId).includes(topThreadId);
  }

  #climb(threadId: string, up: (id: string) => string | undefined): string[] {
    const chain: string[] = [];
    let at = threadId;
    while (chain.length < FAMILY_STEPS_MAX) {
      const parent = up(at);
      if (parent === undefined || parent === threadId || chain.includes(parent)) break;
      chain.push(parent);
      at = parent;
    }
    return chain;
  }

  #one(statement: StatementSync, id: string): string | undefined {
    return (statement.get(id) as { id: string } | undefined)?.id;
  }

  #all(statement: StatementSync, id: string): string[] {
    return (statement.all(id) as { id: string }[]).map((r) => r.id);
  }
}
