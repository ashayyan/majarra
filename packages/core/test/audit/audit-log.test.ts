import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { AuditLog } from '../../src/audit/audit-log.js';
import { FakeEngine } from '../../src/engines/fake-engine.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { createRedactor } from '../../src/secrets/redact.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { SEEDED_TOKENS, VAULT_VALUE } from '../secrets/seeded-secrets.js';

let db: DatabaseSync;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

const NOW = new Date('2026-12-11T10:00:00.000Z');

describe('AuditLog (P4-B3)', () => {
  it('appends redacted, one-line, bounded summaries and pages newest first', () => {
    const audit = new AuditLog({ db, now: () => NOW, redactor: createRedactor(() => [VAULT_VALUE]) });
    const [, gh] = SEEDED_TOKENS.find(([k]) => k === 'github-token') ?? ['', ''];
    expect(audit.record({ kind: 'tool_call', summary: `Bash:\n  git push https://${gh}@github.com/o/r` })).toBe(true);
    expect(audit.record({ kind: 'secret_put', summary: 'deploy-key' })).toBe(true);
    expect(audit.record({ kind: 'bot_change', botId: 'b1', summary: `created: ${VAULT_VALUE}` })).toBe(true);
    expect(audit.record({ kind: 'room_change', roomId: 'r1', summary: 'x'.repeat(900) })).toBe(true);

    const first = audit.list({ limit: 2 });
    expect(first.hasMore).toBe(true);
    expect(first.events.map((e) => e.kind)).toEqual(['room_change', 'bot_change']);
    expect(first.events[0]?.summary).toHaveLength(500);
    expect(first.events[1]).toEqual({
      id: 3,
      at: NOW.toISOString(),
      kind: 'bot_change',
      threadId: null,
      runId: null,
      botId: 'b1',
      roomId: null,
      summary: 'created: ‹secret:vault›',
    });
    const second = audit.list({ limit: 2, before: first.events[1]?.id });
    expect(second.hasMore).toBe(false);
    expect(second.events.map((e) => e.summary)).toEqual(['deploy-key', 'Bash: git push https://‹secret:github-token›@github.com/o/r']);
    expect(JSON.stringify(db.prepare('SELECT * FROM audit_event').all())).not.toContain(gh);
  });

  it('fills a run entry’s thread and bot from the run row', () => {
    const audit = new AuditLog({ db });
    const threadId = new ThreadStore(db).create({ title: 't' }).id;
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', ?, 'fake', 'done', 'x')").run(threadId);
    audit.record({ kind: 'run_stop', runId: 'r', summary: 'cancelled' });
    expect(audit.list({ limit: 1 }).events[0]).toMatchObject({ threadId, runId: 'r', botId: null });
  });

  it('the table refuses UPDATE and DELETE', () => {
    new AuditLog({ db }).record({ kind: 'secret_delete', summary: 'old-key' });
    expect(() => db.exec("UPDATE audit_event SET summary = 'tampered'")).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM audit_event')).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM audit_event WHERE id = 1')).toThrow(/append-only/);
    expect(db.prepare('SELECT summary FROM audit_event').all()).toEqual([{ summary: 'old-key' }]);
  });

  it('never throws: a failed write answers false', () => {
    const audit = new AuditLog({ db });
    db.close();
    expect(audit.record({ kind: 'tool_call', summary: 'x' })).toBe(false);
    db = openDatabase(':memory:');
  });
});

describe('Orchestrator audit events (P4-B3)', () => {
  async function run(text: string, decide?: 'approve' | 'deny'): Promise<{ kind: string; summary: string }[]> {
    const threads = new ThreadStore(db);
    const threadId = threads.create({ title: 't' }).id;
    let approvalId: string | null = null;
    const orch = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine(),
      audit: new AuditLog({ db }),
      onEvent: (p) => {
        if (p.event.type === 'approval_request') approvalId = p.event.approvalId;
      },
    });
    const started = orch.send({ threadId, text });
    if (decide) {
      for (let i = 0; i < 200 && approvalId === null; i += 1) await new Promise((r) => setTimeout(r, 5));
      await orch.decide(approvalId ?? '', decide);
    } else {
      await new Promise((r) => setTimeout(r, 20));
      orch.cancel(started.runId);
    }
    await started.done;
    return db.prepare('SELECT kind, summary FROM audit_event ORDER BY id').all() as { kind: string; summary: string }[];
  }

  it('records the tool call and the decision', async () => {
    expect(await run('approval', 'approve')).toEqual([
      { kind: 'tool_call', summary: 'shell: dir' },
      { kind: 'approval_decision', summary: 'shell: approved by user' },
    ]);
  });

  it('records a cancelled run as a run stop', async () => {
    expect(await run('slow')).toEqual([{ kind: 'run_stop', summary: 'cancelled' }]);
  });
});

