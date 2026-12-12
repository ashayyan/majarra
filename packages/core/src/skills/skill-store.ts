import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { findPrivateData } from '../policy/public-check.js';

/**
 * The skill store (P8-B3, first part; ROADMAP R4). A skill is a folder with a `SKILL.md`: an
 * agentskills.io frontmatter (`name`, `description`) plus our own fields (`origin`, `version`,
 * `uses`, `last_used`, `created_from_run`), then the steps as plain text. Skills are shared
 * (`<root>/shared/<name>`) or one bot's (`<root>/bots/<botId>/<name>`); a bot's own skill wins
 * over a shared one of the same name.
 *
 * Safety (R4): S1, a skill never carries permissions: any other frontmatter key (`allowed-tools`,
 * an approval level, a budget, connector scopes, anything) is dropped when the file is read and
 * reported. S3, no secrets: a skill with a key, token, card or bank number is refused. S4, the
 * last version is kept beside the file on every change.
 */

export const SKILL_FILE = 'SKILL.md';
export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1024;
export const SKILL_BODY_MAX = 20_000;
/** How many skills one bot may have, its own and shared together. */
export const SKILLS_MAX = 200;

const NAME = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
const BOT_ID = /^[A-Za-z0-9_-]{1,80}$/;
const OUR_KEYS = new Set(['name', 'description', 'origin', 'version', 'uses', 'last_used', 'created_from_run']);

export type SkillOrigin = 'user' | 'learned' | 'imported';
const ORIGINS: ReadonlySet<string> = new Set<SkillOrigin>(['user', 'learned', 'imported']);

export interface SkillMeta {
  readonly name: string;
  readonly description: string;
  readonly origin: SkillOrigin;
  readonly version: number;
  readonly uses: number;
  readonly lastUsed: string | null;
  readonly createdFromRun: string | null;
  /** The bot it belongs to, or null for a shared skill. */
  readonly botId: string | null;
}

export interface Skill extends SkillMeta {
  readonly body: string;
}

/** Carries a code; its message is for logs and tests, the app words each code itself. */
export class SkillError extends Error {
  override readonly name = 'SkillError';
  constructor(readonly code: SkillProblemCode) {
    super(SKILL_PROBLEM_TEXT[code]);
  }
}

export interface ParsedSkill {
  readonly fields: Readonly<Record<string, string>>;
  readonly body: string;
  /** Frontmatter keys that were dropped (S1). */
  readonly stripped: readonly string[];
}

/** Read a `SKILL.md`: our keys only, as strings. Null when it has no frontmatter. */
export function parseSkillFile(text: string): ParsedSkill | null {
  const normal = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normal.startsWith('---\n')) return null;
  const end = normal.indexOf('\n---', 4);
  if (end === -1) return null;
  const head = normal.slice(4, end);
  const afterFence = normal.indexOf('\n', end + 4);
  const body = afterFence === -1 ? '' : normal.slice(afterFence + 1).replace(/^\n+/, '').trimEnd();
  const fields: Record<string, string> = {};
  const stripped: string[] = [];
  for (const line of head.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    // An indented line or a list item belongs to the key above it: dropped with it if not ours.
    if (/^\s/.test(line) || line.startsWith('-')) continue;
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const raw = line.slice(colon + 1).trim();
    if (!OUR_KEYS.has(key) || raw.startsWith('[') || raw.startsWith('{') || raw === '') {
      if (!stripped.includes(key)) stripped.push(key);
      continue;
    }
    fields[key] = unquote(raw);
  }
  return { fields, body, stripped };
}

function unquote(raw: string): string {
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    try {
      const value = JSON.parse(raw) as unknown;
      return typeof value === 'string' ? value : raw;
    } catch {
      return raw.slice(1, -1);
    }
  }
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) return raw.slice(1, -1).replace(/''/g, "'");
  return raw;
}

/** Write a skill back as a `SKILL.md`. Strings are JSON-quoted, which YAML reads the same. */
export function renderSkillFile(skill: Skill): string {
  const lines = [
    '---',
    `name: ${skill.name}`,
    `description: ${JSON.stringify(skill.description)}`,
    `origin: ${skill.origin}`,
    `version: ${String(skill.version)}`,
    `uses: ${String(skill.uses)}`,
    ...(skill.lastUsed === null ? [] : [`last_used: ${JSON.stringify(skill.lastUsed)}`]),
    ...(skill.createdFromRun === null ? [] : [`created_from_run: ${JSON.stringify(skill.createdFromRun)}`]),
    '---',
    '',
    skill.body.trimEnd(),
    '',
  ];
  return lines.join('\n');
}

const count = (raw: string | undefined, fallback: number): number => {
  const n = raw === undefined ? NaN : Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
};

export const SKILL_PROBLEM_CODES = ['name', 'description', 'steps', 'too_long', 'secret', 'too_many', 'bot'] as const;
export type SkillProblemCode = (typeof SKILL_PROBLEM_CODES)[number];

const SKILL_PROBLEM_TEXT: Readonly<Record<SkillProblemCode, string>> = {
  name: 'The name must be small letters, numbers and dashes, up to 64.',
  description: 'A skill needs a description.',
  steps: 'A skill needs its steps.',
  too_long: 'The description or the steps are too long.',
  secret: 'A skill cannot hold a key, token, card or bank number. Keep those in the vault.',
  too_many: 'There are too many skills already.',
  bot: 'That is not a bot.',
};

