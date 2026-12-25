#!/usr/bin/env node
/* global setTimeout */
/**
 * Scripted stand-in for `codex app-server` (stdio JSON-RPC, protocol v2) for CodexEngine tests.
 *
 * Message shapes follow the generated bindings in github.com/openai/codex
 * `codex-rs/app-server-protocol/schema/typescript` (Apache-2.0, Copyright OpenAI), main on
 * 2026-12-11: no "jsonrpc" field, one object per line, `initialize` + `initialized` first. The
 * upstream tests build these messages from Rust structs rather than wire recordings, so the
 * objects below are written field by field from those bindings (see fixtures/codex/README.md).
 *
 * The turn's scenario is the last paragraph of the user text (a recovery block may come first):
 *   plain, tool_call, approval, approval_file, approval_permissions, error, unauthorized,
 *   usage_limit, slow, stuck, crash, malformed, steer, echo, two_messages
 *
 * Environment:
 *   FAKE_CODEX_LOG             append every message received, as {pid, msg} JSON lines
 *   FAKE_CODEX_SIGNED_OUT=1    account/read answers "no account"
 *   FAKE_CODEX_UNKNOWN_THREADS=1  thread/resume fails (the thread is gone)
 *   FAKE_CODEX_EXIT_ON_START=1 exit at once (a broken install)
 *   FAKE_CODEX_NO_GOALS=1      thread/goal/* fail as behind the experimentalApi capability
 *
 * Thread goals (thread/goal/set with status active) start turns on their own, played from the
 * last paragraph of the objective: goal_done (two turns, then complete), goal_late (the turn
 * ends, then the goal turns complete), goal_blocked, goal_usage, goal_idle (one turn, then
 * nothing while the goal stays active), goal_forever (a new turn after every turn), goal_slow
 * (a turn that runs until interrupted), goal_fail (a failed turn), goal_approval.
 */
import { appendFileSync } from 'node:fs';
import process from 'node:process';
import { createInterface } from 'node:readline';

if (process.env.FAKE_CODEX_EXIT_ON_START === '1') process.exit(3);

const LOG = process.env.FAKE_CODEX_LOG;
const signedOut = process.env.FAKE_CODEX_SIGNED_OUT === '1';
const unknownThreads = process.env.FAKE_CODEX_UNKNOWN_THREADS === '1';
const noGoals = process.env.FAKE_CODEX_NO_GOALS === '1';
const pid = process.pid;

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const notify = (method, params) => send({ method, params });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let initialized = false;
let nextServerRequest = 0;
let nextThread = 0;
let nextTurn = 0;
let nextItem = 0;
/** Our requests to the client, waiting for an answer: id -> resolve. */
const waiting = new Map();
/** threadId -> { total, active: { id, interrupt: () => void, steer: (text) => void } | null } */
const threads = new Map();

const zero = () => ({ totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 });

function addUsage(thread, threadId, turnId, last) {
  const t = thread.total;
  for (const k of Object.keys(t)) t[k] += last[k];
  notify('thread/tokenUsage/updated', {
    threadId,
    turnId,
    tokenUsage: { total: { ...t }, last, modelContextWindow: 258400 },
  });
}

const rateLimits = () => ({
  limitId: 'codex',
  limitName: null,
  normalModelSlug: null,
  primary: { usedPercent: 12.5, windowDurationMins: 300, resetsAt: 1765450800 },
  secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1765900000 },
  credits: null,
  individualLimit: null,
  spendControlReached: null,
  planType: 'plus',
  rateLimitReachedType: null,
});

const usage = (input, cached, output, reasoning) => ({
  totalTokens: input + output,
  inputTokens: input,
  cachedInputTokens: cached,
  cacheWriteInputTokens: 0,
  outputTokens: output,
  reasoningOutputTokens: reasoning,
});

function turnObject(id, status, error = null) {
  return { id, clientTurnId: null, rootTurnId: id, items: [], itemsView: 'notLoaded', status, error, startedAt: null, completedAt: null, durationMs: null };
}