describe('AuditLog filters, export window and live listener (P4-F1)', () => {
  function seed(audit: AuditLog): void {
    audit.record({ kind: 'tool_call', botId: 'b1', summary: 'Bash: ls' }); // 1
    audit.record({ kind: 'approval_decision', botId: 'b1', summary: 'Bash: approved by user' }); // 2
    audit.record({ kind: 'tool_call', botId: 'b2', summary: 'Read: a.md' }); // 3
    audit.record({ kind: 'secret_put', summary: 'openai' }); // 4
    audit.record({ kind: 'bot_change', botId: 'b1', summary: 'created: Rawi' }); // 5
    audit.record({ kind: 'tool_call', botId: 'b1', summary: 'Bash: pwd' }); // 6
  }

  it('pages only the kinds and the bot asked for, still `limit` matching entries a page', () => {
    const audit = new AuditLog({ db });
    seed(audit);
    const tools = audit.list({ limit: 2, kinds: ['tool_call'] });
    expect(tools.events.map((e) => e.id)).toEqual([6, 3]);
    expect(tools.hasMore).toBe(true);
    expect(audit.list({ limit: 2, kinds: ['tool_call'], before: 3 })).toMatchObject({ events: [{ id: 1 }], hasMore: false });
    expect(audit.list({ limit: 10, botId: 'b1' }).events.map((e) => e.id)).toEqual([6, 5, 2, 1]);
    expect(audit.list({ limit: 10, botId: 'b1', kinds: ['tool_call', 'approval_decision'] }).events.map((e) => e.id)).toEqual([6, 2, 1]);
    expect(audit.list({ limit: 10, botId: 'nobody' })).toEqual({ events: [], hasMore: false });
    // A quote in a bot id is a value, not SQL.
    expect(audit.list({ limit: 10, botId: "b1' OR 1=1 --" }).events).toEqual([]);
  });

  it('reads an export window, both ends included, newest first and capped', () => {
    const audit = new AuditLog({ db });
    seed(audit);
    expect(audit.range({ from: 2, through: 5, max: 100 }).map((e) => e.id)).toEqual([5, 4, 3, 2]);
    expect(audit.range({ from: 1, through: 6, max: 100, kinds: ['tool_call'], botId: 'b1' }).map((e) => e.id)).toEqual([6, 1]);
    expect(audit.range({ from: 1, through: 6, max: 2 }).map((e) => e.id)).toEqual([6, 5]);
  });

  it('hands each stored entry, redacted, to onRecord; a throwing listener changes nothing', () => {
    const seen: unknown[] = [];
    const audit = new AuditLog({
      db,
      now: () => NOW,
      redactor: createRedactor(() => [VAULT_VALUE]),
      onRecord: (e) => seen.push(e),
    });
    audit.record({ kind: 'bot_change', botId: 'b1', summary: `created: ${VAULT_VALUE}` });
    expect(seen).toEqual([
      { id: 1, at: NOW.toISOString(), kind: 'bot_change', threadId: null, runId: null, botId: 'b1', roomId: null, summary: 'created: ‹secret:vault›' },
    ]);
    expect(seen[0]).toEqual(audit.list({ limit: 1 }).events[0]);

    const loud = new AuditLog({
      db,
      onRecord: () => {
        throw new Error('window gone');
      },
    });
    expect(loud.record({ kind: 'secret_delete', summary: 'old' })).toBe(true);
    expect(loud.list({ limit: 1 }).events[0]?.summary).toBe('old');
  });
});
