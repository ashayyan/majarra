import type { Skill, SkillStore } from './skill-store.js';

/**
 * The skill curator (P8-B4, ROADMAP R4 point 7; the idea from Hermes Agent's curator, R3). A
 * skill nobody used for 14 days is stale; after 30 days the curator suggests moving it to the
 * archive. It only suggests: the skill moves when the person presses Keep on the suggestion, and
 * comes back from the archive whenever they want. It never deletes, never merges skills, and
 * never touches a skill's steps or what the bot may do.
 *
 * Deterministic and cheap (no model call), so it is worked out each time the suggestions are
 * read rather than on a timer. A skill a routine names is never suggested (Hermes skips skills
 * its cron jobs use).
 */

export const SKILL_STALE_DAYS = 14;
export const SKILL_ARCHIVE_DAYS = 30;
const DAY_MS = 86_400_000;

export type SkillIdle = 'active' | 'stale' | 'due';

type Dated = Pick<Skill, 'lastUsed' | 'savedAt' | 'keptAt'>;

/** The last time the skill was used, saved, or kept by the person (ISO). */
export function skillIdleSince(skill: Dated): string {
  let latest = Number.NEGATIVE_INFINITY;
  for (const at of [skill.lastUsed, skill.savedAt, skill.keptAt]) {
    const t = at === null ? NaN : Date.parse(at);
    if (Number.isFinite(t) && t > latest) latest = t;
  }
  // savedAt is always a valid time from the store; this only guards a hand-made object.
  return Number.isFinite(latest) ? new Date(latest).toISOString() : skill.savedAt;
}

/** Active, stale (14 days unused) or due for the archive (30 days unused). */
export function skillIdle(skill: Dated, now: Date): SkillIdle {
  const since = Date.parse(skillIdleSince(skill));
  if (!Number.isFinite(since)) return 'active';
  const days = (now.getTime() - since) / DAY_MS;
  if (days >= SKILL_ARCHIVE_DAYS) return 'due';
  if (days >= SKILL_STALE_DAYS) return 'stale';
  return 'active';
}

export interface SkillCuratorOptions {
  readonly store: SkillStore;
  /** The bots whose own skills are looked at (shared skills always are). */
  readonly bots: () => readonly string[];
  /** A skill something still depends on, such as a routine that names it: never suggested. */
  readonly inUse?: (skill: Skill) => boolean;
  readonly now?: () => Date;
}

export class SkillCurator {
  readonly #store: SkillStore;
  readonly #bots: () => readonly string[];
  readonly #inUse: (skill: Skill) => boolean;
  readonly #now: () => Date;

  constructor(options: SkillCuratorOptions) {
    this.#store = options.store;
    this.#bots = options.bots;
    this.#inUse = options.inUse ?? (() => false);
    this.#now = options.now ?? (() => new Date());
  }

  /** Every live skill: shared first, then each bot's own, by name. A bad bot id is skipped. */
  #all(): Skill[] {
    const out = this.#store.list(null);
    let bots: readonly string[];
    try {
      bots = this.#bots();
    } catch {
      bots = [];
    }
    for (const botId of bots) {
      try {
        out.push(...this.#store.list(botId).filter((s) => s.botId === botId));
      } catch {
        // A bot id the store refuses has no skills of its own.
      }
    }
    return out;
  }

  #with(idle: SkillIdle): Skill[] {
    const now = this.#now();
    return this.#all().filter((s) => skillIdle(s, now) === idle && !this.#safeInUse(s));
  }

  #safeInUse(skill: Skill): boolean {
    try {
      return this.#inUse(skill);
    } catch {
      // When we cannot tell, the skill stays where it is.
      return true;
    }
  }

  /** Skills the curator suggests moving to the archive: unused for 30 days. */
  suggestions(): Skill[] {
    return this.#with('due');
  }

  /** Skills unused for 14 days, not yet due. */
  stale(): Skill[] {
    return this.#with('stale');
  }

  /** How idle one skill is now. */
  idle(skill: Dated): SkillIdle {
    return skillIdle(skill, this.#now());
  }
}
