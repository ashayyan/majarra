import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOW_RULES_FILE, openAllowRules } from '../src/allow-rules.js';

const dir = () => mkdtempSync(path.join(tmpdir(), 'majarra-allow-'));
const scope = { kind: 'command' as const, tool: 'Bash', value: 'npm test' };

describe('openAllowRules (P12-L2)', () => {
  it('saves a rule, keeps it across opens, and removes it', () => {
    const dataDir = dir();
    const rules = openAllowRules(dataDir);
    const rule = rules.add('bot-a', scope);
    expect(rule).not.toBe('full');
    const again = openAllowRules(dataDir);
    expect(again.list()).toMatchObject([{ botId: 'bot-a', scope }]);
    expect(rule !== 'full' && again.remove(rule.id)).toBe(true);
    expect(openAllowRules(dataDir).list()).toEqual([]);
  });

  it('drops anything off-shape on read, so a hand-edited file can only lose rules', () => {
    const dataDir = dir();
    writeFileSync(
      path.join(dataDir, ALLOW_RULES_FILE),
      JSON.stringify({
        rules: [
          { id: '00000000-0000-4000-8000-000000000001', botId: null, scope, createdAt: '2026-12-12T00:00:00.000Z' },
          { id: 'not-a-uuid', botId: null, scope, createdAt: '2026-12-12T00:00:00.000Z' },
          { id: '00000000-0000-4000-8000-000000000002', botId: null, scope: { kind: 'tool', tool: 'Bash', value: 'x' }, createdAt: '2026-12-12T00:00:00.000Z' },
          { id: '00000000-0000-4000-8000-000000000003', botId: null, scope, createdAt: '2026-12-12T00:00:00.000Z', extra: 1 },
        ],
      }),
    );
    expect(openAllowRules(dataDir).list()).toMatchObject([{ effect: 'allow' }]);
    writeFileSync(path.join(dataDir, ALLOW_RULES_FILE), '{broken');
    expect(openAllowRules(dataDir).list()).toEqual([]);
  });

  it('takes an Always allow rule that was saved with a key in it out of the file, and keeps the ones that hold a bot back', () => {
    const dataDir = dir();
    const key = `${['gh', 'p_'].join('')}${'a1B2'.repeat(9)}`;
    const file = path.join(dataDir, ALLOW_RULES_FILE);
    const rule = (n: number, value: string, effect: string) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, botId: null, scope: { ...scope, value }, effect, createdAt: '2026-12-12T00:00:00.000Z' });
    writeFileSync(file, JSON.stringify({ rules: [rule(1, `deploy ${key}`, 'allow'), rule(2, 'npm test', 'allow'), rule(3, 'npm publish', 'never')] }));
    expect(openAllowRules(dataDir).list().map((r) => r.scope.value)).toEqual(['npm test', 'npm publish']);
    expect(readFileSync(file, 'utf8')).not.toContain(key);
    expect(openAllowRules(dataDir).list()).toHaveLength(2);
    // A Never rule goes on holding the bot back.
    writeFileSync(file, JSON.stringify({ rules: [rule(1, `deploy ${key}`, 'never')] }));
    expect(openAllowRules(dataDir).list()).toHaveLength(1);
  });

  it('writes only the rules, nothing about the step that made them', () => {
    const dataDir = dir();
    openAllowRules(dataDir).add('bot-a', scope);
    const saved = JSON.parse(readFileSync(path.join(dataDir, ALLOW_RULES_FILE), 'utf8')) as { rules: unknown[] };
    expect(Object.keys(saved)).toEqual(['rules']);
    expect(Object.keys(saved.rules[0] as object).sort()).toEqual(['botId', 'createdAt', 'effect', 'id', 'scope']);
  });

  it('keeps Ask first rules beside Always allow ones, 20 of each (P12-L4)', () => {
    const dataDir = dir();
    const rules = openAllowRules(dataDir);
    const ask = rules.add('bot-a', scope, 'ask');
    const allow = rules.add('bot-a', scope);
    expect(ask).toMatchObject({ effect: 'ask' });
    expect(allow).toMatchObject({ effect: 'allow' });
    expect(openAllowRules(dataDir).list().map((r) => r.effect).sort()).toEqual(['allow', 'ask']);
    for (let i = 0; i < 19; i += 1) rules.add('bot-a', { kind: 'tool', tool: `Tool${i}`, value: '' }, 'ask');
    expect(rules.add('bot-a', { kind: 'tool', tool: 'OneMore', value: '' }, 'ask')).toBe('full');
    expect(rules.add('bot-a', { kind: 'tool', tool: 'OneMore', value: '' })).not.toBe('full');
  });

  it('drops a rule whose effect is not allow or ask', () => {
    const dataDir = dir();
    writeFileSync(
      path.join(dataDir, ALLOW_RULES_FILE),
      JSON.stringify({ rules: [{ id: '00000000-0000-4000-8000-000000000001', botId: null, scope, effect: 'deny', createdAt: '2026-12-12T00:00:00.000Z' }] }),
    );
    expect(openAllowRules(dataDir).list()).toEqual([]);
  });
});
