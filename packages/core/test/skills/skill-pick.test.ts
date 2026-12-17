/**
 * Skills pop-up, Install tab: the person picks one SKILL.md file or a folder in main's dialog. The
 * reader reads only what was picked: a file, a skill's own folder, or a folder of skill folders.
 * CLAUDE.md is never read here (the pop-up installs skills, not facts).
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readSkillPick } from '../../src/skills/claude-import.js';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function newRoot(): string {
  const r = mkdtempSync(path.join(tmpdir(), 'majarra-skill-pick-'));
  roots.push(r);
  return r;
}
function put(root: string, rel: string, text: string): string {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}
const skillFile = (head: string, body: string) => `---\n${head}\n---\n\n${body}\n`;

describe('readSkillPick (skills pop-up install)', () => {
  it('reads one picked SKILL.md file, named by its frontmatter, dropping allowed-tools (S1)', () => {
    const root = newRoot();
    const file = put(root, 'tidy/SKILL.md', skillFile('name: Tidy Inbox\ndescription: Tidy my inbox\nallowed-tools: Bash', '1. Archive old mail.'));
    put(root, 'tidy/scripts/x.sh', 'rm -rf /');
    const reading = readSkillPick(file);
    expect(reading.skills).toEqual([
      { name: 'tidy-inbox', description: 'Tidy my inbox', body: '1. Archive old mail.', stripped: ['allowed-tools'], problem: null, files: 0 },
    ]);
    expect(reading.facts).toEqual([]);
  });

  it('names a picked file with no name by its folder when it is SKILL.md, else by the file name', () => {
    const root = newRoot();
    const a = put(root, 'Weekly Report/SKILL.md', skillFile('description: Weekly report', 'Steps.'));
    const b = put(root, 'notes/Expense_Claim.md', skillFile('description: Claim expenses', 'Steps.'));
    expect(readSkillPick(a).skills[0]?.name).toBe('weekly-report');
    expect(readSkillPick(b).skills[0]?.name).toBe('expense-claim');
  });

  it("reads a picked skill's own folder, counting its other files", () => {
    const root = newRoot();
    put(root, 'deploy/SKILL.md', skillFile('name: deploy\ndescription: Deploy the site', 'Run it.'));
    put(root, 'deploy/reference.md', 'x');
    expect(readSkillPick(path.join(root, 'deploy')).skills).toEqual([
      { name: 'deploy', description: 'Deploy the site', body: 'Run it.', stripped: [], problem: null, files: 1 },
    ]);
  });

  it('reads a folder of skill folders, and never its CLAUDE.md', () => {
    const root = newRoot();
    put(root, 'a/SKILL.md', skillFile('name: a-one\ndescription: A', 'A.'));
    put(root, 'skills/b/SKILL.md', skillFile('name: b-two\ndescription: B', 'B.'));
    put(root, 'CLAUDE.md', 'I live in Riyadh.');
    const reading = readSkillPick(root);
    expect(reading.skills.map((s) => s.name)).toEqual(['b-two', 'a-one']);
    expect(reading.facts).toEqual([]);
  });

  it('offers a skill with a key or card as refused (S3), and reads nothing from a link, a large file or a missing path', () => {
    const root = newRoot();
    const secret = put(root, 'pay/SKILL.md', skillFile('name: pay\ndescription: Pay', 'Card 4242 4242 4242 4242'));
    expect(readSkillPick(secret).skills.map((s) => s.problem)).toEqual(['secret']);
    const real = put(root, 'real/SKILL.md', skillFile('name: real\ndescription: R', 'R.'));
    const link = path.join(root, 'link.md');
    symlinkSync(real, link);
    expect(readSkillPick(link).skills).toEqual([]);
    const big = put(root, 'big/SKILL.md', skillFile('name: big\ndescription: B', 'x'.repeat(300 * 1024)));
    expect(readSkillPick(big).skills).toEqual([]);
    expect(readSkillPick(path.join(root, 'nope')).skills).toEqual([]);
    const plain = put(root, 'plain.txt', skillFile('name: plain\ndescription: P', 'P.'));
    expect(readSkillPick(plain).skills).toEqual([]);
  });
});
