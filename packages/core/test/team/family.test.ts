/**
 * The chat family: one walk over helper, role and handoff chats, and what hangs on it: the
 * machine a chat's helpers run on, whose end closes a God mode session, and the waiting cards.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { EngineEvent, TeamRole } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { MachineStore } from '../../src/machines/machine-store.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { BotStore, ThreadStore, openDatabase, runMigrations } from '../../src/store/index.js';
import { Delegator } from '../../src/team/delegate.js';
import { ChatFamily, FAMILY_SQL } from '../../src/team/family.js';
import { Handoff } from '../../src/team/handoff.js';

const AT = '2026-12-24T10:00:00.000Z';
const done = { kind: 'emit', event: { type: 'result', status: 'completed' } } as const;
const answer: FakeScript = [{ kind: 'emit', event: { type: 'text_delta', text: 'ok' } }, done];
const ask: FakeScript = [
  { kind: 'emit', event: { type: 'tool_call', toolCallId: 'pay', name: 'Bash', input: { command: 'rm -rf x' } } },
  {
    kind: 'approval',
    request: { type: 'approval_request', approvalId: 'ap', toolCallId: 'pay', tool: 'Bash', summary: 'rm -rf x', risk: 'high' },
    approved: [],
    denied: [],
  },
  done,
];

/** Keeps what each turn was asked to run with. */
class Recorder implements EngineAdapter {
  readonly id = 'fake';
  readonly seen: EngineRunRequest[] = [];
  readonly #inner = new FakeEngine({ scripts: { ask } });
  detect = () => this.#inner.detect();
  send = (...args: Parameters<EngineAdapter['send']>) => this.#inner.send(...args);
  engineIdFor = (engine: string | undefined): string => engine ?? 'claude';
  start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    this.seen.push(request);
    if (request.prompt === 'ask') return this.#inner.start(request, signal);
    return new FakeEngine({ scripts: { [request.prompt]: answer } }).start(request, signal);
  }
}

let db: DatabaseSync;
let threads: ThreadStore;
let bots: BotStore;
let engine: Recorder;
let family: ChatFamily;
let machines: MachineStore;
let orchestrator: Orchestrator;
let ended: string[];
let ids = 0;

beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  bots = new BotStore(db);
  engine = new Recorder();
  family = new ChatFamily(db);
  machines = new MachineStore(db);
  ended = [];
  orchestrator = new Orchestrator({
    db,
    threads,
    engine,
    onEvent: () => undefined,
    threadConfigFor: (id) => bots.threadConfig(id),
    threadChoiceFor: (id) => threads.choice(id),
    onRunEnded: ({ threadId }) => ended.push(threadId),
  });
});
afterEach(() => db.close());

const chat = (title: string, botId?: string): string => threads.create({ title, ...(botId !== undefined && { botId }) }).id;

function helper(parent: string, child: string): void {
  db.prepare(
    "INSERT INTO delegate_task (id, parent_thread_id, child_thread_id, title, status, created_at, updated_at) VALUES (?, ?, ?, 'Part', 'running', ?, ?)",
  ).run(`d${String(++ids)}`, parent, child, AT, AT);
}

function handoff(from: string, to: string): void {
  db.prepare("INSERT INTO bot_handoff (id, from_thread_id, to_thread_id, to_bot_id, title, created_at) VALUES (?, ?, ?, 'b', 'Task', ?)").run(
    `h${String(++ids)}`,
    from,
    to,
    AT,
  );
}

/** A team run on a chat with a role chat per label. */
function roles(top: string, labels: Readonly<Record<string, string>>, startedAt = AT): void {
  const id = `x${String(++ids)}`;
  db.prepare("INSERT INTO model_team_run (id, thread_id, status, started_at) VALUES (?, ?, 'running', ?)").run(id, top, startedAt);
  Object.entries(labels).forEach(([label, threadId], position) => {
    const role: Partial<TeamRole> = { label };
    db.prepare(
      "INSERT INTO model_team_role_run (team_run_id, position, stage, role_json, thread_id, estimate_json, status, state) VALUES (?, ?, ?, ?, ?, '{}', 'running', 'working')",
    ).run(id, position, position, JSON.stringify(role), threadId);
  });
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(check()).toBe(true);
}

