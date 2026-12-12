import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  MAX_BOTS,
  botCreateSchema,
  botFallbacksSchema,
  fallbackRepeatsMain,
  isApiEngine,
  lightModelProblem,
  botPatchSchema,
  type ApprovalLevel,
  type Bot,
  type BotAvatar,
  type BotCreateInput,
  type BotFallback,
  type BotEngine,
  type BotPatch,
  type BotTone,
} from '@majarra/shared';
import { checkEngineUse } from '../engines/engine-policy.js';

export type BotStoreErrorCode = 'BOT_INVALID' | 'BOT_LIMIT' | 'BOT_NAME_TAKEN' | 'BOT_NOT_FOUND';

/** P3-B9: a bot's engine must be one the app may run, with a model that engine allows. */
function assertEngineUse(bot: Pick<Bot, 'engine' | 'model' | 'fallbacks' | 'lightModel'>): void {
  if (checkEngineUse(bot.engine, { model: bot.model }) !== null) throw new BotStoreError('BOT_INVALID');
  // P3-B7: each backup follows the same rule, and none repeats the bot's own engine and model.
  for (const f of bot.fallbacks) if (checkEngineUse(f.engine, { model: f.model }) !== null) throw new BotStoreError('BOT_INVALID');
  if (fallbackRepeatsMain(bot, bot.fallbacks)) throw new BotStoreError('BOT_INVALID');
  // P3-B7 / P9-B8: a light model only on an API engine (a subscription CLI is never rerouted), one that engine allows.
  if (lightModelProblem(bot) !== null) throw new BotStoreError('BOT_INVALID');
  if (bot.lightModel !== null && checkEngineUse(bot.engine, { model: bot.lightModel }) !== null) throw new BotStoreError('BOT_INVALID');
}

/** A stored backup list; one that no longer parses (an engine since removed) reads as none. */
export function readFallbacks(raw: string | null | undefined): BotFallback[] {
  if (raw == null) return [];
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return [];
  }
  const parsed = botFallbacksSchema.safeParse(value);
  return parsed.success ? parsed.data : [];
}

/** Carries a code only: never the name or prompt that was refused. */
export class BotStoreError extends Error {
  override readonly name = 'BotStoreError';
  constructor(readonly code: BotStoreErrorCode) {
    super(`Bot store refused the request: ${code}`);
  }
}

export interface BotStoreOptions {
  now?: () => Date;
  newId?: () => string;
}

/**
 * What a turn on a bot's thread runs with (P2-B1): fed to the orchestrator's threadConfigFor.
 * instructions and model are left out when the bot has none, so the engine's defaults apply.
 */
export interface ThreadBotConfig {
  readonly botId: string;
  readonly instructions?: string;
  readonly model?: string;
  /** The bot's engine (BOT_ENGINES id); the orchestrator sends it with each turn (D26). */
  readonly engine?: string;
  /** P3-B7: backups tried in order when the engine fails before answering; absent or empty: none. */
  readonly fallbacks?: readonly BotFallback[];
  /** P3-B7 / P9-B8: an API engine's model for short messages and a nearly spent budget; absent: none. */
  readonly lightModel?: string;
  /** P3-B12: when its plan is known to be out of room, a backup with room takes the turn at once; absent: off. */
  readonly skipFullPlan?: true;
  /** Read by the orchestrator at each run start; the PolicyEngine applies it (P2-B8). */
  readonly approvalLevel: ApprovalLevel;
}

interface BotRow {
  id: string;
  name: string;
  avatar: string;
  role_prompt: string;
  description: string;
  engine: string;
  model: string | null;
  fallbacks: string;
  light_model: string | null;
  skip_full_plan: number;
  approval_level: string;
  budget_daily: number | null;
  tone: string | null;
  created_at: string;
  updated_at: string;
}

const COLUMNS =
  'id, name, avatar, role_prompt, description, engine, model, fallbacks, light_model, skip_full_plan, approval_level, budget_daily, tone, created_at, updated_at';

