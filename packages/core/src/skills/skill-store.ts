import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { moveIntoNow } from '../workspace-tools/move-into.js';
import { findPrivateData } from '../policy/public-check.js';

/**
 * The skill store (P8-B3; ROADMAP R4). A skill is a folder with a `SKILL.md`: an agentskills.io
 * frontmatter (`name`, `description`, optional `license` and `compatibility`), our own fields
 * (`origin`, `version`, `uses`, `last_used`, `created_from_run`, `saved_at`, `kept_at`) as
 * string values under the spec's `metadata` map, then the steps as plain text. Files from part
 * one, with our fields at the top, are still read. A skill's folder may hold reference files
 * (`references/forms.md`), read only when a bot asks for one (progressive loading). Skills are shared
 * (`<root>/shared/<name>`) or one bot's (`<root>/bots/<botId>/<name>`); a bot's own skill wins
 * over a shared one of the same name.
 *
 * Safety (R4): S1, a skill never carries permissions: any other frontmatter key (`allowed-tools`,
 * an approval level, a budget, connector scopes, anything) is dropped when the file is read and
 * reported. S3, no secrets: a skill with a key, token, card or bank number is refused. S4, the
 * last version is kept beside the file on every change, and `undo` goes back one version.
 *
 * P8-B4, the curator's side: `saved_at` (when this version was saved) and `kept_at` (when the
 * person chose to keep an unused skill) date a skill's last touch; `archive` moves a skill into
 * `<root>/archive/...`, which no bot reads, and `unarchive` brings it back. Nothing is deleted.
 */

export const SKILL_FILE = 'SKILL.md';
export const SKILL_NAME_MAX = 64;
export const SKILL_DESCRIPTION_MAX = 1024;
export const SKILL_BODY_MAX = 20_000;
/** How many skills one bot may have, its own and shared together. */
export const SKILLS_MAX = 200;

export const SKILL_COMPATIBILITY_MAX = 500;
/** Longest reference file a bot may load from a skill's folder. */
export const SKILL_REF_FILE_MAX = 100_000;
/** Most reference files offered for one skill. */
export const SKILL_REF_FILES_MAX = 50;

const NAME = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
const BOT_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** Our own fields, kept under `metadata` (and read at the top level, as part one wrote them). */
const META_KEYS: ReadonlySet<string> = new Set(['origin', 'version', 'uses', 'last_used', 'created_from_run', 'saved_at', 'kept_at']);
/** The spec's own text keys we keep. `allowed-tools` is the spec's too, and is always dropped (S1). */
const SPEC_KEYS: ReadonlySet<string> = new Set(['name', 'description', 'license', 'compatibility']);
/** Reference files a bot may load: text only, never a script. */
const REF_FILE = /\.(md|markdown|txt|csv|tsv|json|ya?ml|xml)$/i;

/** A name the agentskills.io spec takes: ours, without two dashes in a row. New skills need one. */
export function isSpecSkillName(name: string): boolean {
  return NAME.test(name) && !name.includes('--');
}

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
  /** When this version was saved (ISO); the file's time for a file that does not say. */
  readonly savedAt: string;
  /** When the person last chose to keep it although unused (P8-B4), or null. */
  readonly keptAt: string | null;
  /** The spec's `license` and `compatibility`: kept as written, they grant nothing. */
  readonly license: string | null;
  readonly compatibility: string | null;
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

const indented = (line: string): boolean => /^\s/.test(line);
const blank = (line: string): boolean => line.trim() === '' || line.trimStart().startsWith('#');

/** The lines indented under line `i` (blank ones included), and where the next key starts. */
function block(lines: readonly string[], i: number): { readonly lines: string[]; readonly next: number } {
  const out: string[] = [];
  let j = i + 1;
  while (j < lines.length && (indented(lines[j] ?? '') || (lines[j] ?? '').trim() === '')) out.push(lines[j++] ?? '');
  while (out.length > 0 && (out[out.length - 1] ?? '').trim() === '') out.pop();
  return { lines: out, next: j };
}

/** A YAML block scalar (`|` keeps lines, `>` folds them), indentation removed. */
function blockScalar(style: string, lines: readonly string[]): string {
  const indent = Math.min(...lines.filter((l) => l.trim() !== '').map((l) => l.length - l.trimStart().length));
  const text = lines.map((l) => (l.trim() === '' ? '' : l.slice(indent).trimEnd()));
  if (style.startsWith('|')) return text.join('\n').trim();
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const l of text) {
    if (l === '') {
      if (current.length > 0) paragraphs.push(current.join(' '));
      current = [];
    } else current.push(l.trim());
  }
  if (current.length > 0) paragraphs.push(current.join(' '));
  return paragraphs.join('\n').trim();
}

