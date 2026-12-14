import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CLAUDE_IMPORT_SKILLS_MAX, readClaudeCodeFolder, toSkillName } from '../../src/skills/claude-import.js';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function newRoot(): string {
  const r = mkdtempSync(path.join(tmpdir(), 'majarra-claude-import-'));
  roots.push(r);
  return r;
}
function put(root: string, rel: string, text: string): void {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}
const skillFile = (head: string, body: string) => `---\n${head}\n---\n\n${body}\n`;

describe('readClaudeCodeFolder (P8-B7)', () => {
  it('reads skills from skills/ and the picked skills folder, dropping allowed-tools (S1) and counting other files', () => {
    const root = newRoot();
    put(root, 'skills/weekly-report/SKILL.md', skillFile('name: weekly-report\ndescription: Write the weekly report\nallowed-tools: Bash, Write', '1. Collect the numbers.'));
    put(root, 'skills/weekly-report/scripts/run.sh', 'echo hi');
    put(root, 'skills/weekly-report/reference.md', 'notes');
    put(root, 'Deploy_Site/SKILL.md', skillFile('description: Deploy the site', 'Run the deploy.'));
    const reading = readClaudeCodeFolder(root);
    expect(reading.skills).toEqual([
      { name: 'weekly-report', description: 'Write the weekly report', body: '1. Collect the numbers.', stripped: ['allowed-tools'], problem: null, files: 2 },
      { name: 'deploy-site', description: 'Deploy the site', body: 'Run the deploy.', stripped: [], problem: null, files: 0 },
    ]);
    expect(reading.moreSkills).toBe(0);
  });

  it('offers a skill holding a secret or missing a description as refused, with its reason (S3)', () => {
    const root = newRoot();
    put(root, 'skills/pay/SKILL.md', skillFile('name: pay\ndescription: Pay the bill', 'Card 4242 4242 4242 4242'));
    put(root, 'skills/bare/SKILL.md', skillFile('name: bare', 'Steps.'));
    put(root, 'skills/no-frontmatter/SKILL.md', 'Just text.');
    expect(readClaudeCodeFolder(root).skills.map((s) => [s.name, s.problem])).toEqual([
      ['bare', 'description'],
      ['pay', 'secret'],
    ]);
  });

  it('checks a skill refused for its name or length for a secret too, since its description is shown', () => {
    const root = newRoot();
    put(root, 'skills/long/SKILL.md', skillFile('name: long\ndescription: token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789', 'x'.repeat(200_000)));
    put(root, 'skills/--/SKILL.md', skillFile('name: "--"\ndescription: Card 4242 4242 4242 4242', 'Steps.'));
    const skills = readClaudeCodeFolder(root).skills;
    expect(skills).toHaveLength(2);
    expect(skills.map((s) => s.problem)).toEqual(['secret', 'secret']);
  });

  it('reads CLAUDE.md as facts; instructions, headings and code are left out; a CLAUDE.md below the picked folder is not read', () => {
    const root = newRoot();
    put(root, 'CLAUDE.md', '# About me\n\n- I live in Riyadh.\n- Always answer in Arabic.\n```\npnpm test\n```\n- My company is Acme.\n');
    put(root, 'sub/CLAUDE.md', 'You must never push to main.\nMy timezone is Asia/Riyadh.\n');
    const reading = readClaudeCodeFolder(root);
    expect(reading.facts).toEqual(['I live in Riyadh.', 'My company is Acme.']);
    expect(reading.instructions).toBe(1);
  });

  it('caps the skills offered and never follows a linked SKILL.md', () => {
    const root = newRoot();
    for (let i = 0; i <= CLAUDE_IMPORT_SKILLS_MAX; i++) {
      put(root, `skills/s${String(i).padStart(3, '0')}/SKILL.md`, skillFile(`description: Skill ${i}`, 'Steps.'));
    }
    const outside = newRoot();
    put(outside, 'SKILL.md', skillFile('description: Outside', 'Steps.'));
    mkdirSync(path.join(root, 'skills', 'linked'), { recursive: true });
    try {
      symlinkSync(path.join(outside, 'SKILL.md'), path.join(root, 'skills', 'linked', 'SKILL.md'));
    } catch {
      // No right to make links here (Windows without developer mode): the cap is still checked.
    }
    const reading = readClaudeCodeFolder(root);
    expect(reading.skills).toHaveLength(CLAUDE_IMPORT_SKILLS_MAX);
    expect(reading.moreSkills).toBe(1);
    expect(reading.skills.some((s) => s.name === 'linked')).toBe(false);
  });

  it('never reads a linked skills folder, which could lead outside the picked one', () => {
    const root = newRoot();
    const outside = newRoot();
    put(outside, 'away/SKILL.md', skillFile('description: Away', 'Steps.'));
    symlinkSync(outside, path.join(root, 'skills'), 'junction');
    expect(readClaudeCodeFolder(root).skills).toEqual([]);
  });

  it('a shorter fence inside a code block does not end it', () => {
    const root = newRoot();
    put(root, 'CLAUDE.md', ['````md', '```', 'My password is in vault.', '```', '````', '- I live in Riyadh.'].join('\n'));
    expect(readClaudeCodeFolder(root).facts).toEqual(['I live in Riyadh.']);
  });

  it('a byte order mark before the first fence does not hide the code block', () => {
    const root = newRoot();
    put(root, 'CLAUDE.md', String.fromCharCode(0xfeff) + ['```', 'pnpm test', '```', '- I live in Riyadh.'].join('\n'));
    expect(readClaudeCodeFolder(root).facts).toEqual(['I live in Riyadh.']);
  });

  it('an empty or missing folder gives nothing', () => {
    expect(readClaudeCodeFolder(path.join(newRoot(), 'nope'))).toEqual({ skills: [], moreSkills: 0, facts: [], instructions: 0, tooLong: 0, more: 0 });
  });

  it('toSkillName makes a name Majarra takes', () => {
    expect(toSkillName('My Skill__v2')).toBe('my-skill-v2');
    expect(toSkillName('--x--')).toBe('x');
  });
});
