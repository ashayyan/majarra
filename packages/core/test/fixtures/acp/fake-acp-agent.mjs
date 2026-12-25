#!/usr/bin/env node
/* global process, setTimeout, clearTimeout */
/**
 * Scripted ACP agent for tests (P3-B8). Speaks the Agent Client Protocol v1 (JSON-RPC 2.0, one
 * JSON message per line) on stdio, with the message shapes of the official schema
 * (@agentclientprotocol/sdk 2.14.0, schema/v1/schema.json): `initialize`, `authenticate`,
 * `session/new`, `session/load`, `session/prompt`, the `session/cancel` notification, and the
 * client calls `session/request_permission` and `fs/read_text_file` / `fs/write_text_file`.
 *
 * One process serves many sessions, like a real agent. The last line of a prompt's text picks the
 * turn's scenario:
 *   plain | tool_call | approval | error | slow | stuck | crash | malformed | echo | thought |
 *   costed | fs_read:<abs path> | fs_write:<abs path> | allow_always_only | update_only_permission
 * - `approval` asks session/request_permission for an `execute` tool; allowed → completed tool,
 *   rejected → the tool is never run ("Not run." text).
 * - `slow` streams for 2 s; session/cancel stops it with stopReason `cancelled`.
 * - `stuck` ignores session/cancel and starts a grandchild (its pid goes to the pidfile).
 * - `crash` exits with code 3 mid-turn.
 * - `malformed` prints garbage lines (not JSON, JSON that is no JSON-RPC message) between chunks.
 * - `echo` replies `ECHO{"pid","sessionId","turn","input"}` with this session's turn count and
 *   the full prompt text, so tests can see which process and session saw what.
 * - `costed` sends usage_update with a cumulative session cost (+0.01 USD per turn) and an
 *   (unstable) PromptResponse.usage.
 * - `lenient` sends updates the schema calls incomplete but the engine can use: a tool_call with
 *   no title and a usage_update with only a cost (session total 0.05 USD).
 * - `flush_exit` writes 200 chunks (`w0 ` to `w199 `) and the prompt result in one write, then exits at once.
 * Environment:
 *   FAKE_ACP_LOAD_SESSION=1  advertise loadSession; session/load replays the session's history.
 *   FAKE_ACP_IMAGES=1        advertise promptCapabilities.image.
 *   FAKE_ACP_MODELS=<how>    offer models: `config` (a model config option), `groups` (the same, in
 *                            groups) or `list` (the older model list).
 *   FAKE_ACP_MODEL_NOW=<id>  the model a session starts on. Default gemini-3-flash.
 *   FAKE_ACP_MODEL_REFUSED=1 choosing a model fails.
 *   FAKE_ACP_SYSTEM_PROMPT=1 advertise sessionCapabilities.systemPrompt.
 *   FAKE_ACP_AUTH=required   session/new fails with -32000 until `authenticate` was called.
 *   FAKE_ACP_PROTOCOL=<n>    answer initialize with this protocol version.
 *   FAKE_ACP_LOG=<file>      append every line read from stdin.
 *   FAKE_ACP_PIDFILE=<file>  write "<pid>" (and " <grandchild pid>" in `stuck`).
 *   FAKE_ACP_SESSIONS=<file> sessions known from an earlier process (JSON {id: [texts]}), so
 *                            session/load works across restarts; rewritten on every change.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const env = process.env;
const pidfile = env.FAKE_ACP_PIDFILE;
if (pidfile) writeFileSync(pidfile, String(process.pid));

const sessionsFile = env.FAKE_ACP_SESSIONS;
/** sessionId → { history: [{role, text}], turns, cost, systemPrompt } */
const sessions = new Map();
if (sessionsFile && existsSync(sessionsFile)) {
  for (const [id, s] of Object.entries(JSON.parse(readFileSync(sessionsFile, 'utf8')))) sessions.set(id, s);
}
const saveSessions = () => {
  if (sessionsFile) writeFileSync(sessionsFile, JSON.stringify(Object.fromEntries(sessions)));
};

