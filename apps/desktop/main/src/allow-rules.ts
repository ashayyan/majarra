import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MemoryAllowRules, moveIntoNow, scopeHoldsKey, type AllowRuleStore } from '@majarra/core';
import { allowRuleSchema, type AllowRule, type AllowRuleEffect, type AllowScope } from '@majarra/shared';

export const ALLOW_RULES_FILE = 'allow-rules.json';

function readRules(file: string): AllowRule[] {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { rules?: unknown };
    if (!Array.isArray(parsed.rules)) return [];
    const rules: AllowRule[] = [];
    for (const raw of parsed.rules) {
      // Rules saved before Ask first (P12-L4) have no effect; they were all Always allow.
      const withEffect = typeof raw === 'object' && raw !== null && !('effect' in raw) ? { ...raw, effect: 'allow' } : raw;
      const rule = allowRuleSchema.safeParse(withEffect);
      if (rule.success && !rules.some((r) => r.id === rule.data.id)) rules.push(rule.data);
    }
    return rules;
  } catch {
    return [];
  }
}

/**
 * Always allow (P12-L2) and Ask first (P12-L4) rules, up to 20 of each, in `dataDir/allow-rules.json`. A rule that fails the schema is
 * dropped on read, so a hand-edited file can only lose rules, never widen one. A save that fails
 * keeps the change for this session only. An Always allow rule that was saved with a key in it is taken out
 * of the file at once: no step matches it any more. Ask first and Never stay, as they hold a bot back.
 */
export function openAllowRules(dataDir: string): AllowRuleStore {
  const file = path.join(dataDir, ALLOW_RULES_FILE);
  const stored = readRules(file);
  const rules = stored.filter((rule) => rule.effect !== 'allow' || !scopeHoldsKey(rule.scope));
  const memory = new MemoryAllowRules({ rules });
  const save = () => {
    try {
      mkdirSync(dataDir, { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, `${JSON.stringify({ rules: memory.list() })}\n`);
      moveIntoNow(tmp, file);
    } catch {
      // Kept for this session; the next change tries the file again.
    }
  };
  if (rules.length < stored.length) save();
  return {
    list: () => memory.list(),
    add(botId: string | null, scope: AllowScope, effect: AllowRuleEffect = 'allow') {
      const before = memory.list().length;
      const rule = memory.add(botId, scope, effect);
      if (rule !== 'full' && memory.list().length !== before) save();
      return rule;
    },
    remove(id: string) {
      const removed = memory.remove(id);
      if (removed) save();
      return removed;
    },
  };
}