const toBot = (r: BotRow): Bot => ({
  id: r.id,
  name: r.name,
  avatar: r.avatar as BotAvatar,
  rolePrompt: r.role_prompt,
  description: r.description,
  engine: r.engine as BotEngine,
  model: r.model,
  fallbacks: readFallbacks(r.fallbacks),
  lightModel: r.light_model,
  skipFullPlan: r.skip_full_plan === 1,
  approvalLevel: r.approval_level as ApprovalLevel,
  budgetDaily: r.budget_daily,
  tone: r.tone as BotTone | null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/**
 * P12-B12: what a bot's turns run with: its role prompt, then, when it has one, its description of
 * itself, so "who are you?" is answered from the person's words. Undefined when both are empty.
 */
export function botInstructions(rolePrompt: string, description: string): string | undefined {
  const about = description.trim();
  const self =
    about === ''
      ? ''
      : `About you, as the person who set you up describes you: "${about}". When someone asks who you are or what you do, answer from this description, in their language.`;
  const parts = [rolePrompt, self].filter((p) => p !== '');
  return parts.length === 0 ? undefined : parts.join('\n\n');
}

/** How names are compared: same letters in any Unicode form and any case are one name. */
export function botNameKey(name: string): string {
  return name.trim().normalize('NFC').toLowerCase();
}

let savepoints = 0;

/**
 * Run fn in a savepoint: alone it is its own transaction, inside a caller's transaction it nests
 * (the starter team creates three bots and a room as one unit).
 */
export function inSavepoint<T>(db: DatabaseSync, fn: () => T): T {
  savepoints += 1;
  const name = `sp_${savepoints}`;
  db.exec(`SAVEPOINT ${name};`);
  try {
    const result = fn();
    db.exec(`RELEASE ${name};`);
    return result;
  } catch (error) {
    db.exec(`ROLLBACK TO ${name};`);
    db.exec(`RELEASE ${name};`);
    throw error;
  }
}

const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Error && /UNIQUE constraint failed: bot\.name_key/.test(error.message);

/**
 * Bots in the local database (P2-B1). Every input is checked again with the shared zod schemas,
 * so the starter team and IPC go through the same rules. A deleted bot with history (threads or
 * runs) is archived: its row stays, hidden from list and get, its name and slot are freed, it
 * leaves its rooms and its jobs stop. A bot without history is removed.
 */
export class BotStore {
  private readonly now: () => Date;
  private readonly newId: () => string;

  constructor(
    private readonly db: DatabaseSync,
    options: BotStoreOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.newId = options.newId ?? (() => randomUUID());
  }

  /** Live bots, oldest first. */
  list(): Bot[] {
    const rows = this.db
      .prepare(`SELECT ${COLUMNS} FROM bot WHERE archived_at IS NULL ORDER BY created_at, rowid`)
      .all() as unknown as BotRow[];
    return rows.map(toBot);
  }

  /** A live bot, or null (unknown or archived). */
  get(id: string): Bot | null {
    const row = this.db
      .prepare(`SELECT ${COLUMNS} FROM bot WHERE id = ? AND archived_at IS NULL`)
      .get(id) as unknown as BotRow | undefined;
    return row ? toBot(row) : null;
  }

  /** Throws BotStoreError: BOT_INVALID, BOT_LIMIT (MAX_BOTS live bots already) or BOT_NAME_TAKEN. */
  create(input: BotCreateInput): Bot {
    const parsed = botCreateSchema.safeParse(input);
    if (!parsed.success) throw new BotStoreError('BOT_INVALID');
    const v = parsed.data;
    const at = this.now().toISOString();
    const bot: Bot = {
      id: this.newId(),
      name: v.name,
      avatar: v.avatar,
      rolePrompt: v.rolePrompt ?? '',
      description: v.description ?? '',
      engine: v.engine ?? 'claude',
      model: v.model ?? null,
      fallbacks: v.fallbacks ?? [],
      lightModel: v.lightModel ?? null,
      skipFullPlan: v.skipFullPlan ?? false,
      approvalLevel: v.approvalLevel ?? 'ask_risky',
      budgetDaily: v.budgetDaily ?? null,
      tone: v.tone ?? null,
      createdAt: at,
      updatedAt: at,
    };
    assertEngineUse(bot);
    return inSavepoint(this.db, () => {
      const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM bot WHERE archived_at IS NULL').get() as { n: number };
      if (n >= MAX_BOTS) throw new BotStoreError('BOT_LIMIT');
      this.#assertNameFree(bot.name, null);
      try {
        this.db
          .prepare(
            `INSERT INTO bot (id, name, name_key, avatar, role_prompt, description, engine, model, fallbacks, light_model,
               skip_full_plan, approval_level, budget_daily, tone, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            bot.id,
            bot.name,
            botNameKey(bot.name),
            bot.avatar,
            bot.rolePrompt,
            bot.description,
            bot.engine,
            bot.model,
            JSON.stringify(bot.fallbacks),
            bot.lightModel,
            bot.skipFullPlan ? 1 : 0,
            bot.approvalLevel,
            bot.budgetDaily,
            bot.tone,
            bot.createdAt,
            bot.updatedAt,
          );
      } catch (error) {
        if (isUniqueViolation(error)) throw new BotStoreError('BOT_NAME_TAKEN');
        throw error;
      }
      return bot;
    });
  }

  /** Change the given fields. Throws BotStoreError: BOT_INVALID, BOT_NOT_FOUND or BOT_NAME_TAKEN. */
  update(id: string, patch: BotPatch): Bot {
    const parsed = botPatchSchema.safeParse(patch);
    if (!parsed.success) throw new BotStoreError('BOT_INVALID');
    const p = parsed.data;
    return inSavepoint(this.db, () => {
      const current = this.get(id);
      if (!current) throw new BotStoreError('BOT_NOT_FOUND');
      const next: Bot = {
        ...current,
        ...(p.name !== undefined && { name: p.name }),
        ...(p.avatar !== undefined && { avatar: p.avatar }),
        ...(p.rolePrompt !== undefined && { rolePrompt: p.rolePrompt }),
        ...(p.description !== undefined && { description: p.description }),
        ...(p.engine !== undefined && { engine: p.engine }),
        ...(p.model !== undefined && { model: p.model }),
        ...(p.fallbacks !== undefined && { fallbacks: p.fallbacks }),
        ...(p.lightModel !== undefined && { lightModel: p.lightModel }),
        // A move to a subscription CLI drops the light model, which only an API engine may use.
        ...(p.engine !== undefined && p.lightModel === undefined && !isApiEngine(p.engine) && { lightModel: null }),
        ...(p.skipFullPlan !== undefined && { skipFullPlan: p.skipFullPlan }),
        ...(p.approvalLevel !== undefined && { approvalLevel: p.approvalLevel }),
        ...(p.budgetDaily !== undefined && { budgetDaily: p.budgetDaily }),
        ...(p.tone !== undefined && { tone: p.tone }),
        updatedAt: this.now().toISOString(),
      };
      if (p.engine !== undefined || p.model !== undefined || p.fallbacks !== undefined || p.lightModel !== undefined) assertEngineUse(next);
      if (p.name !== undefined) this.#assertNameFree(next.name, id);
      try {
        this.db
          .prepare(
            `UPDATE bot SET name = ?, name_key = ?, avatar = ?, role_prompt = ?, description = ?, engine = ?, model = ?,
               fallbacks = ?, light_model = ?, skip_full_plan = ?, approval_level = ?, budget_daily = ?, tone = ?, updated_at = ?
             WHERE id = ? AND archived_at IS NULL`,
          )
          .run(
            next.name,
            botNameKey(next.name),
            next.avatar,
            next.rolePrompt,
            next.description,
            next.engine,
            next.model,
            JSON.stringify(next.fallbacks),
            next.lightModel,
            next.skipFullPlan ? 1 : 0,
            next.approvalLevel,
            next.budgetDaily,
            next.tone,
            next.updatedAt,
            id,
          );
      } catch (error) {
        if (isUniqueViolation(error)) throw new BotStoreError('BOT_NAME_TAKEN');
        throw error;
      }
      return next;
    });
  }

  /**
   * Delete a live bot. With history (a thread or a run names it) it is archived and
   * `{ archived: true }` comes back; without, its row is removed. Throws BOT_NOT_FOUND.
   */
  delete(id: string): { archived: boolean } {
    return inSavepoint(this.db, () => {
      if (!this.get(id)) throw new BotStoreError('BOT_NOT_FOUND');
      // A message, usage row or memory of the bot always comes with a run or thread of it.
      const history =
        this.db.prepare('SELECT 1 FROM thread WHERE bot_id = ? LIMIT 1').get(id) !== undefined ||
        this.db.prepare('SELECT 1 FROM run WHERE bot_id = ? LIMIT 1').get(id) !== undefined;
      // Its rooms' lead moves to their first member (P2-B2); membership goes below or by cascade.
      this.db.prepare('UPDATE room SET lead_bot_id = NULL WHERE lead_bot_id = ?').run(id);
      if (!history) {
        this.db.prepare('DELETE FROM bot WHERE id = ?').run(id);
        return { archived: false };
      }
      const at = this.now().toISOString();
      this.db.prepare('UPDATE bot SET archived_at = ?, updated_at = ? WHERE id = ?').run(at, at, id);
      this.db.prepare('DELETE FROM room_member WHERE bot_id = ?').run(id);
      // P11-B10: an archived bot keeps no control of the PC.
      this.db.prepare('DELETE FROM bot_pc_app WHERE bot_id = ?').run(id);
      this.db.prepare('UPDATE job SET enabled = 0, updated_at = ? WHERE bot_id = ? AND enabled = 1').run(at, id);
      return { archived: true };
    });
  }

  /** The bot config a thread's turns run with; undefined for a plain thread or an archived bot. */
  threadConfig(threadId: string): ThreadBotConfig | undefined {
    const row = this.db
      .prepare(
        `SELECT b.id AS id, b.role_prompt AS role_prompt, b.description AS description, b.model AS model, b.engine AS engine,
           b.fallbacks AS fallbacks, b.light_model AS light_model, b.skip_full_plan AS skip_full_plan, b.approval_level AS approval_level
         FROM thread t JOIN bot b ON b.id = t.bot_id
         WHERE t.id = ? AND b.archived_at IS NULL`,
      )
      .get(threadId) as Pick<BotRow, 'id' | 'role_prompt' | 'description' | 'model' | 'engine' | 'fallbacks' | 'light_model' | 'skip_full_plan' | 'approval_level'> | undefined;
    if (!row) return undefined;
    const instructions = botInstructions(row.role_prompt, row.description);
    const fallbacks = readFallbacks(row.fallbacks);
    return {
      botId: row.id,
      ...(instructions !== undefined && { instructions }),
      ...(row.model !== null && { model: row.model }),
      engine: row.engine,
      ...(fallbacks.length > 0 && { fallbacks }),
      ...(row.light_model !== null && { lightModel: row.light_model }),
      ...(row.skip_full_plan === 1 && { skipFullPlan: true as const }),
      approvalLevel: row.approval_level as ApprovalLevel,
    };
  }

  /** True when a live bot has this id. */
  isLive(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM bot WHERE id = ? AND archived_at IS NULL').get(id) !== undefined;
  }

  #assertNameFree(name: string, exceptId: string | null): void {
    const taken = this.db
      .prepare('SELECT 1 FROM bot WHERE name_key = ? AND archived_at IS NULL AND id IS NOT ? LIMIT 1')
      .get(botNameKey(name), exceptId);
    if (taken !== undefined) throw new BotStoreError('BOT_NAME_TAKEN');
  }
}