const MODELS = ['gemini-3-flash', 'gemini-3-pro'];
const startModel = env.FAKE_ACP_MODEL_NOW ?? MODELS[0];
/** What session/new, session/load and a choice answer about the session's model. */
const modelState = (current) => {
  if (env.FAKE_ACP_MODELS === 'list') {
    return { models: { currentModelId: current, availableModels: MODELS.map((modelId) => ({ modelId, name: modelId })) } };
  }
  if (env.FAKE_ACP_MODELS !== 'config' && env.FAKE_ACP_MODELS !== 'groups') return {};
  const options = MODELS.map((value) => ({ value, name: value }));
  return {
    configOptions: [
      { id: 'pace', name: 'Pace', category: 'speed', type: 'boolean', currentValue: false },
      {
        id: 'pick-model',
        name: 'Model',
        category: 'model',
        type: 'select',
        currentValue: current,
        options: env.FAKE_ACP_MODELS === 'groups' ? [{ group: 'g', name: 'All', options }] : options,
      },
    ],
  };
};

let authenticated = false;
let nextOwnId = 1;
/** Our requests to the client, waiting for their response. */
const pendingOut = new Map();
/** sessionId → the running prompt's cancel hook. */
const running = new Map();

const write = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
const respond = (id, result) => write({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => write({ jsonrpc: '2.0', id, error: { code, message } });
const notify = (method, params) => write({ jsonrpc: '2.0', method, params });
const update = (sessionId, u) => notify('session/update', { sessionId, update: u });
const say = (sessionId, text) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const call = (method, params) =>
  new Promise((resolve) => {
    const id = `agent-${nextOwnId++}`;
    pendingOut.set(id, resolve);
    write({ jsonrpc: '2.0', id, method, params });
  });
const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.on(() => {
      clearTimeout(t);
      resolve();
    });
  });

function cancelSignal() {
  let cancelled = false;
  const hooks = [];
  return {
    get cancelled() {
      return cancelled;
    },
    on(fn) {
      hooks.push(fn);
    },
    fire() {
      cancelled = true;
      for (const fn of hooks.splice(0)) fn();
    },
  };
}

function promptText(prompt) {
  return (prompt ?? [])
    .filter((b) => b && b.type === 'text')
    .map((b) => b.text)
    .join('');
}