/** Why a skill may not be kept, or null when it may. */
export function skillProblem(skill: Pick<Skill, 'name' | 'description' | 'body'>): SkillProblemCode | null {
  if (!NAME.test(skill.name)) return 'name';
  const description = skill.description.trim();
  if (description === '') return 'description';
  if (skill.body.trim() === '') return 'steps';
  if (description.length > SKILL_DESCRIPTION_MAX || skill.body.length > SKILL_BODY_MAX) return 'too_long';
  const found = findPrivateData(`${skill.name}\n${description}\n${skill.body}`);
  if (found.includes('secret') || found.includes('card') || found.includes('iban')) return 'secret';
  return null;
}

export interface SkillStoreOptions {
  readonly root: string;
  /** Told when a file carried keys that were dropped (S1): the skill's name and the keys. */
  readonly onStrip?: (name: string, keys: readonly string[]) => void;
  readonly now?: () => Date;
}

export class SkillStore {
  readonly #root: string;
  readonly #onStrip: (name: string, keys: readonly string[]) => void;
  readonly #now: () => Date;

  constructor(options: SkillStoreOptions) {
    this.#root = options.root;
    this.#onStrip = options.onStrip ?? (() => {});
    this.#now = options.now ?? (() => new Date());
  }

  #dir(botId: string | null): string {
    if (botId === null) return path.join(this.#root, 'shared');
    if (!BOT_ID.test(botId)) throw new SkillError('bot');
    return path.join(this.#root, 'bots', botId);
  }

  #readOne(dir: string, name: string, botId: string | null): Skill | null {
    let text: string;
    try {
      text = readFileSync(path.join(dir, name, SKILL_FILE), 'utf8');
    } catch {
      return null;
    }
    const parsed = parseSkillFile(text);
    if (parsed === null) return null;
    if (parsed.stripped.length > 0) this.#onStrip(name, parsed.stripped);
    const { fields } = parsed;
    // The folder names the skill; a file that says otherwise is not read as another one.
    if (fields['name'] !== undefined && fields['name'] !== name) return null;
    const origin = fields['origin'] !== undefined && ORIGINS.has(fields['origin']) ? (fields['origin'] as SkillOrigin) : 'imported';
    const skill: Skill = {
      name,
      description: (fields['description'] ?? '').trim(),
      origin,
      version: Math.max(1, count(fields['version'], 1)),
      uses: count(fields['uses'], 0),
      lastUsed: fields['last_used'] ?? null,
      createdFromRun: fields['created_from_run'] ?? null,
      botId,
      body: parsed.body,
    };
    return skillProblem(skill) === null ? skill : null;
  }

  #names(dir: string): string[] {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && NAME.test(e.name))
        .map((e) => e.name)
        .sort();
    } catch {
      return [];
    }
  }

  /** A bot's skills (its own, then shared ones it does not override), or only shared with null. */
  list(botId: string | null): Skill[] {
    const out = new Map<string, Skill>();
    if (botId !== null) {
      const own = this.#dir(botId);
      for (const name of this.#names(own)) {
        const skill = this.#readOne(own, name, botId);
        if (skill !== null) out.set(name, skill);
      }
    }
    const shared = this.#dir(null);
    for (const name of this.#names(shared)) {
      if (out.has(name)) continue;
      const skill = this.#readOne(shared, name, null);
      if (skill !== null) out.set(name, skill);
    }
    return [...out.values()].slice(0, SKILLS_MAX);
  }

  /** One skill as a bot sees it: its own first, then shared. */
  read(name: string, botId: string | null): Skill | null {
    if (!NAME.test(name)) return null;
    if (botId !== null) {
      const own = this.#readOne(this.#dir(botId), name, botId);
      if (own !== null) return own;
    }
    return this.#readOne(this.#dir(null), name, null);
  }

  /**
   * Keep a skill the person wrote or approved. A new name starts at version 1; an existing one
   * moves up a version and the old file is kept beside it as `SKILL.v<N>.md` (S4).
   */
  save(input: {
    readonly name: string;
    readonly description: string;
    readonly body: string;
    readonly botId: string | null;
    readonly origin?: SkillOrigin;
    readonly createdFromRun?: string | null;
  }): Skill {
    const problem = skillProblem(input);
    if (problem !== null) throw new SkillError(problem);
    const dir = path.join(this.#dir(input.botId), input.name);
    const before = this.#readOne(this.#dir(input.botId), input.name, input.botId);
    if (before === null && this.list(input.botId).length >= SKILLS_MAX) throw new SkillError('too_many');
    const skill: Skill = {
      name: input.name,
      description: input.description.trim(),
      origin: input.origin ?? before?.origin ?? 'user',
      version: before === null ? 1 : before.version + 1,
      uses: before?.uses ?? 0,
      lastUsed: before?.lastUsed ?? null,
      createdFromRun: input.createdFromRun ?? before?.createdFromRun ?? null,
      botId: input.botId,
      body: input.body,
    };
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, SKILL_FILE);
    if (before !== null) writeFileSync(path.join(dir, `SKILL.v${String(before.version)}.md`), renderSkillFile(before));
    this.#write(file, renderSkillFile(skill));
    return skill;
  }

  /** Count a use. A failed write only loses the count. */
  markUsed(skill: Skill): void {
    const next: Skill = { ...skill, uses: skill.uses + 1, lastUsed: this.#now().toISOString() };
    try {
      this.#write(path.join(this.#dir(skill.botId), skill.name, SKILL_FILE), renderSkillFile(next));
    } catch {
      // Counting is best effort.
    }
  }

  /** Remove a skill the person chose to remove; false when there was none. */
  remove(name: string, botId: string | null): boolean {
    if (!NAME.test(name)) return false;
    const dir = path.join(this.#dir(botId), name);
    if (this.#readOne(this.#dir(botId), name, botId) === null) return false;
    rmSync(dir, { recursive: true, force: true });
    return true;
  }

  #write(file: string, text: string): void {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  }
}
