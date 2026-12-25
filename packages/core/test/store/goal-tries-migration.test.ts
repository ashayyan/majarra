import { describe, expect, it } from 'vitest';
import { MIGRATIONS, migrateDown, runMigrations } from '../../src/store/index.js';
import { brokenLinks, everyRow, fullV58, schemaText } from './full-v58.js';

const upTo = (version: number) => MIGRATIONS.filter((m) => m.version <= version);

describe('migration 65: how often a goal tries a step', () => {
  it('adds one column that old goals leave empty, and takes it away again', () => {
    const db = fullV58();
    runMigrations(db, upTo(64));
    const old = schemaText(db);
    const { goal_job: jobs, ...rest } = everyRow(db);
    expect(runMigrations(db, upTo(65))).toEqual([65]);
    const after = everyRow(db);
    expect(after).toMatchObject(rest);
    expect(after['goal_job']).toEqual(jobs?.map((job) => ({ ...(job as object), tries: null })));

    const set = (tries: number) => () => db.prepare('UPDATE goal_job SET tries = ?').run(tries);
    expect(set(0)).not.toThrow();
    expect(set(1000)).not.toThrow();
    expect(set(-1)).toThrow(/CHECK/);
    expect(set(1001)).toThrow(/CHECK/);

    expect(migrateDown(db, 64, upTo(65))).toEqual([65]);
    expect(schemaText(db)).toEqual(old);
    expect(brokenLinks(db)).toEqual([]);
    db.close();
  });
});