describe('the walk', () => {
  it("topChat of a role's helper is the team's chat", () => {
    const [top, planner, part, deeper] = [chat('Top'), chat('Planner'), chat('Part'), chat('Deeper')];
    roles(top, { Planner: planner });
    helper(planner, part);
    helper(part, deeper);
    for (const id of [planner, part, deeper]) expect(family.topChat(id)).toBe(top);
    expect(family.topChat(top)).toBe(top);
    expect(family.isTop(top)).toBe(true);
    expect(family.isTop(part)).toBe(false);
    expect([top, planner, part, deeper].map((id) => family.helperDepth(id))).toEqual([0, 0, 1, 2]);
    expect(family.parentsOf(deeper)).toEqual([part, planner, top]);
    expect(family.topChat('gone')).toBe('gone');
  });

  it('covers follows a handoff down and never up', () => {
    const [top, planner, handed, below] = [chat('Top'), chat('Planner'), chat('Handed'), chat('Below')];
    roles(top, { Planner: planner });
    handoff(planner, handed);
    helper(handed, below);
    for (const id of [top, planner, handed, below]) expect(family.covers(top, id)).toBe(true);
    expect(family.covers(handed, top)).toBe(false);
    expect(family.covers(below, handed)).toBe(false);
    // A handed chat is the person's own chat with that bot, so the walk up to the top stops at it.
    expect(family.topChat(below)).toBe(handed);
    expect(family.descendants(top)).toEqual([
      { threadId: planner, kind: 'role', roleLabel: 'Planner' },
      { threadId: handed, kind: 'handoff', roleLabel: 'Planner' },
      { threadId: below, kind: 'helper', roleLabel: 'Planner' },
    ]);
    expect(family.descendants(top, { handoffs: false }).map((m) => m.threadId)).toEqual([planner]);
  });

  it('names a role chat used by two team runs once, as the newest run calls it', () => {
    const [top, role] = [chat('Top'), chat('Role')];
    roles(top, { Builder: role }, '2026-12-23T10:00:00.000Z');
    roles(top, { Maker: role }, AT);
    expect(family.descendants(top)).toEqual([{ threadId: role, kind: 'role', roleLabel: 'Maker' }]);
  });

  it('gives the helpers under some chats that started since a time, with the role they work for', () => {
    const [role, early, late, below] = [chat('Role'), chat('Early'), chat('Late'), chat('Below')];
    helper(role, early);
    helper(role, late);
    helper(late, below);
    db.prepare("UPDATE delegate_task SET created_at = '2020-01-01' WHERE child_thread_id = ?").run(early);
    expect(family.helpersUnder([{ threadId: role, roleLabel: 'Builder' }], AT)).toEqual([
      { threadId: late, kind: 'helper', roleLabel: 'Builder' },
      { threadId: below, kind: 'helper', roleLabel: 'Builder' },
    ]);
    helper(below, role);
    expect(family.helpersUnder([{ threadId: role, roleLabel: null }], AT)).toHaveLength(2);
  });

  it('a cycle in the rows ends', () => {
    const [a, b, c] = [chat('A'), chat('B'), chat('C')];
    helper(a, b);
    helper(b, a);
    handoff(b, c);
    roles(c, { Loop: a });
    expect(family.descendants(a).map((m) => m.threadId)).toEqual([b, c]);
    expect(family.parentsOf(a).sort()).toEqual([b, c].sort());
    expect(family.topChat(a)).toBe(b);
    expect(family.covers(a, c)).toBe(true);
  });

  it('stops after 20 levels', () => {
    const chain = Array.from({ length: 25 }, (_, i) => chat(`Level ${String(i)}`));
    chain.slice(1).forEach((id, i) => helper(chain[i] as string, id));
    expect(family.descendants(chain[0] as string)).toHaveLength(20);
    expect(family.parentsOf(chain[24] as string)).toHaveLength(20);
    expect(family.topChat(chain[24] as string)).toBe(chain[4]);
  });

  it('reads every link through an index', () => {
    for (const sql of FAMILY_SQL) {
      const plan = (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all('x') as { detail: string }[]).map((r) => r.detail);
      expect(plan.filter((d) => d.startsWith('SCAN')), sql).toEqual([]);
    }
  });
});

