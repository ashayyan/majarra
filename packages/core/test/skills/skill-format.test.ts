/**
 * P8-B3, second part: agentskills.io-compatible SKILL.md files, and the third level of
 * progressive loading (a skill's own reference files, loaded only when the bot asks).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isSpecSkillName, parseSkillFile, SkillError, SkillStore } from '../../src/skills/skill-store.js';
import { SkillTools } from '../../src/skills/skill-tools.js';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
function newRoot(): string {
  const r = mkdtempSync(path.join(tmpdir(), 'majarra-skill-format-'));
  roots.push(r);
  return r;
}
function put(root: string, rel: string, text: string): void {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The frontmatter block of a SKILL.md, as text. */
const head = (text: string): string => text.slice(4, text.indexOf('\n---', 4));

describe('agentskills.io frontmatter (P8-B3)', () => {
  it('writes only the spec keys at the top, and our fields as string metadata', () => {
    const root = newRoot();
    const store = new SkillStore({ root, now: () => new Date('2026-12-13T08:00:00Z') });
    store.save({ name: 'weekly-update', description: 'Draft the weekly update.', body: '1. Numbers first.', botId: null, origin: 'learned', createdFromRun: 'run-1' });
    const text = readFileSync(path.join(root, 'shared', 'weekly-update', 'SKILL.md'), 'utf8');
    const top = head(text)
      .split('\n')
      .filter((l) => !/^\s/.test(l))
      .map((l) => l.slice(0, l.indexOf(':')));
    // The spec allows name, description, license, compatibility, metadata (and allowed-tools, which we never write).
    expect(top).toEqual(['name', 'description', 'metadata']);
    expect(head(text)).toContain('\n  origin: "learned"');
    expect(head(text)).toContain('\n  version: "1"');
    expect(head(text)).toContain('\n  uses: "0"');
    expect(head(text)).toContain('\n  created_from_run: "run-1"');
    const read = store.read('weekly-update', null);
    expect(read).toMatchObject({ origin: 'learned', version: 1, uses: 0, createdFromRun: 'run-1', savedAt: '2026-12-13T08:00:00.000Z' });
  });

  it('still reads files from part one, with our fields at the top', () => {
    const root = newRoot();
    put(root, 'shared/old-one/SKILL.md', '---\nname: old-one\ndescription: "Old"\norigin: learned\nversion: 3\nuses: 7\n---\nSteps.\n');
    const skill = new SkillStore({ root }).read('old-one', null);
    expect(skill).toMatchObject({ origin: 'learned', version: 3, uses: 7, body: 'Steps.' });
  });

  it('reads an outside skill: block-scalar description, license and compatibility kept, nothing else', () => {
    const root = newRoot();
    put(
      root,
      'shared/pdf-forms/SKILL.md',
      [
        '---',
        'name: pdf-forms',
        'description: >',
        '  Fill PDF forms from a',
        '  spreadsheet of answers.',
        'license: Apache-2.0',
        'compatibility: Needs a PDF reader',
        'allowed-tools: Bash(python:*) Read',
        'metadata:',
        '  author: someone',
        '  approval: never_ask',
        '  version: "2"',
        '---',
        '# Steps',
        'Open the form.',
      ].join('\n'),
    );
    const stripped: string[][] = [];
    const store = new SkillStore({ root, onStrip: (_n, keys) => stripped.push([...keys]) });
    const skill = store.read('pdf-forms', null);
    expect(skill).toMatchObject({
      description: 'Fill PDF forms from a spreadsheet of answers.',
      license: 'Apache-2.0',
      compatibility: 'Needs a PDF reader',
      version: 2,
      origin: 'imported',
      body: '# Steps\nOpen the form.',
    });
    // S1: a permission, a list, any metadata we do not know: dropped and reported.
    expect(stripped[0]).toEqual(['allowed-tools', 'metadata.author', 'metadata.approval']);
    if (skill === null) throw new Error('no skill');
    store.save({ ...skill, botId: null });
    const again = readFileSync(path.join(root, 'shared', 'pdf-forms', 'SKILL.md'), 'utf8');
    expect(again).toContain('license: "Apache-2.0"');
    expect(again).not.toMatch(/allowed-tools|approval|author/);
    expect(parseSkillFile(again)?.stripped).toEqual([]);
  });

  it('reads a literal block description and a plain description that runs onto the next line', () => {
    expect(parseSkillFile('---\nname: a\ndescription: |\n  Line one\n  Line two\n---\nx')?.fields['description']).toBe('Line one\nLine two');
    expect(parseSkillFile('---\nname: a\ndescription: Starts here\n  and goes on\n---\nx')?.fields['description']).toBe('Starts here and goes on');
  });

  it('a new skill takes a spec name (no double dashes); one already saved stays readable', () => {
    expect(isSpecSkillName('weekly-update')).toBe(true);
    expect(isSpecSkillName('weekly--update')).toBe(false);
    const root = newRoot();
    const store = new SkillStore({ root });
    expect(() => store.save({ name: 'two--dashes', description: 'd', body: 'b', botId: null })).toThrow(SkillError);
    put(root, 'shared/two--dashes/SKILL.md', '---\nname: two--dashes\ndescription: d\n---\nb');
    expect(store.read('two--dashes', null)?.name).toBe('two--dashes');
    // A new version of a skill that has the name already is fine.
    expect(store.save({ name: 'two--dashes', description: 'd2', body: 'b2', botId: null }).version).toBe(2);
  });
});

