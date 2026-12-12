import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { factsFromLines, type MemoryImportFacts } from '../memory/memory-import.js';
import { skillNameFrom } from './skill-draft.js';
import {
  parseSkillFile,
  SKILL_BODY_MAX,
  SKILL_DESCRIPTION_MAX,
  SKILL_FILE,
  skillProblem,
  type SkillProblemCode,
} from './skill-store.js';

/**
 * P8-B7 (ROADMAP R3, Hermes' import-agent): skills and CLAUDE.md memory from Claude Code. The
 * person picks one folder in main's dialog: a project folder, their `.claude` folder, a `skills`
 * folder or one skill's folder. Only Claude Code's documented places in it are read, by exact
 * path, and nothing else is ever opened or listed:
 *
 * - memory: `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`
 * - skills: `.claude/skills/<name>/SKILL.md`; in a picked `.claude` folder `skills/<name>/SKILL.md`;
 *   in a picked `skills` folder `<name>/SKILL.md`; in a picked skill folder its own `SKILL.md`
 *
 * So a picked `~/.claude` never has its credentials, settings, sessions or history read. Symbolic
 * links are not followed (they could lead anywhere), and `@path` imports in a CLAUDE.md are not
 * followed either: they are counted.
 *
 * Everything read is outside text and nothing is kept here: main shows each fact and skill and
 * keeps only what the person ticks. Facts go through the same reading as P12-M2 (orders to an
 * assistant never become facts). A skill keeps its name, description and steps only; every other
 * frontmatter key (`allowed-tools`, `model`, `hooks`, …) is dropped and listed (S1), and the files
 * beside its SKILL.md (scripts, references) are only counted, never copied. A kept skill is marked
 * `origin: imported`, so a bot reads it as quoted steps under its usual approval rules.
 */

/** Largest file read, in bytes. */
export const CLAUDE_CODE_FILE_MAX = 256 * 1024;
/** Most skills one import shows; the rest are counted. */
export const CLAUDE_CODE_SKILLS_MAX = 50;
/** Longest description made from a skill's first line when it has none. */
const FALLBACK_DESCRIPTION_MAX = 200;

/** The few file calls the reader makes; node:fs by default, a spy in tests. */
export interface ClaudeCodeFs {
  lstat(p: string): Promise<{ isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean; size: number }>;
  readdir(p: string): Promise<string[]>;
  readFile(p: string): Promise<string>;
}

const nodeFs: ClaudeCodeFs = {
  lstat: (p) => lstat(p),
  readdir: (p) => readdir(p),
  readFile: (p) => readFile(p, 'utf8'),
};

export interface ClaudeCodeSkillCandidate {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  /** Frontmatter keys that were dropped (S1), in file order. */
  readonly dropped: readonly string[];
  /** Files and folders beside SKILL.md that were not brought over. */
  readonly otherFiles: number;
  /** Why it may not be kept, or null. */
  readonly problem: SkillProblemCode | null;
}

export interface ClaudeCodeReading {
  /** The files read, relative to the picked folder, with forward slashes. */
  readonly files: readonly string[];
  readonly facts: MemoryImportFacts;
  /** `@path` imports in a CLAUDE.md that were not followed. */
  readonly links: number;
  readonly skills: readonly ClaudeCodeSkillCandidate[];
  /** Places not read: symbolic links, files over the limit, skills with no frontmatter or a repeated name. */
  readonly skipped: number;
  /** Skills past CLAUDE_CODE_SKILLS_MAX. */
  readonly moreSkills: number;
}

type Kind = 'file' | 'dir' | 'none' | 'skip';

const MEMORY_FILES = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md'] as const;
/** A folder name a skill may come from: no dot files, nothing odd. */
const FOLDER = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,99}$/;
/** A CLAUDE.md import: a line that is only `@path`, or a `@~/`, `@./`, `@../` or `@/` path anywhere. */
const IMPORT_LINE = /^@\S+$|(?:^|\s)@(?:~|\.{1,2})?\//;

/**
 * Reads the folder the person picked. Never throws: what cannot be read is left out (and counted
 * when it was there but skipped).
 */
