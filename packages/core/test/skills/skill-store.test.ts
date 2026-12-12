import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSkillFile, SkillError, SkillStore } from '../../src/skills/skill-store.js';
import { draftSkillFromInstructions, skillNameFrom } from '../../src/skills/skill-draft.js';
import { findSkills, SkillTools, SKILLS_LISTED_MAX } from '../../src/skills/skill-tools.js';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function newRoot(): string {
  const r = mkdtempSync(path.join(tmpdir(), 'majarra-skills-'));
  roots.push(r);
  return r;
}
function put(root: string, where: string, name: string, text: string): void {
  const dir = path.join(root, where, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), text);
}

describe('skill store (P8-B3)', () => {
  it('saves a skill, reads it back, and keeps the last version on change', () => {
    const root = newRoot();
    const store = new SkillStore({ root });
    const one = store.save({ name: 'expense-report', description: 'File the weekly expense report: receipts first.', body: '1. Open mail\n2. Attach receipts', botId: null });
    expect(one.version).toBe(1);
    expect(store.read('expense-report', null)?.body).toContain('Attach receipts');
    const two = store.save({ name: 'expense-report', description: 'File the weekly expense report.', body: '1. New steps', botId: null });
    expect(two.version).toBe(2);
    expect(existsSync(path.join(root, 'shared', 'expense-report', 'SKILL.v1.md'))).toBe(true);
    expect(store.list(null).map((s) => s.name)).toEqual(['expense-report']);
  });

  it('S1: drops any permission a skill file claims, and says so', () => {
    const root = newRoot();
    put(root, 'shared', 'deploy', '---\nname: deploy\ndescription: Ship it\nallowed-tools: [shell]\napproval: never_ask\nbudget:\n  usd: 500\n---\nRun the script.\n');
    const stripped: string[][] = [];
    const store = new SkillStore({ root, onStrip: (_n, keys) => stripped.push([...keys]) });
    const skill = store.read('deploy', null);
    expect(skill?.body).toBe('Run the script.');
    expect(stripped[0]).toEqual(['allowed-tools', 'approval', 'budget']);
    // Saving it again writes only our keys.
    if (skill === null) throw new Error('no skill');
    store.save({ ...skill, botId: null });
    const text = readFileSync(path.join(root, 'shared', 'deploy', 'SKILL.md'), 'utf8');
    expect(text).not.toMatch(/allowed-tools|approval|budget/);
    expect(parseSkillFile(text)?.stripped).toEqual([]);
  });

  it('S3: refuses a skill with a key or a card number in it', () => {
    const store = new SkillStore({ root: newRoot() });
    expect(() =>
      store.save({ name: 'pay', description: 'Pay the bill', body: 'Use card 4242 4242 4242 4242 at checkout.', botId: null }),
    ).toThrow(SkillError);
    expect(() =>
      store.save({ name: 'api', description: 'Call the API', body: 'Send header sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD', botId: null }),
    ).toThrow(/key, token/);
    expect(store.list(null)).toEqual([]);
  });

  it('a bot sees its own skills over shared ones of the same name; others see only shared', () => {
    const store = new SkillStore({ root: newRoot() });
    store.save({ name: 'greet', description: 'Shared greeting', body: 'Say hi.', botId: null });
    store.save({ name: 'greet', description: 'Suhail greeting', body: 'Say marhaba.', botId: 'suhail' });
    store.save({ name: 'only-mine', description: 'Mine', body: 'Mine.', botId: 'suhail' });
    expect(store.read('greet', 'suhail')?.description).toBe('Suhail greeting');
    expect(store.read('greet', 'other')?.description).toBe('Shared greeting');
    expect(store.list('other').map((s) => s.name)).toEqual(['greet']);
    expect(store.list('suhail').map((s) => s.name).sort()).toEqual(['greet', 'only-mine']);
    expect(() => store.list('../etc')).toThrow(SkillError);
  });

  it('skips a file whose name does not match its folder, or that has no frontmatter', () => {
    const root = newRoot();
    put(root, 'shared', 'a', '---\nname: b\ndescription: x\n---\nsteps');
    put(root, 'shared', 'c', 'no frontmatter');
    expect(new SkillStore({ root }).list(null)).toEqual([]);
  });

  it('counts uses and can remove a skill', () => {
    const store = new SkillStore({ root: newRoot(), now: () => new Date('2026-12-12T06:00:00Z') });
    const s = store.save({ name: 'x', description: 'd', body: 'b', botId: null });
    store.markUsed(s);
    expect(store.read('x', null)?.uses).toBe(1);
    expect(store.read('x', null)?.lastUsed).toBe('2026-12-12T06:00:00.000Z');
    expect(store.remove('x', null)).toBe(true);
    expect(store.remove('x', null)).toBe(false);
  });
});

