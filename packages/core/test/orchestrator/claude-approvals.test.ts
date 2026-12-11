import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { RunEventPayload } from '@majarra/shared';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { closeReplayAdapters, replayAdapter } from '../claude/replay.js';

/** The real Claude path: ClaudeAdapter over recorded CLI streams, through the orchestrator (P1-B6b). */
let db: DatabaseSync;
let pushed: RunEventPayload[];
let threadId: string;

interface Row {
  [k: string]: unknown;
}
const all = (sql: string): Row[] => db.prepare(sql).all() as Row[];

function make(): Orchestrator {
  const threads = new ThreadStore(db);
  threadId = threads.create({ title: 'claude' }).id;
  return new Orchestrator({ db, threads, engine: replayAdapter(), onEvent: (p) => pushed.push(p) });
}

async function waitForApproval(): Promise<string> {
  for (let i = 0; i < 400; i += 1) {
    const ev = pushed.find((p) => p.event.type === 'approval_request');
    if (ev?.event.type === 'approval_request') return ev.event.approvalId;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('no approval request');
}

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  pushed = [];
});
afterEach(async () => {
  await closeReplayAdapters();
  db.close();
});

describe('Claude shell call through the permission prompt tool (P1-B6b)', () => {
  it('a recorded Claude Bash call becomes a pending approval, not a run', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await waitForApproval();

    expect(all('SELECT tool, risk_class, status FROM tool_run')).toEqual([
      { tool: 'Bash', risk_class: 'high', status: 'pending' },
    ]);
    expect(all('SELECT * FROM approval')).toEqual([]);
    orch.cancel(started.runId);
    await started.done;
  });

  it('Approve lets Claude run the tool and the tool_run ends at done', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await expect(orch.decide(await waitForApproval(), 'approve')).resolves.toBe('approved');
    await expect(started.done).resolves.toBe('done');

    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'done' }]);
    expect(all('SELECT decision, decided_by FROM approval')).toEqual([{ decision: 'approved', decided_by: 'user' }]);
  });

  it('Deny keeps the tool_run denied, even though Claude reports the denial as a tool result', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await expect(orch.decide(await waitForApproval(), 'deny')).resolves.toBe('denied');
    await expect(started.done).resolves.toBe('done');

    expect(all('SELECT status FROM tool_run')).toEqual([{ status: 'denied' }]);
  });

  it('tool results never reach the renderer, and seq stays contiguous', async () => {
    const orch = make();
    const started = orch.send({ threadId, text: 'approval' });
    await orch.decide(await waitForApproval(), 'approve');
    await started.done;

    const events = pushed.map((p) => p.event);
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i));
    expect(events.map((e) => e.type)).not.toContain('tool_result');
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
  });
});