async function runPrompt(id, params) {
  const { sessionId } = params;
  const session = sessions.get(sessionId);
  if (!session) return fail(id, -32002, 'Resource not found');
  const text = promptText(params.prompt);
  const scenario = text.trim().split('\n').at(-1).trim();
  session.turns += 1;
  session.history.push({ role: 'user', text });
  saveSessions();
  const signal = cancelSignal();
  running.set(sessionId, signal);
  const end = (stopReason, extra = {}) => {
    running.delete(sessionId);
    respond(id, { stopReason, ...extra });
  };
  const reply = (t) => {
    say(sessionId, t);
    session.history.push({ role: 'assistant', text: t });
    saveSessions();
  };

  switch (true) {
    case scenario === 'plain':
      reply('Hello ');
      reply('from the fake agent.');
      return end('end_turn');
    case scenario === 'thought':
      update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'secret thinking' } });
      update(sessionId, { sessionUpdate: 'plan', entries: [{ content: 'Step one', priority: 'high', status: 'pending' }] });
      reply('Visible answer.');
      return end('end_turn');
    case scenario === 'tool_call':
      reply('Looking at the folder.');
      update(sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'call-read',
        title: 'Read README.md',
        kind: 'read',
        status: 'pending',
        locations: [{ path: '/work/README.md' }],
        rawInput: { path: '/work/README.md' },
      });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call-read', status: 'in_progress' });
      update(sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call-read',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: '# Readme' } }],
      });
      reply('Found 3 files.');
      return end('end_turn');
    case scenario === 'approval' || scenario === 'allow_always_only' || scenario === 'update_only_permission': {
      reply('I need to run a command.');
      const toolCall = { toolCallId: 'call-shell', title: 'Run ls -la', kind: 'execute', status: 'pending', rawInput: { command: 'ls -la' } };
      if (scenario !== 'update_only_permission') update(sessionId, { sessionUpdate: 'tool_call', ...toolCall });
      const options =
        scenario === 'allow_always_only'
          ? [
              { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
              { optionId: 'no', name: 'Reject', kind: 'reject_once' },
            ]
          : [
              { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
              { optionId: 'once', name: 'Allow', kind: 'allow_once' },
              { optionId: 'no', name: 'Reject', kind: 'reject_once' },
              { optionId: 'never', name: 'Always reject', kind: 'reject_always' },
            ];
      const answer = await call('session/request_permission', {
        sessionId,
        toolCall: scenario === 'update_only_permission' ? toolCall : { toolCallId: 'call-shell' },
        options,
      });
      const outcome = answer?.result?.outcome;
      reply(`OUTCOME${JSON.stringify(outcome ?? null)}`);
      if (signal.cancelled || outcome?.outcome === 'cancelled') return end('cancelled');
      if (outcome?.outcome === 'selected' && ['once', 'always'].includes(outcome.optionId)) {
        update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call-shell', status: 'completed' });
        reply('Command ran.');
      } else {
        update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call-shell', status: 'failed' });
        reply('Not run.');
      }
      return end('end_turn');
    }
    case scenario.startsWith('fs_read:'): {
      const path = scenario.slice('fs_read:'.length);
      const answer = await call('fs/read_text_file', { sessionId, path, line: 1, limit: 10 });
      reply(answer.error ? `FS_ERROR${JSON.stringify(answer.error.code)}` : `FS_READ${JSON.stringify(answer.result.content)}`);
      return end('end_turn');
    }
    case scenario.startsWith('fs_write:'): {
      const path = scenario.slice('fs_write:'.length);
      const answer = await call('fs/write_text_file', { sessionId, path, content: 'written by agent' });
      reply(answer.error ? `FS_ERROR${JSON.stringify(answer.error.code)}` : 'FS_WRITTEN');
      return end('end_turn');
    }
    case scenario === 'error':
      reply('One moment…');
      running.delete(sessionId);
      return fail(id, -32603, 'Internal error');
    case scenario === 'slow':
      for (let i = 0; i < 40 && !signal.cancelled; i += 1) {
        reply('word ');
        await sleep(50, signal);
      }
      return end(signal.cancelled ? 'cancelled' : 'end_turn');
    case scenario === 'stuck': {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      if (pidfile) writeFileSync(pidfile, `${process.pid} ${child.pid}`);
      for (;;) {
        reply('stuck ');
        await sleep(100);
      }
    }
    case scenario === 'crash':
      reply('About to fall over.');
      setTimeout(() => process.exit(3), 20);
      return undefined;
    case scenario === 'malformed':
      reply('Before ');
      process.stdout.write('this is not json\n');
      process.stdout.write('{"broken": \n');
      process.stdout.write('[1,2,3]\n');
      process.stdout.write('{"jsonrpc":"2.0"}\n');
      process.stdout.write('\n');
      reply('after.');
      return end('end_turn');
    case scenario === 'echo': {
      const payload = { pid: process.pid, sessionId, turn: session.turns, input: text, systemPrompt: session.systemPrompt ?? null };
      reply(`ECHO${JSON.stringify(payload)}`);
      return end('end_turn');
    }
    case scenario === 'costed':
      reply('Priced answer.');
      session.cost = Math.round((session.cost + 0.01) * 1000) / 1000;
      saveSessions();
      update(sessionId, { sessionUpdate: 'usage_update', used: 1000 * session.turns, size: 200000, cost: { amount: session.cost, currency: 'USD' } });
      return end('end_turn', {
        usage: { totalTokens: 37, inputTokens: 20, outputTokens: 10, thoughtTokens: 2, cachedReadTokens: 4, cachedWriteTokens: 1 },
      });
    case scenario === 'grown_permission': {
      const step = { toolCallId: 'call-grown', title: 'Change a.txt', kind: 'edit', status: 'pending', rawInput: { path: '/work/a.txt' } };
      update(sessionId, { sessionUpdate: 'tool_call', ...step });
      await call('session/request_permission', {
        sessionId,
        toolCall: { ...step, locations: [{ path: '/work/a.txt' }, { path: '/work/other.txt' }] },
        options: [{ optionId: 'once', name: 'Allow', kind: 'allow_once' }],
      });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call-grown', status: 'completed' });
      reply('Changed.');
      return end('end_turn');
    }
    case scenario === 'lenient':
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'call-plain', kind: 'read', status: 'pending', rawInput: { path: '/work/a.txt' } });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'call-plain', status: 'completed' });
      reply('Lenient answer.');
      session.cost = 0.05;
      saveSessions();
      update(sessionId, { sessionUpdate: 'usage_update', cost: { amount: 0.05, currency: 'USD' } });
      return end('end_turn');
    case scenario === 'flush_exit': {
      running.delete(sessionId);
      const chunk = (t) => JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } } } });
      const words = Array.from({ length: 200 }, (_, i) => chunk(`w${i} `));
      process.stdout.write(`${words.join('\n')}\n${JSON.stringify({ jsonrpc: '2.0', id, result: { stopReason: 'end_turn' } })}\n`, () => process.exit(0));
      return undefined;
    }
    default:
      reply(`Unknown scenario ${scenario}`);
      return end('end_turn');
  }
}