function request(method, params) {
  const id = nextServerRequest++;
  send({ id, method, params });
  return new Promise((resolve) => waiting.set(id, resolve));
}

function item(threadId, turnId, kind, body) {
  return { threadId, turnId, item: { type: kind, ...body }, startedAtMs: Date.now() };
}

async function agentMessage(threadId, turnId, parts) {
  const id = `msg_${nextItem++}`;
  notify('item/started', item(threadId, turnId, 'agentMessage', { id, text: '', phase: null, moderation: null, memoryCitation: null, delivery: null, questions: null }));
  for (const delta of parts) notify('item/agentMessage/delta', { threadId, turnId, itemId: id, delta });
  notify('item/completed', {
    ...item(threadId, turnId, 'agentMessage', { id, text: parts.join(''), phase: null, moderation: null, memoryCitation: null, delivery: null, questions: null }),
    completedAtMs: Date.now(),
  });
}

function command(threadId, turnId, id, cmd, status, exitCode = null) {
  return item(threadId, turnId, 'commandExecution', {
    id,
    pluginId: null,
    scriptPath: null,
    command: cmd,
    cwd: '/work',
    processId: null,
    source: 'agent',
    status,
    commandActions: [],
    aggregatedOutput: status === 'completed' ? 'a.txt\n' : null,
    exitCode,
    durationMs: null,
  });
}

function complete(threadId, turnId, status, error = null) {
  const thread = threads.get(threadId);
  if (thread && thread.active?.id === turnId) thread.active = null;
  notify('turn/completed', { threadId, turn: turnObject(turnId, status, error) });
}

/** Resolves once the client interrupts (or never). */
function interrupted(thread) {
  return new Promise((resolve) => (thread.active.interrupt = resolve));
}

