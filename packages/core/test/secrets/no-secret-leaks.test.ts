/**
 * P4-B3 acceptance: a seeded secret (a vault value, and each token shape) never appears in
 * tool_run, approval, audit_event, tool.get, run events sent to the renderer, or the summary
 * job's input and stored index.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, EngineEventBody, RunEventPayload } from '@majarra/shared';
import { AuditLog } from '../../src/audit/audit-log.js';
import { BackgroundQueue } from '../../src/background/background-queue.js';
import { ContextBudgeter } from '../../src/context/context-budgeter.js';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { createRedactor } from '../../src/secrets/redact.js';
import { SecretStore, type SecretCipher } from '../../src/secrets/secret-store.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { SEEDED_TOKENS, VAULT_VALUE } from './seeded-secrets.js';

const cipher: SecretCipher = {
  isAvailable: async () => true,
  encrypt: async (plain) => Buffer.from(`v10${Buffer.from(plain).toString('hex')}`),
  decrypt: async (blob) => ({ value: Buffer.from(blob.subarray(3).toString(), 'hex').toString(), shouldReEncrypt: false }),
};

/** Every secret the tests seed: the vault value, each token, and the values of its assignments. */
const SECRETS = [VAULT_VALUE, ...SEEDED_TOKENS.map(([, token]) => token)];
/** Texts that carry them, one per tool call. */
const CONTEXTS = [`deploy --flag ${VAULT_VALUE}`, ...SEEDED_TOKENS.map(([, , context]) => context)];

let db: DatabaseSync;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

function dump(table: string): string {
  return JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all());
}

function expectClean(text: string, where: string): void {
  for (const secret of SECRETS) {
    if (text.includes(secret)) throw new Error(`${where} holds a seeded secret`);
    // Nor any long piece of one (a cut marker must never leave half a token behind).
    for (const piece of secret.match(/[A-Za-z0-9]{12,}/g) ?? []) {
      if (text.includes(piece)) throw new Error(`${where} holds part of a seeded secret`);
    }
  }
}

const emit = (event: EngineEventBody) => ({ kind: 'emit', event }) as const;

/** One run that calls a tool per context, each needing approval with the context as summary. */
function leakyScript(): FakeScript {
  const steps: FakeScript[number][] = [];
  CONTEXTS.forEach((context, i) => {
    steps.push(emit({ type: 'tool_call', toolCallId: `tc-${i}`, name: 'Bash', input: { command: context, env: { API_TOKEN: VAULT_VALUE } } }));
  });
  steps.push({
    kind: 'approval',
    request: { type: 'approval_request', approvalId: 'ap', toolCallId: 'tc-0', tool: 'Bash', summary: CONTEXTS.join('\n'), risk: 'high' },
    approved: [emit({ type: 'result', status: 'completed' })],
    denied: [emit({ type: 'error', code: 'UNKNOWN', message: `stderr: ${CONTEXTS.join(' ')}`.slice(0, 2000), retryable: false })],
  });
  return steps;
}