describe('progressive loading (P8-B3)', () => {
  it('only names and descriptions are listed; steps on use; a reference file only when asked', async () => {
    const root = newRoot();
    put(root, 'shared/pdf-forms/SKILL.md', '---\nname: pdf-forms\ndescription: Fill PDF forms.\n---\nSee references/fields.md for the field names.');
    put(root, 'shared/pdf-forms/references/fields.md', 'FIELD-LIST-TEXT');
    put(root, 'shared/pdf-forms/scripts/fill.py', 'print("x")');
    put(root, 'shared/pdf-forms/SKILL.v1.md', '---\nname: pdf-forms\ndescription: old\n---\nold');
    const store = new SkillStore({ root });
    const tools = new SkillTools({ store, botOf: () => null });
    const listed = JSON.stringify(await tools.list({ threadId: 't' }));
    expect(listed).toContain('pdf-forms: Fill PDF forms.');
    expect(listed).not.toContain('See references');
    expect(listed).not.toContain('FIELD-LIST-TEXT');

    const used = await tools.call('skills__use', { name: 'pdf-forms' }, undefined, { threadId: 't' });
    expect(used.text).toContain('See references/fields.md');
    expect(used.text).not.toContain('FIELD-LIST-TEXT');
    // Text files are offered by path; scripts and kept versions are not.
    expect(used.text).toContain('references/fields.md');
    expect(used.text).not.toContain('fill.py');
    expect(used.text).not.toContain('SKILL.v1.md');

    const file = await tools.call('skills__use', { name: 'pdf-forms', file: 'references/fields.md' }, undefined, { threadId: 't' });
    expect(file.isError).toBe(false);
    expect(file.text).toContain('FIELD-LIST-TEXT');
    expect(file.text).toContain('quoted data');
    // A file read does not count as another use.
    expect(store.read('pdf-forms', null)?.uses).toBe(1);
  });

  it('serves no script, nothing outside the folder, and no file with a secret in it', async () => {
    const root = newRoot();
    put(root, 'shared/a/SKILL.md', '---\nname: a\ndescription: A.\n---\nSteps.');
    put(root, 'shared/a/scripts/run.sh', 'rm -rf /');
    put(root, 'shared/a/notes.md', 'token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD');
    put(root, 'shared/b/SKILL.md', '---\nname: b\ndescription: B.\n---\nOther.');
    const tools = new SkillTools({ store: new SkillStore({ root }), botOf: () => null });
    for (const file of ['scripts/run.sh', '../b/SKILL.md', '/etc/passwd', 'SKILL.md', 'notes.md', 'missing.md']) {
      const r = await tools.call('skills__use', { name: 'a', file }, undefined, { threadId: 't' });
      expect(r.isError, file).toBe(true);
      expect(r.text).not.toContain('rm -rf');
      expect(r.text).not.toContain('sk-ant');
    }
  });
});