describe("a chat's machine and engine reach the chats it starts", () => {
  const server = () => machines.add({ kind: 'ssh', name: 'Box', host: 'box.example', port: 22, user: 'me', keyFile: null, os: 'linux', workdir: '/srv' }).id;

  it("helpers, handoffs and roles run on the asking chat's machine", async () => {
    const box = server();
    const from = bots.create({ name: 'Noor', avatar: 'sky' });
    const to = bots.create({ name: 'Sami', avatar: 'sky' });
    const top = chat('Top', from.id);
    machines.setForThread(top, box);

    const delegator = new Delegator({ db, threads, orchestrator, bots, pollMs: 5 });
    const helped = await delegator.run({ threadId: top, tasks: [{ title: 'Part', prompt: 'do it' }, { title: 'Other', prompt: 'do that', bot: 'Sami' }] });
    for (const t of helped.tasks) expect(machines.machineOf(t.threadId ?? '')?.id).toBe(box);

    const handed = new Handoff({ db, threads, bots, orchestrator }).run({ threadId: top, brief: { to: to.name, title: 'Task', goal: 'Do it' } });
    expect(machines.machineOf(handed.threadId)?.id).toBe(box);

    const role = chat('Role', from.id);
    machines.inheritMachine(top, role);
    expect(machines.machineOf(role)?.id).toBe(box);
    await until(() => orchestrator.busyThreadCount === 0);
  });

  it("the machine a chat has from its bot counts too, and a chat on this PC passes nothing on", () => {
    const box = server();
    const [a, b] = [bots.create({ name: 'A', avatar: 'sky' }), bots.create({ name: 'B', avatar: 'sky' })];
    machines.setForBot(a.id, box);
    const child = chat('Child', b.id);
    machines.inheritMachine(chat('On the server', a.id), child);
    expect(machines.machineOf(child)?.id).toBe(box);
    const local = chat('Local child', b.id);
    machines.inheritMachine(chat('Here', b.id), local);
    expect(machines.ofThread(local)).toBeNull();
  });

  it('a helper of a role on another engine starts on that engine with its model and effort', async () => {
    const bot = bots.create({ name: 'Noor', avatar: 'sky', engine: 'claude' });
    const top = chat('Top', bot.id);
    const role = threads.create({ title: 'Reviewer', botId: bot.id, engine: 'codex', model: 'gpt-5.5-codex', effort: 'high' }).id;
    roles(top, { Reviewer: role });
    const result = await new Delegator({ db, threads, orchestrator, bots, pollMs: 5 }).run({ threadId: role, tasks: [{ title: 'Part', prompt: 'do it' }] });
    expect(result.tasks[0]?.status).toBe('done');
    expect(engine.seen[0]).toMatchObject({ engine: 'codex', model: 'gpt-5.5-codex', effort: 'high' });
  });

  it("a role's helpers keep the team's chat's limits", () => {
    const [top, role] = [chat('Top'), chat('Role')];
    roles(top, { Builder: role });
    const delegator = new Delegator({ db, threads, orchestrator });
    delegator.setLimits(top, { perTask: 4, parallel: 2 });
    expect(delegator.limits(role)).toEqual({ perTask: 4, parallel: 2 });
    expect(() => delegator.setLimits(role, { perTask: 9, parallel: 1 })).toThrow(/helper/);
  });
});

describe('what hangs on the family', () => {
  it("a role's or helper's run ending does not end a God mode session, the top chat's does", async () => {
    const bot = bots.create({ name: 'Noor', avatar: 'sky' });
    const [top, role, part] = [chat('Top', bot.id), chat('Role', bot.id), chat('Part', bot.id)];
    roles(top, { Builder: role });
    helper(role, part);
    const jobEnded: string[] = [];
    for (const threadId of [role, part, top]) {
      await orchestrator.send({ threadId, text: 'do it' }).done;
      // What main asks before it calls godMode.jobEnded.
      const last = ended.at(-1) ?? '';
      if (family.isTop(last)) jobEnded.push(last);
    }
    expect(ended).toEqual([role, part, top]);
    expect(jobEnded).toEqual([top]);
  });

  it('pending approvals of two roles come back with their labels', async () => {
    const [top, builder, reviewer, part, other] = [chat('Top'), chat('Builder'), chat('Reviewer'), chat('Part'), chat('Other')];
    roles(top, { Builder: builder, Reviewer: reviewer });
    helper(reviewer, part);
    for (const threadId of [top, builder, part, other]) orchestrator.send({ threadId, text: 'ask' });
    const waiting = () => orchestrator.pendingApprovals(top, { family: true });
    await until(() => waiting().length === 3 && orchestrator.pendingApprovals(other).length === 1);
    expect(waiting().map((a) => [a.threadId, a.roleLabel])).toEqual([
      [top, undefined],
      [builder, 'Builder'],
      [part, 'Reviewer'],
    ]);
    expect(orchestrator.pendingApprovals(top)).toHaveLength(1);
    expect(orchestrator.pendingApprovals(top)[0]).not.toHaveProperty('threadId');
    await orchestrator.cancelAll();
  });

  it("thread.list names the team's chat as a role chat's parent", () => {
    const [top, role, part] = [chat('Top'), chat('Role'), chat('Part')];
    roles(top, { Builder: role });
    roles(top, { Builder: role }, '2026-12-25T10:00:00.000Z');
    helper(role, part);
    const parents = Object.fromEntries(threads.list().map((t) => [t.id, t.parentThreadId]));
    expect(parents).toEqual({ [top]: undefined, [role]: top, [part]: role });
  });
});
