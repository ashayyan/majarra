/**
 * P8-B7: bring in what Claude Code already knows. The person picks a folder in main's dialog; this
 * module reads only that folder, never a place it names itself, so it never goes near the CLIs'
 * sign-in files (PLAN AC5, token audit). In the picked folder it reads `CLAUDE.md` and the skills
 * in `skills/<name>/SKILL.md`, or `<name>/SKILL.md` when the picked folder is a skills folder.
 * Nothing is kept until the person ticks what to keep.
 *
 * Skills: each `SKILL.md` is read as Majarra reads its own (S1: `allowed-tools` and other grants
 * are dropped and counted; S3: a skill holding a key, token, card or bank number is offered as
 * refused). Kept ones are marked `origin: imported`. Only `SKILL.md` comes in: a skill's other
 * files (scripts, references) are counted, never copied or read.
 *
 * CLAUDE.md: read like any memory import, so lines that read like orders to an assistant are left
 * out and only counted. An import adds facts, never rules.
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readMemoryExport } from '../memory/memory-import.js';
import { isSpecSkillName, parseSkillFile, SKILL_FILE, skillProblem, type SkillProblemCode } from './skill-store.js';

/** Most skills one import offers; the rest are counted. */
export const CLAUDE_IMPORT_SKILLS_MAX = 100;
/** Largest `SKILL.md` or `CLAUDE.md` read, in bytes. */
const FILE_MAX_BYTES = 256 * 1024;
/** Skill folders in the picked folder: its `skills` folder, or the picked folder itself. */
const SKILL_DIRS = ['skills', '.'];
const MEMORY_FILE = 'CLAUDE.md';

export interface ClaudeImportSkill {
  readonly name: string;
  readonly description: string;
  readonly body: string;
  /** Frontmatter keys dropped (S1), such as `allowed-tools`. */
  readonly stripped: readonly string[];
  /** Why it cannot be kept, or null. */
  readonly problem: SkillProblemCode | null;
  /** Other files in its folder, which are not brought in. */
  readonly files: number;
}

export interface ClaudeImportReading {
  readonly skills: readonly ClaudeImportSkill[];
  /** Skills past CLAUDE_IMPORT_SKILLS_MAX. */
  readonly moreSkills: number;
  /** Candidate facts from CLAUDE.md, each one line. */
  readonly facts: readonly string[];
  /** CLAUDE.md lines left out because they read like instructions to an assistant. */
  readonly instructions: number;
  readonly tooLong: number;
  readonly more: number;
}

/** A file's text when it is a plain file (never a link) under the size limit, else null. */
function readSmall(file: string): string | null {
  try {
    const st = lstatSync(file);
    if (!st.isFile() || st.size > FILE_MAX_BYTES) return null;
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function isRealFolder(dir: string): boolean {
  try {
    return lstatSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function folders(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

function countFiles(dir: string, depth = 0): number {
  if (depth > 3) return 0;
  let n = 0;
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (depth === 0 && e.name === SKILL_FILE) continue;
      if (e.isDirectory()) n += countFiles(path.join(dir, e.name), depth + 1);
      else n += 1;
    }
  } catch {
    return n;
  }
  return n;
}

/** A Claude Code skill name as one Majarra takes: small letters, numbers and single dashes. */
export function toSkillName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
}

/** One skill file read as Majarra reads its own; `files` counts what sits beside it in `folder`. */
function readSkillFile(file: string, fallbackName: string, folder: string | null): ClaudeImportSkill | null {
  const text = readSmall(file);
  if (text === null) return null;
  const parsed = parseSkillFile(text);
  if (parsed === null) return null;
  const name = toSkillName(parsed.fields['name'] ?? fallbackName);
  const candidate = { name, description: (parsed.fields['description'] ?? '').trim(), body: parsed.body };
  const problem = isSpecSkillName(name) ? skillProblem(candidate) : 'name';
  return { ...candidate, stripped: parsed.stripped, problem, files: folder === null ? 0 : countFiles(folder) };
}

function readSkill(folder: string, dirName: string): ClaudeImportSkill | null {
  return readSkillFile(path.join(folder, SKILL_FILE), dirName, folder);
}

function readSkillFolders(root: string): { skills: ClaudeImportSkill[]; moreSkills: number } {
  const skills: ClaudeImportSkill[] = [];
  const seen = new Set<string>();
  let moreSkills = 0;
  for (const sub of SKILL_DIRS) {
    const dir = path.join(root, sub);
    // A linked skills folder could lead outside the picked one; only a real folder is read.
    if (sub !== '.' && !isRealFolder(dir)) continue;
    for (const dirName of folders(dir)) {
      const skill = readSkill(path.join(dir, dirName), dirName);
      if (skill === null || seen.has(skill.name)) continue;
      seen.add(skill.name);
      if (skills.length >= CLAUDE_IMPORT_SKILLS_MAX) moreSkills += 1;
      else skills.push(skill);
    }
  }
  return { skills, moreSkills };
}

/** Reads a Claude Code folder into candidates. Never throws: what it cannot read is left out. */
export function readClaudeCodeFolder(root: string): ClaudeImportReading {
  const { skills, moreSkills } = readSkillFolders(root);
  const raw = readSmall(path.join(root, MEMORY_FILE)) ?? '';
  // Some Windows editors start a file with a byte order mark; it would hide a fence on the first line.
  const memory = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  // Headings and code blocks are layout and commands, not facts.
  // A fence closes only on the same mark at least as long as the one that opened it (CommonMark).
  let fence: string | null = null;
  const lines = memory
    .split(/\r?\n/)
    .filter((l) => {
      const mark = /^\s*(`{3,}|~{3,})/.exec(l)?.[1];
      if (mark !== undefined) {
        if (fence === null) fence = mark;
        else if (mark[0] === fence[0] && mark.length >= fence.length && l.trim() === mark) fence = null;
        return false;
      }
      return fence === null && !/^\s*#/.test(l);
    })
    .join('\n');
  const reading = readMemoryExport('CLAUDE.md', lines);
  return { skills, moreSkills, facts: reading.items, instructions: reading.instructions, tooLong: reading.tooLong, more: reading.more };
}

/**
 * Skills pop-up, Install tab: what the person picked in main's dialog. A `.md` file is read as one
 * skill (named by its frontmatter, else its folder for `SKILL.md`, else the file's name; nothing
 * beside it is read or counted); a folder holding `SKILL.md` is that one skill; any other folder
 * is read for skill folders as a Claude Code skills folder is. CLAUDE.md is never read here, and a
 * link is never followed. Never throws: what it cannot read is left out.
 */
export function readSkillPick(picked: string): ClaudeImportReading {
  const none = { facts: [], instructions: 0, tooLong: 0, more: 0 } as const;
  let st;
  try {
    st = lstatSync(picked);
  } catch {
    return { skills: [], moreSkills: 0, ...none };
  }
  if (st.isFile()) {
    if (path.extname(picked).toLowerCase() !== '.md') return { skills: [], moreSkills: 0, ...none };
    const base = path.basename(picked);
    const fallback = base === SKILL_FILE ? path.basename(path.dirname(picked)) : base.slice(0, -3);
    const skill = readSkillFile(picked, fallback, null);
    return { skills: skill === null ? [] : [skill], moreSkills: 0, ...none };
  }
  if (!st.isDirectory()) return { skills: [], moreSkills: 0, ...none };
  const own = readSkill(picked, path.basename(picked));
  if (own !== null) return { skills: [own], moreSkills: 0, ...none };
  return { ...readSkillFolders(picked), ...none };
}