async function runTurn(threadId, turnId, text) {
  const thread = threads.get(threadId);
  const paragraphs = text.split('\n\n');
  const scenario = (paragraphs.at(-1) ?? '').trim();
  notify('turn/started', { threadId, turn: turnObject(turnId, 'inProgress') });
  notify('item/started', item(threadId, turnId, 'reasoning', { id: `rs_${nextItem++}`, summary: [], content: [] }));
  notify('item/reasoning/summaryTextDelta', { threadId, turnId, itemId: 'rs', delta: 'Thinking it over', summaryIndex: 0 });
  const finish = async (status = 'completed', error = null) => {
    addUsage(thread, threadId, turnId, usage(120, 20, 30, 10));
    notify('account/rateLimits/updated', { rateLimits: rateLimits() });
    complete(threadId, turnId, status, error);
  };

  switch (scenario) {
    case 'plain':
      await agentMessage(threadId, turnId, ['Hello', ' from', ' Codex']);
      return finish();
    case 'echo':
      await agentMessage(threadId, turnId, [`echo:${text}`]);
      return finish();
    case 'two_messages':
      await agentMessage(threadId, turnId, ['First.']);
      await agentMessage(threadId, turnId, ['Second.']);
      return finish();
    case 'malformed':
      process.stdout.write('this is not json\n');
      process.stdout.write('[1,2,3]\n');
      process.stdout.write('{"id": 999999, "result": {}}\n');
      await agentMessage(threadId, turnId, ['Still fine']);
      return finish();
    case 'compacts': {
      addUsage(thread, threadId, turnId, usage(200000, 0, 100, 0));
      const summed = item(threadId, turnId, 'contextCompaction', { id: `compact_${nextItem++}` });
      notify('item/started', summed);
      notify('item/completed', { ...summed, completedAtMs: Date.now() });
      await agentMessage(threadId, turnId, ['Shorter now.']);
      return finish();
    }
    case 'plan': {
      // P8-F2: Codex's plan tool, as turn/plan/updated notifications (v2 TurnPlanStep statuses).
      notify('turn/plan/updated', { threadId, turnId, explanation: 'Two steps', plan: [{ step: 'Read the notes', status: 'inProgress' }, { step: 'Write the summary', status: 'pending' }] });
      notify('turn/plan/updated', { threadId, turnId, explanation: null, plan: [{ step: 'Read the notes', status: 'completed' }, { step: 'Write the summary', status: 'inProgress' }] });
      notify('turn/plan/updated', { threadId, turnId, explanation: null, plan: 'not a list' });
      await agentMessage(threadId, turnId, ['Done.']);
      return finish();
    }
    case 'tool_call': {
      const id = `call_${nextItem++}`;
      notify('item/started', command(threadId, turnId, id, 'ls', 'inProgress'));
      for (const delta of ['a.', 'txt\n']) notify('item/commandExecution/outputDelta', { threadId, turnId, itemId: id, delta });
      addUsage(thread, threadId, turnId, usage(100, 0, 15, 5));
      notify('item/completed', { ...command(threadId, turnId, id, 'ls', 'completed', 0), completedAtMs: Date.now() });
      await agentMessage(threadId, turnId, ['There is one file.']);
      return finish();
    }
    case 'approval': {
      const id = `call_${nextItem++}`;
      notify('item/started', command(threadId, turnId, id, 'rm -rf build', 'inProgress'));
      const answer = await request('item/commandExecution/requestApproval', {
        kind: 'command',
        threadId,
        turnId,
        itemId: id,
        startedAtMs: Date.now(),
        approvalId: null,
        environmentId: null,
        reason: 'Remove the build folder',
        command: 'rm -rf build',
        cwd: '/work',
        commandActions: [],
      });
      if (thread.active?.cancelled) return;
      const ok = answer?.result?.decision === 'accept';
      notify('item/completed', { ...command(threadId, turnId, id, 'rm -rf build', ok ? 'completed' : 'declined', ok ? 0 : null), completedAtMs: Date.now() });
      await agentMessage(threadId, turnId, [ok ? 'Removed.' : 'Okay, I left it.']);
      return finish();
    }
    case 'approval_file': {
      const id = `patch_${nextItem++}`;
      const changes = [{ path: '/work/notes.md', kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-a\n+b\n' }];
      notify('item/started', item(threadId, turnId, 'fileChange', { id, changes, status: 'inProgress' }));
      const answer = await request('item/fileChange/requestApproval', { threadId, turnId, itemId: id, startedAtMs: Date.now(), reason: null, grantRoot: null });
      const ok = answer?.result?.decision === 'accept';
      notify('item/completed', { ...item(threadId, turnId, 'fileChange', { id, changes, status: ok ? 'completed' : 'declined' }), completedAtMs: Date.now() });
      await agentMessage(threadId, turnId, [ok ? 'Edited.' : 'Not edited.']);
      return finish();
    }
    case 'approval_permissions': {
      const answer = await request('item/permissions/requestApproval', {
        threadId,
        turnId,
        itemId: `perm_${nextItem++}`,
        environmentId: null,
        startedAtMs: Date.now(),
        cwd: '/work',
        reason: 'Needs network to install packages',
        permissions: { network: { enabled: true }, fileSystem: null },
      });
      const granted = answer?.result?.permissions?.network !== undefined;
      await agentMessage(threadId, turnId, [granted ? 'Got network.' : 'No network.']);
      return finish();
    }
    case 'error':
      notify('error', { error: { message: 'Something broke', codexErrorInfo: 'other', additionalDetails: null, misalignment: null }, willRetry: false, threadId, turnId });
      return complete(threadId, turnId, 'failed', { message: 'Something broke', codexErrorInfo: 'other', additionalDetails: null, misalignment: null });
    case 'unauthorized':
      return complete(threadId, turnId, 'failed', { message: '401 Unauthorized', codexErrorInfo: 'unauthorized', additionalDetails: null, misalignment: null });
    case 'usage_limit':
      return complete(threadId, turnId, 'failed', { message: 'You hit your usage limit', codexErrorInfo: 'usageLimitExceeded', additionalDetails: null, misalignment: null });
    case 'slow': {
      const stop = interrupted(thread);
      let stopped = false;
      void stop.then(() => (stopped = true));
      const id = `msg_${nextItem++}`;
      notify('item/started', item(threadId, turnId, 'agentMessage', { id, text: '', phase: null, moderation: null, memoryCitation: null, delivery: null, questions: null }));
      for (let i = 0; i < 400 && !stopped; i += 1) {
        notify('item/agentMessage/delta', { threadId, turnId, itemId: id, delta: `${i} ` });
        await sleep(25);
      }
      addUsage(thread, threadId, turnId, usage(50, 0, 5, 0));
      return complete(threadId, turnId, stopped ? 'interrupted' : 'completed');
    }
    case 'stuck': {
      // Ignores turn/interrupt: keeps streaming until killed.
      thread.active.interrupt = () => undefined;
      const id = `msg_${nextItem++}`;
      for (let i = 0; i < 400; i += 1) {
        notify('item/agentMessage/delta', { threadId, turnId, itemId: id, delta: '.' });
        await sleep(25);
      }
      return complete(threadId, turnId, 'completed');
    }
    case 'steer': {
      const steered = new Promise((resolve) => (thread.active.steer = resolve));
      await agentMessage(threadId, turnId, ['Working']);
      const extra = await steered;
      await agentMessage(threadId, turnId, [` steered:${extra}`]);
      return finish();
    }
    case 'crash': {
      await agentMessage(threadId, turnId, ['About to fall over']);
      await sleep(20);
      process.exit(70);
      return;
    }
    default:
      await agentMessage(threadId, turnId, [`unknown scenario: ${scenario}`]);
      return finish();
  }
}

// ------------------------------------------------------------------------------------ goals

function goalObject(threadId, goal) {
  return { threadId, objective: goal.objective, status: goal.status, tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1765400000, updatedAt: 1765400000 };
}

function setGoalStatus(threadId, status, turnId = null) {
  const thread = threads.get(threadId);
  if (!thread?.goal) return;
  thread.goal.status = status;
  notify('thread/goal/updated', { threadId, turnId, goal: goalObject(threadId, thread.goal) });
}

/** One turn Codex starts on its own for the goal. Resolves when the turn has ended. */
async function goalTurn(threadId, body) {
  const thread = threads.get(threadId);
  const turnId = `turn_${nextTurn++}`;
  thread.active = { id: turnId, interrupt: () => undefined, steer: () => undefined, cancelled: false };
  notify('turn/started', { threadId, turn: turnObject(turnId, 'inProgress') });
  const status = (await body(turnId)) ?? 'completed';
  addUsage(thread, threadId, turnId, usage(100, 10, 20, 5));
  complete(threadId, turnId, status, status === 'failed' ? { message: 'Something broke', codexErrorInfo: 'other', additionalDetails: null, misalignment: null } : null);
  return status;
}

const goalActive = (threadId) => threads.get(threadId)?.goal?.status === 'active';

async function runGoal(threadId) {
  const thread = threads.get(threadId);
  const scenario = (thread.goal.objective.split('\n\n').at(-1) ?? '').trim();
  await sleep(5);
  switch (scenario) {
    case 'goal_done':
      await goalTurn(threadId, (t) => agentMessage(threadId, t, ['Step one.']));
      if (!goalActive(threadId)) return;
      await goalTurn(threadId, async (t) => {
        await agentMessage(threadId, t, ['Step two.']);
        setGoalStatus(threadId, 'complete', t);
      });
      return;
    case 'goal_late':
      await goalTurn(threadId, (t) => agentMessage(threadId, t, ['All done.']));
      await sleep(30);
      return setGoalStatus(threadId, 'complete');
    case 'goal_blocked':
      await goalTurn(threadId, async (t) => {
        await agentMessage(threadId, t, ['I need a key.']);
        setGoalStatus(threadId, 'blocked', t);
      });
      return;
    case 'goal_usage':
      await goalTurn(threadId, async (t) => {
        await agentMessage(threadId, t, ['Out of usage.']);
        setGoalStatus(threadId, 'usageLimited', t);
      });
      return;
    case 'goal_idle':
      await goalTurn(threadId, (t) => agentMessage(threadId, t, ['Thinking.']));
      return;
    case 'goal_forever':
      for (let i = 0; goalActive(threadId); i += 1) {
        await goalTurn(threadId, (t) => agentMessage(threadId, t, [`Turn ${i}.`]));
        await sleep(5); // Lets stdin be read: a pause stops the loop.
      }
      return;
    case 'goal_slow':
      while (goalActive(threadId)) {
        await goalTurn(threadId, async (t) => {
          const stop = new Promise((resolve) => (thread.active.interrupt = resolve));
          await agentMessage(threadId, t, ['Working slowly.']);
          await stop;
          return 'interrupted';
        });
      }
      return;
    case 'goal_fail':
      await goalTurn(threadId, () => 'failed');
      return;
    case 'goal_approval':
      await goalTurn(threadId, (t) => agentMessage(threadId, t, ['First.']));
      if (!goalActive(threadId)) return;
      await goalTurn(threadId, async (t) => {
        const id = `call_${nextItem++}`;
        notify('item/started', command(threadId, t, id, 'npm test', 'inProgress'));
        const answer = await request('item/commandExecution/requestApproval', {
          kind: 'command', threadId, turnId: t, itemId: id, startedAtMs: Date.now(), approvalId: null, environmentId: null,
          reason: 'Run the tests', command: 'npm test', cwd: '/work', commandActions: [],
        });
        const ok = answer?.result?.decision === 'accept';
        notify('item/completed', { ...command(threadId, t, id, 'npm test', ok ? 'completed' : 'declined', ok ? 0 : null), completedAtMs: Date.now() });
        setGoalStatus(threadId, 'complete', t);
      });
      return;
    default:
      await goalTurn(threadId, async (t) => {
        await agentMessage(threadId, t, [`unknown goal: ${scenario}`]);
        setGoalStatus(threadId, 'complete', t);
      });
  }
}

function startThread(id) {
  const thread = { total: zero(), active: null, goal: null };
  threads.set(id, thread);
  return thread;
}

const threadResponse = (id, model) => ({
  thread: { id, sessionId: id, forkedFromId: null, parentThreadId: null, preview: '', ephemeral: false, status: { type: 'idle' }, cwd: '/work', turns: [] },
  model: model ?? 'gpt-5.5-codex',
  modelProvider: 'openai',
  serviceTier: null,
  disabledPluginIds: [],
  cwd: '/work',
  instructionSources: [],
  approvalPolicy: 'on-request',
  approvalsReviewer: 'user',
  sandbox: { type: 'workspaceWrite' },
  reasoningEffort: null,
});

function handleRequest(msg) {
  const { id, method, params } = msg;
  const reply = (result) => send({ id, result });
  const fail = (code, message) => send({ id, error: { code, message } });
  if (method === 'initialize') {
    if (initialized) return fail(-32600, 'Already initialized');
    initialized = true;
    return reply({ userAgent: 'codex_cli_rs/0.175.0 (Linux; x86_64) majarra-test', codexHome: '/home/test/codex-home', platformFamily: 'unix', platformOs: 'linux' });
  }
  if (!initialized) return fail(-32600, 'Not initialized');
  switch (method) {
    case 'account/read':
      return reply(
        signedOut
          ? { account: null, userId: null, requiresOpenaiAuth: true }
          : { account: { type: 'chatgpt', email: 'huda@example.com', planType: 'plus', workspaceName: null }, userId: 'user-123', requiresOpenaiAuth: true },
      );
    case 'account/rateLimits/read':
      return reply({ ordinaryUsageAllowed: true, rateLimits: rateLimits(), rateLimitsByLimitId: null, rateLimitResetCredits: null, accountId: 'acct-1', rateLimitUpsell: null });
    case 'thread/start': {
      const threadId = `thr_${pid}_${nextThread++}`;
      startThread(threadId);
      reply(threadResponse(threadId, params?.model));
      return notify('thread/started', { thread: threadResponse(threadId).thread });
    }
    case 'thread/resume': {
      const threadId = params?.threadId;
      if (unknownThreads || typeof threadId !== 'string' || !threadId.startsWith('thr_')) return fail(-32600, `no rollout found for thread id ${threadId}`);
      const thread = threads.get(threadId) ?? startThread(threadId);
      reply(threadResponse(threadId, params?.model));
      // A loaded-from-disk thread replays its last persisted usage to the attaching client.
      if (thread.total.totalTokens === 0) {
        thread.total = usage(1000, 400, 200, 50);
        notify('thread/tokenUsage/updated', { threadId, turnId: 'turn_old', tokenUsage: { total: { ...thread.total }, last: usage(300, 100, 40, 10), modelContextWindow: 258400 } });
      }
      return;
    }
    case 'turn/start': {
      const thread = threads.get(params?.threadId);
      if (!thread) return fail(-32600, 'thread not found');
      if (thread.active) return fail(-32600, 'turn already active');
      const turnId = `turn_${nextTurn++}`;
      thread.active = { id: turnId, interrupt: () => undefined, steer: () => undefined, cancelled: false };
      reply({ turn: turnObject(turnId, 'inProgress') });
      const text = (params.input ?? []).map((i) => i.text ?? '').join('');
      void runTurn(params.threadId, turnId, text);
      return;
    }
    case 'thread/goal/clear':
    case 'thread/goal/set': {
      if (noGoals) return fail(-32600, `${method} requires experimentalApi capability`);
      const threadId = params?.threadId;
      const thread = threads.get(threadId);
      if (!thread) return fail(-32600, 'thread not found');
      if (method === 'thread/goal/clear') {
        const had = thread.goal !== null;
        thread.goal = null;
        reply({ cleared: had });
        return notify('thread/goal/cleared', { threadId });
      }
      if (typeof params.objective === 'string') {
        if (params.objective.length === 0 || params.objective.length > 4000) return fail(-32602, 'objective must be 1 to 4000 characters');
        thread.goal = { objective: params.objective, status: params.status ?? 'active' };
      } else if (thread.goal && params.status) {
        thread.goal.status = params.status;
      } else {
        return fail(-32600, 'no goal');
      }
      reply({ goal: goalObject(threadId, thread.goal) });
      notify('thread/goal/updated', { threadId, turnId: null, goal: goalObject(threadId, thread.goal) });
      if (thread.goal.status === 'active' && !thread.active && typeof params.objective === 'string') void runGoal(threadId);
      return;
    }
    case 'turn/steer': {
      const thread = threads.get(params?.threadId);
      if (!thread?.active || thread.active.id !== params.expectedTurnId) return fail(-32600, 'no matching active turn');
      reply({ turnId: thread.active.id });
      thread.active.steer((params.input ?? []).map((i) => i.text ?? '').join(''));
      return;
    }
    case 'turn/interrupt': {
      const thread = threads.get(params?.threadId);
      reply({});
      if (thread?.active && thread.active.id === params.turnId) thread.active.interrupt();
      return;
    }
    default:
      return fail(-32601, `Method not found: ${method}`);
  }
}

createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (LOG) appendFileSync(LOG, `${JSON.stringify({ pid, msg })}\n`);
  if (msg.id !== undefined && msg.method === undefined) {
    const resolve = waiting.get(msg.id);
    waiting.delete(msg.id);
    resolve?.(msg);
    return;
  }
  if (msg.id !== undefined) return handleRequest(msg);
  // Notifications: only `initialized` exists client-side.
});

process.stdin.on('end', () => process.exit(0));
