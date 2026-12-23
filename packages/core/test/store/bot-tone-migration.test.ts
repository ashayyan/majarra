import { describe, expect, it } from 'vitest';
import { BotStore, MIGRATIONS, currentVersion, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';

/** English only (2026-12-24): the two Arabic tones are gone; bots that had one take the default. */
describe('migration 58: bot tones', () => {
  it('clears the two old tones, keeps brief and null, and goes back down', () => {
    const upTo = MIGRATIONS.findIndex((m) => m.name === 'bot-tones') + 1;
    expect(MIGRATIONS[upTo - 1]?.version).toBe(58);
    const db = openDatabase(':memory:');
    runMigrations(db, MIGRATIONS.slice(0, upTo - 1));
    const add = db.prepare(
      `INSERT INTO bot (id, name, avatar, role_prompt, engine, approval_level, tone, created_at, updated_at)
       VALUES (?, ?, 'sky', '', 'claude', 'ask_risky', ?, 'x', 'x')`,
    );
    const tones = [['formal', 'fusha'], ['gulf', 'khaleeji'], ['short', 'brief'], ['plain', null]] as const;
    for (const [id, tone] of tones) add.run(id, id, tone);

    runMigrations(db, MIGRATIONS.slice(0, upTo));
    expect(Object.fromEntries(new BotStore(db).list().map((b) => [b.id, b.tone]))).toEqual({ formal: null, gulf: null, short: 'brief', plain: null });

    expect(migrateDown(db, 57, MIGRATIONS.slice(0, upTo))).toEqual([58]);
    expect(currentVersion(db)).toBe(57);
    expect(db.prepare("SELECT tone FROM bot WHERE id = 'short'").get()).toEqual({ tone: 'brief' });
    db.close();
  });
});