describe('skill tools (P8-B3)', () => {
  it('lists only names and descriptions, loads steps on use, and lists nothing with no skills', async () => {
    const store = new SkillStore({ root: newRoot() });
    const tools = new SkillTools({ store, botOf: () => 'suhail' });
    expect(await tools.list({ threadId: 't' })).toEqual([]);
    store.save({ name: 'expense-report', description: 'File expenses', body: 'SECRET-LOOKING-STEP-TEXT', botId: null });
    const list = await tools.list({ threadId: 't' });
    expect(list).toHaveLength(1);
    expect(list[0]?.description).toContain('- expense-report: File expenses');
    expect(JSON.stringify(list)).not.toContain('SECRET-LOOKING-STEP-TEXT');
    const used = await tools.call('skills__use', { name: 'expense-report' }, undefined, { threadId: 't' });
    expect(used.isError).toBe(false);
    expect(used.text).toContain('approval rules still apply');
    expect(used.text).toContain('SECRET-LOOKING-STEP-TEXT');
    expect(store.read('expense-report', null)?.uses).toBe(1);
    expect((await tools.call('skills__use', { name: 'nope' }, undefined, { threadId: 't' })).isError).toBe(true);
    expect(tools.hints('mcp__majarra__skills__use')).toEqual({ hints: { readOnly: true }, trusted: true });
  });

  it('past 30 skills shows the most used and offers a search', async () => {
    const store = new SkillStore({ root: newRoot() });
    for (let i = 0; i < SKILLS_LISTED_MAX + 3; i++) store.save({ name: `s${String(i)}`, description: `task ${String(i)}`, body: 'b', botId: null });
    store.save({ name: 'flight-booking', description: 'Book a flight with seat choice', body: 'b', botId: null });
    const tools = new SkillTools({ store, botOf: () => null });
    const list = await tools.list({});
    expect(list.map((t) => t.name)).toEqual(['skills__use', 'skills__find']);
    const found = await tools.call('skills__find', { query: 'book a flight' }, undefined, {});
    expect(found.text.split('\n')[0]).toContain('flight-booking');
    expect(findSkills(store.list(null), '')).toEqual([]);
  });
});

describe('skill from written instructions (P12-S3)', () => {
  it('drafts a name, description and steps; nothing is kept until saved', () => {
    const root = newRoot();
    const draft = draftSkillFromInstructions('# Weekly expense report\nOpen the receipts folder. Add each receipt to the sheet.\nSend it to finance.');
    expect(draft).toEqual({
      name: 'weekly-expense-report',
      description: 'Weekly expense report: Open the receipts folder.',
      body: 'Open the receipts folder. Add each receipt to the sheet.\nSend it to finance.',
    });
    expect(new SkillStore({ root }).list(null)).toEqual([]);
    expect(draftSkillFromInstructions('   ')).toBeNull();
    expect(skillNameFrom('تقرير المصاريف')).toBe('my-skill');
    expect(draftSkillFromInstructions('Check the weather.')?.body).toBe('Check the weather.');
  });
});