export async function readClaudeCodeFolder(root: string, fs: ClaudeCodeFs = nodeFs): Promise<ClaudeCodeReading> {
  const files: string[] = [];
  let skipped = 0;
  let links = 0;

  /** What is at `rel` under the root, walking each part with lstat so no link is ever followed. */
  const kind = async (rel: string): Promise<{ kind: Kind; size: number }> => {
    const parts = rel === '' ? [] : rel.split('/');
    let at = root;
    try {
      const top = await fs.lstat(at);
      if (top.isSymbolicLink() || !top.isDirectory()) return { kind: 'none', size: 0 };
      for (let i = 0; i < parts.length; i += 1) {
        at = path.join(at, parts[i] as string);
        const st = await fs.lstat(at);
        if (st.isSymbolicLink()) return { kind: 'skip', size: 0 };
        const last = i === parts.length - 1;
        if (last) return st.isFile() ? { kind: 'file', size: st.size } : st.isDirectory() ? { kind: 'dir', size: 0 } : { kind: 'skip', size: 0 };
        if (!st.isDirectory()) return { kind: 'none', size: 0 };
      }
      return { kind: 'dir', size: 0 };
    } catch {
      return { kind: 'none', size: 0 };
    }
  };

  /** A file's text when it is a plain file under the limit; skipped places are counted. */
  const text = async (rel: string): Promise<string | null> => {
    const found = await kind(rel);
    if (found.kind === 'none' || found.kind === 'dir') return null;
    if (found.kind === 'skip' || found.size > CLAUDE_CODE_FILE_MAX) {
      skipped += 1;
      return null;
    }
    try {
      const body = await fs.readFile(path.join(root, ...rel.split('/')));
      files.push(rel);
      return body;
    } catch {
      return null;
    }
  };

  // Memory.
  const lines: string[] = [];
  for (const rel of MEMORY_FILES) {
    const body = await text(rel);
    if (body === null) continue;
    const read = memoryLines(body);
    links += read.links;
    lines.push(...read.lines);
  }
  const facts = factsFromLines(lines);

  // Skills.
  const base = path.basename(root);
  const skillDirs: string[] = ['.claude/skills'];
  if (base === '.claude') skillDirs.push('skills');
  if (base === 'skills') skillDirs.push('');
  const skills: ClaudeCodeSkillCandidate[] = [];
  const names = new Set<string>();
  let moreSkills = 0;

  const addSkill = async (folderRel: string, folderName: string): Promise<void> => {
    const fileRel = folderRel === '' ? SKILL_FILE : `${folderRel}/${SKILL_FILE}`;
    const found = await kind(fileRel);
    if (found.kind === 'none' || found.kind === 'dir') return;
    if (skills.length >= CLAUDE_CODE_SKILLS_MAX) {
      moreSkills += 1;
      return;
    }
    const body = await text(fileRel);
    if (body === null) return;
    const skill = skillFrom(body, folderName);
    if (skill === null || names.has(skill.name)) {
      // Read but not usable: it is not listed as read from.
      files.pop();
      skipped += 1;
      return;
    }
    names.add(skill.name);
    const otherFiles = await fs
      .readdir(folderRel === '' ? root : path.join(root, ...folderRel.split('/')))
      .then((names) => names.filter((n) => n !== SKILL_FILE).length)
      .catch(() => 0);
    skills.push({ ...skill, otherFiles });
  };

  // A picked skill folder is one skill.
  if ((await kind(SKILL_FILE)).kind !== 'none') await addSkill('', base);
  for (const dir of skillDirs) {
    const found = await kind(dir);
    if (found.kind === 'skip') skipped += 1;
    if (found.kind !== 'dir') continue;
    let entries: string[];
    try {
      entries = (await fs.readdir(dir === '' ? root : path.join(root, ...dir.split('/')))).filter((n) => FOLDER.test(n)).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      const rel = dir === '' ? entry : `${dir}/${entry}`;
      const at = await kind(rel);
      if (at.kind === 'skip') {
        skipped += 1;
        continue;
      }
      if (at.kind !== 'dir') continue;
      await addSkill(rel, entry);
    }
  }

  return { files, facts, links, skills, skipped, moreSkills };
}

/** A CLAUDE.md's lines that could be facts: headings, code, comments, tables and imports left out. */
function memoryLines(body: string): { lines: string[]; links: number } {
  const lines: string[] = [];
  let links = 0;
  let fence = false;
  let comment = false;
  for (const raw of body.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    if (comment) {
      if (line.includes('-->')) comment = false;
      continue;
    }
    if (line.startsWith('<!--')) {
      if (!line.includes('-->')) comment = true;
      continue;
    }
    if (line === '' || /^#{1,6}\s/.test(line) || line.startsWith('|') || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) continue;
    if (IMPORT_LINE.test(line)) {
      links += 1;
      continue;
    }
    lines.push(line);
  }
  return { lines, links };
}

/** A SKILL.md as a candidate, or null when it has no frontmatter. */
function skillFrom(text: string, folderName: string): Omit<ClaudeCodeSkillCandidate, 'otherFiles'> | null {
  const parsed = parseSkillFile(text);
  if (parsed === null) return null;
  const given = parsed.fields['name'];
  const name = skillNameFrom(given !== undefined && given.trim() !== '' ? given : folderName);
  // Our own bookkeeping keys in an outside file are ignored, never trusted; they are not permissions.
  const dropped = parsed.stripped.filter((k) => k !== 'description' && k !== 'name');
  let description = (blockValue(text, 'description') ?? parsed.fields['description'] ?? '').trim();
  if (description === '') description = firstLine(parsed.body);
  const body = parsed.body;
  const problem = skillProblem({ name, description, body });
  return {
    name,
    description: description.slice(0, SKILL_DESCRIPTION_MAX),
    body: body.slice(0, SKILL_BODY_MAX),
    dropped,
    problem,
  };
}

/** A YAML block value (`key: >` or `key: |`) in the frontmatter, folded to one line; else null. */
function blockValue(text: string, key: string): string | null {
  const normal = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const end = normal.indexOf('\n---', 4);
  if (!normal.startsWith('---\n') || end === -1) return null;
  const head = normal.slice(4, end).split('\n');
  const at = head.findIndex((l) => new RegExp(`^${key}:\\s*[>|][+-]?\\s*$`).test(l));
  if (at === -1) return null;
  const out: string[] = [];
  for (const line of head.slice(at + 1)) {
    if (!/^\s/.test(line) && line.trim() !== '') break;
    out.push(line.trim());
  }
  return out.filter((l) => l !== '').join(' ');
}

function firstLine(body: string): string {
  const line = body
    .split('\n')
    .map((l) => l.replace(/^#{1,6}\s+/, '').trim())
    .find((l) => l !== '');
  return (line ?? '').slice(0, FALLBACK_DESCRIPTION_MAX);
}
