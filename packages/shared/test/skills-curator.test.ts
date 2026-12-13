import { describe, expect, it } from 'vitest';
import { ipcRequestSchemas, SKILL_IDLE_STATES } from '../src/index.js';

describe('skill curator channels (P8-B4)', () => {
  it('takes a skill by name and bot, nothing more', () => {
    for (const channel of ['skills.archive', 'skills.unarchive', 'skills.keepActive', 'skills.undo'] as const) {
      const schema = ipcRequestSchemas[channel];
      expect(schema.safeParse({ name: 'weekly-report', botId: null }).success).toBe(true);
      expect(schema.safeParse({ name: 'weekly-report', botId: 'suhail' }).success).toBe(true);
      expect(schema.safeParse({ name: '../etc', botId: null }).success).toBe(false);
      expect(schema.safeParse({ name: 'weekly-report', botId: null, allowedTools: ['shell'] }).success).toBe(false);
    }
    expect(ipcRequestSchemas['skills.curator'].safeParse({}).success).toBe(true);
    expect(ipcRequestSchemas['skills.curator'].safeParse({ archiveAll: true }).success).toBe(false);
  });

  it('lists archived skills only when asked', () => {
    expect(ipcRequestSchemas['skills.list'].safeParse({ botId: null }).success).toBe(true);
    expect(ipcRequestSchemas['skills.list'].safeParse({ botId: null, archived: true }).success).toBe(true);
    expect(ipcRequestSchemas['skills.list'].safeParse({ botId: null, archived: 'yes' }).success).toBe(false);
    expect(SKILL_IDLE_STATES).toEqual(['active', 'stale', 'due']);
  });
});
