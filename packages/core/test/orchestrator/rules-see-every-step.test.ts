/**
 * The person's Never and Ask first rules hold for the steps an engine runs without asking too: a
 * read in the folder, a command that only looks. The steps no rule names still raise no card.
 */
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { AllowRuleEffect, AllowScope, RunEventPayload } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenAiCompatEngine } from '../../src/engines/api/openai-compat.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { Orchestrator, type OrchestratorOptions } from '../../src/orchestrator/orchestrator.js';
import { ANY, MemoryAllowRules } from '../../src/policy/always-allow.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { fakeFetch, sse, type FakeFetchLog } from '../api/recorded.js';
import { workspaceOn } from '../api/workspace.js';

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let base: string;
let folder: string;
let pushed: RunEventPayload[];
let log: FakeFetchLog[];
let requests: EngineRunRequest[];

beforeEach(async () => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  pushed = [];
  log = [];
  requests = [];
  base = await realpath(await mkdtemp(path.join(tmpdir(), 'majarra-rules-')));
  folder = path.join(base, 'work');
  await mkdir(folder);
  await writeFile(path.join(folder, 'payroll.txt'), 'SALARY 9000');
});
afterEach(async () => {
  db.close();
  await rm(base, { recursive: true, force: true });
});

/** A model behind an API that reads payroll.txt once and then ends its turn. */
function reader(): EngineAdapter {
  let n = 0;
  const engine = new OpenAiCompatEngine({
    id: 'openai',
    provider: { id: 'openai', baseUrl: 'https://api.openai.com/v1', place: 'cloud', apiKey: () => Promise.resolve('sk-test'), defaultModel: 'gpt-4.1-mini', billing: 'list_price' },
    workspace: workspaceOn(folder).tools,
    fetch: fakeFetch('openai', {
      log,
      reply: () => {
        n += 1;
        if (n > 1) return { lines: sse('openai', [{ content: 'Done.' }]) };
        return { lines: sse('openai', [{ toolCalls: [{ index: 0, id: 'c1', name: 'Read', args: '{"file_path":"payroll.txt"}' }] }, { finish: 'tool_calls' }]) };
      },
    }),
  });
  const start = engine.start.bind(engine);
  engine.start = (request, signal) => {
    requests.push(request);
    return start(request, signal);
  };
  return engine;
}

const make = (extra: Partial<OrchestratorOptions> = {}): Orchestrator =>
  new Orchestrator({
    db,
    threads,
    engine: reader(),
    onEvent: (p) => pushed.push(p),
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    workspaceDirs: [folder],
    ...extra,
  });

const saved = (effect: AllowRuleEffect, scope: AllowScope, botId: string | null = ANY): MemoryAllowRules => {
  const rules = new MemoryAllowRules();
  rules.add(botId, scope, effect);
  return rules;
};
const cards = (): number => pushed.filter((p) => p.event.type === 'approval_request').length;
const decided = (): unknown[] => db.prepare('SELECT decided_by AS by FROM approval').all().map((r) => r['by']);
const read: AllowScope = { kind: 'tool', tool: 'Read', value: '' };

describe.each(['ask_risky', 'full_access'] as const)('a rule at %s', (mode) => {
  const chat = (botId?: string): string => threads.create({ title: 't', mode, ...(botId !== undefined && { botId }) }).id;

  it.each([read, { ...read, tool: ANY }])('Never keeps a quiet read from the model: %j', async (scope) => {
    const allowRules = saved('never', scope);
    const ruleId = allowRules.list()[0]?.id;
    const threadId = chat();
    await expect(make({ allowRules }).send({ threadId, text: 'who earns what' }).done).resolves.toBe('done');
    expect(JSON.stringify(log.map((l) => l.body))).not.toContain('SALARY');
    expect(decided()).toEqual([`never:${ruleId}`]);
    expect(cards()).toBe(0);
    // The window hears which rule stopped the step while it runs, and reads it again with the chat.
    const step = pushed.map((p) => p.event).find((e) => e.type === 'tool_call');
    expect(pushed.map((p) => p.event).filter((e) => e.type === 'tool_refused')).toMatchObject([{ toolCallId: step?.toolCallId, never: { ruleId } }]);
    expect(pushed.map((p) => p.event.seq)).toEqual(pushed.map((_, i) => i));
    expect(threads.get(threadId)?.messages.flatMap((m) => m.tools ?? [])).toMatchObject([{ status: 'denied', never: { ruleId } }]);
  });

  it('a step stopped before rules were named says only that a Never rule stopped it', async () => {
    const threadId = chat();
    await make({ allowRules: saved('never', read) }).send({ threadId, text: 'x' }).done;
    db.exec("UPDATE approval SET decided_by = 'never'");
    expect(threads.get(threadId)?.messages.flatMap((m) => m.tools ?? [])).toMatchObject([{ status: 'denied', never: { ruleId: null } }]);
  });

  it('Never for a bot holds in its own chat', async () => {
    const botId = bots.create({ name: 'Pay', avatar: 'sky' }).id;
    await make({ allowRules: saved('never', read, botId) }).send({ threadId: chat(botId), text: 'x' }).done;
    expect(JSON.stringify(log.map((l) => l.body))).not.toContain('SALARY');
  });

  it('Ask first asks before a quiet read', async () => {
    const run = make({ allowRules: saved('ask', read), approvalTimeoutMs: 20 }).send({ threadId: chat(), text: 'x' });
    await run.done;
    expect(cards()).toBe(1);
    expect(JSON.stringify(log.map((l) => l.body))).not.toContain('SALARY');
  });

  it('a read no rule names goes ahead with no card', async () => {
    await make({ allowRules: saved('never', { kind: 'command', tool: ANY, value: 'git push' }) }).send({ threadId: chat(), text: 'x' }).done;
    expect(JSON.stringify(log.at(-1)?.body)).toContain('SALARY 9000');
    expect(cards()).toBe(0);
    expect(decided()).toEqual(['policy']);
  });

  it.each([
    ['another bot’s rule', saved('never', read, '44444444-4444-4444-8444-444444444444')],
    ['a rule for a connected app, whose steps are always sent', saved('never', { kind: 'tool', tool: 'mcp__gmail__send_email', value: '' })],
    ['an Always allow', saved('allow', read, null)],
  ])('%s leaves the engine as it is', async (_name, allowRules) => {
    await make({ allowRules }).send({ threadId: chat(), text: 'x' }).done;
    expect(requests[0]?.askEveryTool).toBeUndefined();
  });

  it('rules that cannot be read send every step', async () => {
    const allowRules = new MemoryAllowRules();
    allowRules.list = () => {
      throw new Error('file gone');
    };
    await make({ allowRules, approvalTimeoutMs: 20 }).send({ threadId: chat(), text: 'x' }).done;
    expect(requests[0]?.askEveryTool).toBe(true);
    expect(JSON.stringify(log.map((l) => l.body))).not.toContain('SALARY');
  });
});