function handle(msg) {
  if (msg.id !== undefined && msg.method === undefined) {
    const resolve = pendingOut.get(msg.id);
    pendingOut.delete(msg.id);
    resolve?.(msg);
    return;
  }
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize': {
      const sessionCapabilities = env.FAKE_ACP_SYSTEM_PROMPT === '1' ? { systemPrompt: {} } : {};
      return respond(id, {
        protocolVersion: env.FAKE_ACP_PROTOCOL ? Number(env.FAKE_ACP_PROTOCOL) : 1,
        agentCapabilities: {
          loadSession: env.FAKE_ACP_LOAD_SESSION === '1',
          promptCapabilities: { image: env.FAKE_ACP_IMAGES === '1', audio: false, embeddedContext: false },
          sessionCapabilities,
        },
        authMethods: [{ id: 'fake-login', name: 'Sign in with Fake' }],
        agentInfo: { name: 'fake-acp-agent', version: '0.9.1' },
        clientCapabilitiesSeen: params.clientCapabilities,
      });
    }
    case 'authenticate':
      if (params.methodId !== 'fake-login') return fail(id, -32602, 'Invalid params');
      authenticated = true;
      return respond(id, {});
    case 'session/new': {
      if (env.FAKE_ACP_AUTH === 'required' && !authenticated) return fail(id, -32000, 'Authentication required');
      const sessionId = `sess-${process.pid}-${sessions.size + 1}`;
      const systemPrompt = params.systemPrompt ? promptText(params.systemPrompt.content) : undefined;
      sessions.set(sessionId, { history: [], turns: 0, cost: 0, systemPrompt });
      saveSessions();
      // Agents send their session-level usage once the session exists (usage RFD).
      update(sessionId, { sessionUpdate: 'usage_update', used: 0, size: 200000, cost: { amount: 0, currency: 'USD' } });
      return respond(id, { sessionId, ...modelState(startModel) });
    }
    case 'session/load': {
      const session = sessions.get(params.sessionId);
      if (env.FAKE_ACP_LOAD_SESSION !== '1') return fail(id, -32601, 'Method not found');
      if (!session) return fail(id, -32002, 'Resource not found');
      // Replay the conversation, as the spec says, before answering.
      for (const turn of session.history) {
        update(params.sessionId, {
          sessionUpdate: turn.role === 'user' ? 'user_message_chunk' : 'agent_message_chunk',
          content: { type: 'text', text: turn.text },
        });
      }
      update(params.sessionId, { sessionUpdate: 'usage_update', used: 10, size: 200000, cost: { amount: session.cost, currency: 'USD' } });
      return respond(id, modelState(startModel));
    }
    case 'session/set_config_option':
      if (env.FAKE_ACP_MODEL_REFUSED === '1') return fail(id, -32602, 'Invalid params');
      return respond(id, modelState(params.value));
    case 'session/set_model':
      return respond(id, {});
    case 'session/prompt':
      void runPrompt(id, params);
      return undefined;
    case 'session/cancel':
      running.get(params.sessionId)?.fire();
      return undefined;
    default:
      if (id !== undefined) fail(id, -32601, 'Method not found');
      return undefined;
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl);
    buffer = buffer.slice(nl + 1);
    if (env.FAKE_ACP_LOG) appendFileSync(env.FAKE_ACP_LOG, `${JSON.stringify({ pid: process.pid, line })}\n`);
    if (line.trim() === '') continue;
    handle(JSON.parse(line));
  }
});
process.stdin.on('end', () => process.exit(0));