/**
 * Read a `SKILL.md`: the spec's text keys and our own fields, as strings. Null when it has no
 * frontmatter. Anything else (`allowed-tools`, a list, a map, metadata we do not know) is dropped
 * and named in `stripped` (S1).
 */
export function parseSkillFile(text: string): ParsedSkill | null {
  const normal = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  if (!normal.startsWith('---\n')) return null;
  const end = normal.indexOf('\n---', 4);
  if (end === -1) return null;
  const head = normal.slice(4, end);
  const afterFence = normal.indexOf('\n', end + 4);
  const body = afterFence === -1 ? '' : normal.slice(afterFence + 1).replace(/^\n+/, '').trimEnd();
  const top: Record<string, string> = {};
  const meta: Record<string, string> = {};
  const stripped: string[] = [];
  const strip = (key: string): void => {
    if (!stripped.includes(key)) stripped.push(key);
  };
  const lines = head.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    // An orphan indented line or a list item belongs to a key that was dropped.
    if (blank(line) || indented(line) || line.startsWith('-')) {
      i++;
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) {
      i++;
      continue;
    }
    const key = line.slice(0, colon).trim();
    const raw = line.slice(colon + 1).trim();
    const under = block(lines, i);
    i = under.next;
    if (key === 'metadata' && raw === '') {
      const depth = (l: string): number => l.length - l.trimStart().length;
      const first = under.lines.find((l) => !blank(l));
      const firstIndent = first === undefined ? 0 : depth(first);
      for (const sub of under.lines) {
        // Deeper lines belong to a nested value, dropped with its key.
        if (blank(sub) || depth(sub) > firstIndent) continue;
        const subColon = sub.indexOf(':');
        if (subColon <= 0) continue;
        const subKey = sub.slice(0, subColon).trim();
        const subRaw = sub.slice(subColon + 1).trim();
        if (!META_KEYS.has(subKey) || subRaw === '' || /^[[{|>]/.test(subRaw)) strip(`metadata.${subKey}`);
        else meta[subKey] = unquote(subRaw);
      }
      continue;
    }
    const keep = SPEC_KEYS.has(key) || META_KEYS.has(key);
    if (!keep || raw === '' || raw.startsWith('[') || raw.startsWith('{')) {
      strip(key);
      continue;
    }
    let value: string;
    if (/^[|>][+-]?$/.test(raw)) value = blockScalar(raw, under.lines);
    else if (under.lines.length > 0 && !/^["']/.test(raw)) value = [raw, ...under.lines.map((l) => l.trim()).filter((l) => l !== '')].join(' ');
    else value = unquote(raw);
    if (key === 'compatibility' && value.length > SKILL_COMPATIBILITY_MAX) {
      strip(key);
      continue;
    }
    top[key] = value;
  }
  // Our fields under metadata win over the same ones at the top (part one's files).
  return { fields: { ...top, ...meta }, body, stripped };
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

/**
 * Write a skill back as a `SKILL.md` the agentskills.io spec accepts: its keys at the top, ours
 * as string values under `metadata`. Strings are JSON-quoted, which YAML reads the same.
 */
export function renderSkillFile(skill: Skill): string {
  const q = (value: string): string => JSON.stringify(value);
  const lines = [
    '---',
    `name: ${skill.name}`,
    `description: ${q(skill.description)}`,
    ...(skill.license === null ? [] : [`license: ${q(skill.license)}`]),
    ...(skill.compatibility === null ? [] : [`compatibility: ${q(skill.compatibility)}`]),
    'metadata:',
    `  origin: ${q(skill.origin)}`,
    `  version: ${q(String(skill.version))}`,
    `  uses: ${q(String(skill.uses))}`,
    ...(skill.lastUsed === null ? [] : [`  last_used: ${q(skill.lastUsed)}`]),
    ...(skill.createdFromRun === null ? [] : [`  created_from_run: ${q(skill.createdFromRun)}`]),
    `  saved_at: ${q(skill.savedAt)}`,
    ...(skill.keptAt === null ? [] : [`  kept_at: ${q(skill.keptAt)}`]),
    '---',
    '',
    skill.body.trimEnd(),
    '',
  ];
  return lines.join('\n');
}

/** An ISO time as written by us, or null. */
const isoOrNull = (raw: string | undefined): string | null => {
  if (raw === undefined) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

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
    return this.#readFile(path.join(dir, name, SKILL_FILE), name, botId);
  }

  /** One `SKILL.md` (or a kept version of it) as a skill, or null when it is not a valid one. */
  #readFile(file: string, name: string, botId: string | null): Skill | null {
    let text: string;
    let fileTime: string;
    try {
      text = readFileSync(file, 'utf8');
      fileTime = statSync(file).mtime.toISOString();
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
      savedAt: isoOrNull(fields['saved_at']) ?? fileTime,
      keptAt: isoOrNull(fields['kept_at']),
      license: fields['license'] ?? null,
      compatibility: fields['compatibility'] ?? null,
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
    readonly license?: string | null;
    readonly compatibility?: string | null;
  }): Skill {
    const problem = skillProblem(input);
    if (problem !== null) throw new SkillError(problem);
    const dir = path.join(this.#dir(input.botId), input.name);
    const before = this.#readOne(this.#dir(input.botId), input.name, input.botId);
    // A new skill takes a name the spec accepts; one saved before keeps the name it has.
    if (before === null && !isSpecSkillName(input.name)) throw new SkillError('name');
    if (before === null && this.list(input.botId).length >= SKILLS_MAX) throw new SkillError('too_many');
    const compatibility = input.compatibility !== undefined ? input.compatibility : (before?.compatibility ?? null);
    const skill: Skill = {
      name: input.name,
      description: input.description.trim(),
      origin: input.origin ?? before?.origin ?? 'user',
      version: before === null ? 1 : before.version + 1,
      uses: before?.uses ?? 0,
      lastUsed: before?.lastUsed ?? null,
      createdFromRun: input.createdFromRun ?? before?.createdFromRun ?? null,
      savedAt: this.#now().toISOString(),
      keptAt: null,
      license: input.license !== undefined ? input.license : (before?.license ?? null),
      compatibility: compatibility !== null && compatibility.length <= SKILL_COMPATIBILITY_MAX ? compatibility : null,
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

  /**
   * The person keeps a skill the curator would archive (P8-B4): it counts as touched now, so it
   * is not suggested again for another 30 days. Steps and version stay as they are.
   */
  keepActive(name: string, botId: string | null): boolean {
    if (!NAME.test(name)) return false;
    const skill = this.#readOne(this.#dir(botId), name, botId);
    if (skill === null) return false;
    this.#write(path.join(this.#dir(botId), name, SKILL_FILE), renderSkillFile({ ...skill, keptAt: this.#now().toISOString() }));
    return true;
  }

  #archiveDir(botId: string | null): string {
    if (botId === null) return path.join(this.#root, 'archive', 'shared');
    if (!BOT_ID.test(botId)) throw new SkillError('bot');
    return path.join(this.#root, 'archive', 'bots', botId);
  }

  /**
   * Move a skill, with its kept versions, into the archive, where no bot reads it (P8-B4). An
   * older archived copy of the same name is kept beside it under a dated folder name.
   */
  archive(name: string, botId: string | null): boolean {
    if (!NAME.test(name)) return false;
    if (this.#readOne(this.#dir(botId), name, botId) === null) return false;
    const archive = this.#archiveDir(botId);
    mkdirSync(archive, { recursive: true });
    const target = path.join(archive, name);
    if (existsSync(target)) {
      const stamp = this.#now().getTime();
      let aside = path.join(archive, `${name}.${String(stamp)}`);
      for (let n = 1; existsSync(aside); n++) aside = path.join(archive, `${name}.${String(stamp)}-${String(n)}`);
      moveIntoNow(target, aside);
    }
    moveIntoNow(path.join(this.#dir(botId), name), target);
    return true;
  }

  /** Archived skills of one bot (its own only), or shared ones with null. */
  listArchived(botId: string | null): Skill[] {
    const dir = this.#archiveDir(botId);
    const out: Skill[] = [];
    for (const name of this.#names(dir)) {
      const skill = this.#readOne(dir, name, botId);
      if (skill !== null) out.push(skill);
    }
    return out;
  }

  /** Bring an archived skill back; false when there is none, or a live skill has its name. */
  unarchive(name: string, botId: string | null): boolean {
    if (!NAME.test(name)) return false;
    const from = this.#archiveDir(botId);
    if (this.#readOne(from, name, botId) === null) return false;
    const live = this.#dir(botId);
    if (existsSync(path.join(live, name))) return false;
    if (this.list(botId).length >= SKILLS_MAX) return false;
    mkdirSync(live, { recursive: true });
    moveIntoNow(path.join(from, name), path.join(live, name));
    return true;
  }

  /**
   * S4: go back to the version before this one. The version undone is kept beside it as
   * `SKILL.v<N>.md`; uses carry over. Null when there is no skill or no older version. A kept
   * version is read like any file: permissions dropped (S1), secrets refused (S3, throws).
   */
  undo(name: string, botId: string | null): Skill | null {
    if (!NAME.test(name)) return null;
    const dir = path.join(this.#dir(botId), name);
    const current = this.#readOne(this.#dir(botId), name, botId);
    if (current === null) return null;
    let previous: Skill | null = null;
    for (let v = current.version - 1; v >= 1 && previous === null; v--) {
      const file = path.join(dir, `SKILL.v${String(v)}.md`);
      if (!existsSync(file)) continue;
      const text = readFileSync(file, 'utf8');
      const parsed = parseSkillFile(text);
      if (parsed === null) continue;
      if (parsed.stripped.length > 0) this.#onStrip(name, parsed.stripped);
      const { fields } = parsed;
      if (fields['name'] !== undefined && fields['name'] !== name) continue;
      const candidate = { name, description: (fields['description'] ?? '').trim(), body: parsed.body };
      const problem = skillProblem(candidate);
      if (problem !== null) throw new SkillError(problem);
      previous = {
        ...candidate,
        origin: fields['origin'] !== undefined && ORIGINS.has(fields['origin']) ? (fields['origin'] as SkillOrigin) : 'imported',
        version: v,
        uses: current.uses,
        lastUsed: current.lastUsed,
        createdFromRun: fields['created_from_run'] ?? null,
        savedAt: this.#now().toISOString(),
        keptAt: null,
        license: fields['license'] ?? null,
        compatibility: fields['compatibility'] ?? null,
        botId,
      };
    }
    if (previous === null) return null;
    writeFileSync(path.join(dir, `SKILL.v${String(current.version)}.md`), renderSkillFile(current));
    this.#write(path.join(dir, SKILL_FILE), renderSkillFile(previous));
    return previous;
  }

  /**
   * A skill's reference files, as paths inside its folder (`references/forms.md`): text files
   * only, never a script, a link, `SKILL.md` or a kept version. Progressive loading's third
   * level: a bot sees these paths only after it loads the skill, and a file only when it asks.
   */
  files(skill: Pick<SkillMeta, 'name' | 'botId'>): string[] {
    if (!NAME.test(skill.name)) return [];
    const root = path.join(this.#dir(skill.botId), skill.name);
    const out: string[] = [];
    const walk = (dir: string, rel: string, depth: number): void => {
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
        if (out.length >= SKILL_REF_FILES_MAX || e.name.startsWith('.')) continue;
        const relPath = rel === '' ? e.name : `${rel}/${e.name}`;
        // Links are never followed: Dirent says neither file nor folder for one.
        if (e.isDirectory() && depth < 3) walk(path.join(dir, e.name), relPath, depth + 1);
        else if (e.isFile() && REF_FILE.test(e.name) && !(rel === '' && /^SKILL(\.v\d+)?\.md$/i.test(e.name))) {
          try {
            if (statSync(path.join(dir, e.name)).size <= SKILL_REF_FILE_MAX) out.push(relPath);
          } catch {
            // Gone meanwhile.
          }
        }
      }
    };
    walk(root, '', 0);
    return out;
  }

  /**
   * One reference file's text, or null when the skill offers no such file (only a path `files`
   * lists is read, so nothing outside the folder is). S3: a file with a key, token, card or bank
   * number throws, like a skill does.
   */
  readFile(skill: Pick<SkillMeta, 'name' | 'botId'>, relPath: string): string | null {
    if (!this.files(skill).includes(relPath)) return null;
    let text: string;
    try {
      text = readFileSync(path.join(this.#dir(skill.botId), skill.name, ...relPath.split('/')), 'utf8');
    } catch {
      return null;
    }
    const found = findPrivateData(text);
    if (found.includes('secret') || found.includes('card') || found.includes('iban')) throw new SkillError('secret');
    return text;
  }

  #write(file: string, text: string): void {
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, text);
    moveIntoNow(tmp, file);
  }
}