describe('no seeded secret leaks (P4-B3)', () => {
  it('tool_run, approval, audit_event, tool.get and run events hold no secret', async () => {
    const secrets = new SecretStore({ db, cipher });
    await secrets.open();
    await secrets.put('deploy-key', VAULT_VALUE);
    const redactor = createRedactor(() => secrets.knownValues());
    const audit = new AuditLog({ db, redactor });
    const threads = new ThreadStore(db, { redactor });
    const pushed: RunEventPayload[] = [];
    const orch = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine({ scripts: { leaky: leakyScript() } }),
      onEvent: (p) => pushed.push(p),
      redactor,
      audit,
    });
    const threadId = threads.create({ title: 'leak test' }).id;
    const run = orch.send({ threadId, text: 'leaky' });
    for (let i = 0; i < 200 && !pushed.some((p) => p.event.type === 'approval_request'); i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    const approval = pushed.find((p) => p.event.type === 'approval_request');
    if (approval?.event.type !== 'approval_request') throw new Error('no approval');
    expectClean(JSON.stringify(orch.pendingApprovals(threadId)), 'approval.listPending');
    await orch.decide(approval.event.approvalId, 'deny');
    await run.done;

    const toolRuns = db.prepare('SELECT id, input_json FROM tool_run').all() as { id: string; input_json: string }[];
    expect(toolRuns).toHaveLength(CONTEXTS.length);
    expectClean(dump('tool_run'), 'tool_run');
    expectClean(dump('approval'), 'approval');
    expectClean(dump('audit_event'), 'audit_event');
    expectClean(JSON.stringify(pushed), 'run events');
    for (const t of toolRuns) expectClean(JSON.stringify(threads.toolDetail(t.id)), 'tool.get');
    expectClean(JSON.stringify(threads.get(threadId)), 'thread.get tool targets');
    // Stored inputs stay valid JSON with the markers in place.
    for (const t of toolRuns) expect(t.input_json).toContain('‹secret:');
    expect(JSON.parse(toolRuns[0]?.input_json ?? '')).toEqual({
      command: 'deploy --flag ‹secret:vault›',
      env: { API_TOKEN: '‹secret:token›' },
    });

    const kinds = db.prepare('SELECT kind FROM audit_event ORDER BY id').all() as { kind: string }[];
    expect(kinds.filter((k) => k.kind === 'tool_call')).toHaveLength(CONTEXTS.length);
    expect(kinds.map((k) => k.kind)).toContain('approval_decision');
  });

  it('under just_do_it (P2-B8) the policy auto-allow and the floor ask both store redacted and are audited', async () => {
    const secrets = new SecretStore({ db, cipher });
    await secrets.open();
    await secrets.put('deploy-key', VAULT_VALUE);
    const redactor = createRedactor(() => secrets.knownValues());
    const threads = new ThreadStore(db, { redactor });
    const bots = new BotStore(db);
    const gated = (id: string, tool: string, input: unknown, summary: string): FakeScript[number][] => [
      emit({ type: 'tool_call', toolCallId: id, name: tool, input }),
      {
        kind: 'approval',
        request: { type: 'approval_request', approvalId: `ap-${id}`, toolCallId: id, tool, summary, risk: 'medium' },
        approved: [{ kind: 'tool_result', toolCallId: id, status: 'done' }],
        denied: [],
      },
    ];
    const script: FakeScript = [
      // Medium, inside nothing risky: the policy allows it without a card.
      ...gated('todo', 'TodoWrite', { todos: [{ content: `rotate ${VAULT_VALUE}`, status: 'pending' }] }, `todo ${VAULT_VALUE}`),
      // A credential folder: the floor still asks.
      ...gated('keys', 'list_files', { path: '/home/u/.ssh', note: CONTEXTS.join(' ') }, `list ${CONTEXTS.join(' ')}`),
      emit({ type: 'result', status: 'completed' }),
    ];
    const pushed: RunEventPayload[] = [];
    const orch = new Orchestrator({
      db,
      threads,
      engine: new FakeEngine({ scripts: { jdi: script } }),
      onEvent: (p) => pushed.push(p),
      threadConfigFor: (id) => bots.threadConfig(id),
      workspaceDirs: ['/home/u/majarra/workspace'],
      redactor,
      audit: new AuditLog({ db, redactor }),
    });
    const botId = bots.create({ name: 'Doer', avatar: 'sky', approvalLevel: 'just_do_it' }).id;
    const threadId = threads.create({ title: 't', botId }).id;
    const run = orch.send({ threadId, text: 'jdi' });
    for (let i = 0; i < 400 && !pushed.some((p) => p.event.type === 'approval_request'); i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    const cards = pushed.flatMap((p) => (p.event.type === 'approval_request' ? [p.event] : []));
    expect(cards.map((c) => c.toolCallId)).toEqual(['keys']);
    expectClean(JSON.stringify(orch.pendingApprovals(threadId)), 'approval.listPending');
    await orch.decide(cards[0]?.approvalId ?? '', 'deny');
    await run.done;

    expectClean(dump('tool_run'), 'tool_run');
    expectClean(dump('audit_event'), 'audit_event');
    expectClean(JSON.stringify(pushed), 'run events');
    const audits = db.prepare("SELECT summary FROM audit_event WHERE kind = 'approval_decision' ORDER BY id").all();
    expect(audits).toEqual([{ summary: 'TodoWrite: approved by policy' }, { summary: 'list_files: denied by user' }]);
  });

  it('tool.get redacts vault values in rows stored before P4-B3', async () => {
    const secrets = new SecretStore({ db, cipher });
    await secrets.open();
    await secrets.put('deploy-key', VAULT_VALUE);
    const threads = new ThreadStore(db, { redactor: createRedactor(() => secrets.knownValues()) });
    const threadId = threads.create({ title: 'old' }).id;
    db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at) VALUES ('r', ?, 'fake', 'done', 'x')").run(threadId);
    db.prepare(
      "INSERT INTO tool_run (id, run_id, tool, input_json, status, created_at, updated_at) VALUES ('old', 'r', 'Bash', ?, 'done', 'x', 'x')",
    ).run(JSON.stringify({ command: `curl -u me:${VAULT_VALUE} https://x` }));
    const detail = threads.toolDetail('old');
    expectClean(JSON.stringify(detail), 'tool.get');
    expect(detail?.input).toContain('‹secret:vault›');
  });

  it('the summary job input and stored index hold no secret', async () => {
    const secrets = new SecretStore({ db, cipher });
    await secrets.open();
    await secrets.put('deploy-key', VAULT_VALUE);
    const redactor = createRedactor(() => secrets.knownValues());
    const threads = new ThreadStore(db);
    const threadId = threads.create({ title: 'long' }).id;
    const insert = db.prepare("INSERT INTO message (id, thread_id, role, text, created_at) VALUES (?, ?, ?, ?, '2026-12-11T10:00:00.000Z')");
    const texts = [...CONTEXTS, ...Array.from({ length: 40 }, (_, i) => `filler ${i} ${'words to fill the history '.repeat(20)}`)];
    texts.forEach((text, i) => insert.run(`m${String(i).padStart(3, '0')}`, threadId, i % 2 === 0 ? 'user' : 'assistant', text));

    const budgeter = new ContextBudgeter({ db, capTokens: 2000, redactor });
    const plan = budgeter.prepareSummary(threadId);
    if (plan === null) throw new Error('expected a summary plan');
    expectClean(JSON.stringify(plan), 'summary plan (fold and index)');
    expectClean(budgeter.summaryRequest(plan).prompt, 'summary prompt');

    // And through the queue: what the small model is sent.
    const requests: EngineRunRequest[] = [];
    const inner = new FakeEngine({
      scripts: { plain: [emit({ type: 'text_delta', text: 'SUMMARY:\nok\nDECISIONS:\n' }), emit({ type: 'result', status: 'completed' })] },
    });
    const recording: EngineAdapter = {
      id: inner.id,
      detect: () => inner.detect(),
      send: () => Promise.resolve(),
      start: (request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> => {
        requests.push(request);
        return inner.start(request, signal);
      },
    };
    // Without its own redactor the queue still masks token shapes; the budgeter masked the vault value.
    const queue = new BackgroundQueue({ db, engine: recording, summaries: budgeter });
    queue.runCompleted({ threadId, runId: 'none' });
    await queue.idle();
    await queue.closeAll();
    expect(requests.length).toBeGreaterThan(0);
    for (const r of requests) expectClean(r.prompt, 'background job prompt');
    expectClean(dump('thread_summary'), 'thread_summary');
  });
});
