#!/usr/bin/env node
/* global process, URL, setTimeout, setInterval, fetch */
/**
 * Stand-in for the `claude` binary in tests (P1-B2). It replays the recorded Claude Code
 * 2.1.337 streams in this folder over the same stdio protocol the real CLI uses:
 * stream-json user message in on stdin, stream-json events out on stdout, `can_use_tool`
 * control requests answered with `control_response` lines on stdin.
 *
 * Like the real CLI it is one long-lived process per session (ADR 0001): every stream-json user
 * message on stdin is one turn, each turn ends with a `result` line, and the process stays alive
 * until stdin closes. The last line of each user message picks that turn's scenario:
 *   plain | tool_call | partial | approval | ask | error | slow | stuck | crash | echo…
 * - `partial` replays a stream with --include-partial-messages stream_event lines (P1.5-B2).
 * - `echo…` replies `ECHO{"turn","pid","earlier","input"}`: the turn number in this process, its
 *   pid, the texts of the earlier user messages this process received, and this message's full
 *   content, so tests can prove which process saw which history.
 * - `slow` streams for 2 s; the stream-json `interrupt` control request stops it with a result.
 * - `stuck` ignores the interrupt and starts a grandchild, so cancel must kill the tree.
 * - `crash` exits with code 1 mid-turn.
 * - `orphan-exit` answers like `echo`, then starts a grandchild that inherits stdout and exits
 *   100 ms later: the CLI is gone but its stdout stays open (the grandchild's pid goes to the pidfile).
 * Like the real CLI, `total_cost_usd` on result lines is a running total for the process.
 * MAJARRA_REPLAY_IGNORE_EOF=1: stay alive after stdin closes (a CLI that lingers on close).
 * MAJARRA_REPLAY_ARGV_LOG: append one line {"pid","argv","cwd"} per process started (P1.5-B4, P7-B4).
 * MAJARRA_REPLAY_STDIN_LOG: append one line {"pid","line"} per line read from stdin (P1.5-B4).
 * Like Claude Code 2.1.345, it prints a few non-`system` state lines (`active_goal`,
 * `autocompact_state`) as soon as it has loaded, and its `system/init` line only once the first
 * user message arrives: nothing on stdin, no init.
 * MAJARRA_REPLAY_ENV_LOG: append one line {"pid","env"} per process with its OTel variables (P0-B6).
 * With CLAUDE_CODE_ENABLE_TELEMETRY=1 and an OTLP metrics endpoint in its environment it exports,
 * like the real CLI's http/json exporter, cumulative `claude_code.cost.usage` and
 * `claude_code.token.usage` after every turn, with the bearer header from OTEL_EXPORTER_OTLP_HEADERS.
 * MAJARRA_REPLAY_PIDFILE: write "<own pid>" there, plus " <grandchild pid>" in the stuck
 * scenario, so tests can prove a cancel kills the whole process tree.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  process.stdout.write('2.1.337 (Claude Code)\n');
  process.exit(0);
}
// `claude auth status --json`: MAJARRA_REPLAY_AUTH=out reports signed out (exit 1), like the real CLI.
if (args[0] === 'auth' && args[1] === 'status') {
  const loggedIn = process.env.MAJARRA_REPLAY_AUTH !== 'out';
  process.stdout.write(`${JSON.stringify({ loggedIn, authMethod: loggedIn ? 'claude.ai' : 'none' })}\n`);
  process.exit(loggedIn ? 0 : 1);
}

const REQUIRED = ['-p', '--input-format', '--output-format', '--verbose', '--include-partial-messages', '--strict-mcp-config', '--mcp-config', '--tools', '--setting-sources', '--permission-prompt-tool'];
const missing = REQUIRED.filter((f) => !args.includes(f));
if (missing.length > 0) {
  process.stderr.write(`replay-claude: missing flags ${missing.join(' ')}\n`);
  process.exit(2);
}

const lines = (name) =>
  readFileSync(fileURLToPath(new URL(name, import.meta.url)), 'utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0);
// The real CLI reports total_cost_usd as a running total for the process; so does the fake.
let totalCostUsd = 0;
const out = (line) => {
  if (line.includes('"type":"result"')) {
    const result = JSON.parse(line);
    if (typeof result.total_cost_usd === 'number') {
      totalCostUsd += result.total_cost_usd;
      result.total_cost_usd = totalCostUsd;
    }
    line = JSON.stringify(result);
  }
  process.stdout.write(`${line}\n`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (value) => out(JSON.stringify(value));

if (process.env.MAJARRA_REPLAY_ARGV_LOG) {
  appendFileSync(process.env.MAJARRA_REPLAY_ARGV_LOG, `${JSON.stringify({ pid: process.pid, argv: args, cwd: process.cwd() })}\n`);
}
if (process.env.MAJARRA_REPLAY_ENV_LOG) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => k.startsWith('OTEL_') || k === 'CLAUDE_CODE_ENABLE_TELEMETRY'),
  );
  appendFileSync(process.env.MAJARRA_REPLAY_ENV_LOG, `${JSON.stringify({ pid: process.pid, env })}\n`);
}
// What 2.1.345 prints on load, before any input (no init yet). Shapes as observed, values made up.
json({ type: 'active_goal', value: null, uuid: 'replay-goal', session_id: 'replay', written_at: 0 });
json({ type: 'autocompact_state', value: null, uuid: 'replay-compact', session_id: 'replay', written_at: 0 });

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const inbox = [];
let waiter = null;
let stdinClosed = false;
// Turn numbers count user messages as they arrive; an interrupt applies to the latest one, so
// an interrupt written right after a user message is not lost before that turn starts playing.
let received = 0;
let interruptedTurn = 0;
let ignoreInterrupt = false;
/** Set once `orphan-exit` has answered: the CLI is about to exit and reads no more input. */
let dying = false;
let turn = 0;
const interrupted = () => interruptedTurn === turn;
const wake = () => {
  const w = waiter;
  waiter = null;
  w?.();
};
rl.on('line', (l) => {
  if (process.env.MAJARRA_REPLAY_STDIN_LOG) {
    appendFileSync(process.env.MAJARRA_REPLAY_STDIN_LOG, `${JSON.stringify({ pid: process.pid, line: l })}\n`);
  }
  if (!l.trim() || dying) return;
  const msg = JSON.parse(l);
  // Interrupts are handled as they arrive, like the real CLI, even mid-turn.
  if (msg.type === 'control_request' && msg.request?.subtype === 'interrupt') {
    json({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id } });
    if (!ignoreInterrupt) interruptedTurn = received;
    wake();
    return;
  }
  if (msg.type === 'user') received += 1;
  inbox.push(msg);
  wake();
});
rl.on('close', () => {
  stdinClosed = true;
  wake();
});
/** Next stdin message, or null when stdin closed or (with stopOnInterrupt) the turn was interrupted. */
async function next(stopOnInterrupt = false) {
  for (;;) {
    if (inbox.length > 0) return inbox.shift();
    if (stdinClosed || (stopOnInterrupt && interrupted())) return null;
    await new Promise((r) => (waiter = r));
  }
}

if (process.env.MAJARRA_REPLAY_PIDFILE) writeFileSync(process.env.MAJARRA_REPLAY_PIDFILE, `${process.pid}`);
const init = JSON.parse(lines('plain.jsonl')[0]);
const success = JSON.parse(lines('plain.jsonl').at(-1));
/** What the real CLI prints when a turn is interrupted. */
const interruptedResult = () =>
  json({ ...success, subtype: 'error_during_execution', is_error: true, result: '', usage: { input_tokens: 3, output_tokens: 1 } });

const earlier = [];

/** Cumulative counters for this process, as the CLI's OTel meter keeps them. */
const otel = { cost: 0, input: 0, output: 0, startNs: `${Date.now()}000000` };
async function exportMetrics() {
  const url = process.env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT;
  if (process.env.CLAUDE_CODE_ENABLE_TELEMETRY !== '1' || !url) return;
  const headers = { 'content-type': 'application/json' };
  for (const pair of (process.env.OTEL_EXPORTER_OTLP_HEADERS ?? '').split(',')) {
    const at = pair.indexOf('=');
    if (at > 0) headers[pair.slice(0, at).trim()] = decodeURIComponent(pair.slice(at + 1).trim());
  }
  otel.cost += success.total_cost_usd;
  otel.input += success.usage.input_tokens;
  otel.output += success.usage.output_tokens;
  const model = 'claude-haiku-5-5';
  const point = (value, attrs, int) => ({
    attributes: Object.entries({ 'session.id': 'replay', model, ...attrs }).map(([key, v]) => ({ key, value: { stringValue: v } })),
    startTimeUnixNano: otel.startNs,
    timeUnixNano: `${Date.now()}000000`,
    ...(int ? { asInt: String(value) } : { asDouble: value }),
  });
  const sum = (dataPoints) => ({ aggregationTemporality: 2, isMonotonic: true, dataPoints });
  const body = {
    resourceMetrics: [
      {
        resource: { attributes: [{ key: 'service.name', value: { stringValue: 'claude-code' } }] },
        scopeMetrics: [
          {
            scope: { name: 'com.anthropic.claude_code' },
            metrics: [
              { name: 'claude_code.cost.usage', unit: 'USD', sum: sum([point(otel.cost, {})]) },
              {
                name: 'claude_code.token.usage',
                unit: 'tokens',
                sum: sum([point(otel.input, { type: 'input' }, true), point(otel.output, { type: 'output' }, true)]),
              },
            ],
          },
        ],
      },
    ],
  };
  try {
    await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  } catch {
    // Like the real exporter: a failed export is dropped, the turn is not.
  }
}

async function play(content) {
  const scenario = content.split('\n').filter((l) => l.trim()).at(-1)?.trim() ?? '';
  if (scenario === 'orphan-exit') {
    const reply = `ECHO${JSON.stringify({ turn, pid: process.pid, earlier, input: content })}`;
    json({ type: 'assistant', message: { id: `msg_echo_${turn}`, role: 'assistant', content: [{ type: 'text', text: reply }] } });
    json(success);
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
    if (process.env.MAJARRA_REPLAY_PIDFILE) writeFileSync(process.env.MAJARRA_REPLAY_PIDFILE, `${process.pid} ${child.pid}`);
    // A dying CLI reads nothing more: a turn sent now gets no output before the exit.
    dying = true;
    setTimeout(() => process.exit(0), 100);
    return;
  }
  if (scenario.startsWith('echo')) {
    json(init);
    const reply = `ECHO${JSON.stringify({ turn, pid: process.pid, earlier, input: content })}`;
    json({ type: 'assistant', message: { id: `msg_echo_${turn}`, role: 'assistant', content: [{ type: 'text', text: reply }] } });
    json(success);
    return;
  }
  switch (scenario) {
    case 'tool_call':
      lines('tool-call.jsonl').forEach(out);
      return;
    case 'partial':
      lines('partial.jsonl').forEach(out);
      return;
    case 'error':
      lines('error.jsonl').forEach(out);
      return;
    case 'approval': {
      const prefix = lines('approval.jsonl');
      prefix.forEach(out);
      const request = JSON.parse(prefix.at(-1));
      const reply = await next(true);
      if (reply === null) {
        interruptedResult();
        return;
      }
      const r = reply?.response;
      if (reply?.type !== 'control_response' || r?.request_id !== request.request_id) {
        process.stderr.write('replay-claude: expected a control_response for the pending request\n');
        process.exit(3);
      }
      const behavior = r.response?.behavior;
      if (behavior === 'allow' && JSON.stringify(r.response.updatedInput) !== JSON.stringify(request.request.input)) {
        process.stderr.write('replay-claude: allow must echo the tool input as updatedInput\n');
        process.exit(4);
      }
      // The approve and deny recordings come from different CLI sessions than approval.jsonl, so
      // their tool_result ids differ. Point them at the pending request's tool, as one live session would.
      const toolUseId = request.request?.tool_use_id;
      lines(behavior === 'allow' ? 'approval-approve.jsonl' : 'approval-deny.jsonl')
        .map((l) => (toolUseId ? l.replace(/"tool_use_id":"toolu_[A-Za-z0-9]+"/g, `"tool_use_id":"${toolUseId}"`) : l))
        .forEach(out);
      return;
    }
    case 'ask': {
      // P8-F2: Claude Code's AskUserQuestion goes to the permission prompt. The reply text echoes
      // how it was answered (ASKED{"behavior","message"}), so tests see that Majarra never answers it.
      json(init);
      const questions = [{ question: 'Which colour?', header: 'Colour', multiSelect: false, options: [{ label: 'Blue', description: 'Calm' }, { label: 'Gold' }] }];
      const toolUseId = 'toolu_ask1';
      json({ type: 'assistant', message: { id: `msg_ask_${turn}`, role: 'assistant', content: [{ type: 'tool_use', id: toolUseId, name: 'AskUserQuestion', input: { questions } }] } });
      const request = { type: 'control_request', request_id: 'req-ask-1', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions }, tool_use_id: toolUseId } };
      json(request);
      const reply = await next(true);
      if (reply === null) {
        interruptedResult();
        return;
      }
      const r = reply?.response;
      if (reply?.type !== 'control_response' || r?.request_id !== request.request_id) {
        process.stderr.write('replay-claude: expected a control_response for the question\n');
        process.exit(3);
      }
      const answered = { behavior: r.response?.behavior, message: r.response?.message ?? null };
      json({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, is_error: answered.behavior !== 'allow', content: answered.message ?? '' }] } });
      json({ type: 'assistant', message: { id: `msg_ask_done_${turn}`, role: 'assistant', content: [{ type: 'text', text: `ASKED${JSON.stringify(answered)}` }] } });
      json(success);
      return;
    }
    case 'crash':
      json(init);
      process.exit(1);
      return;
    case 'slow':
      json(init);
      for (let i = 0; i < 40; i++) {
        if (interrupted()) {
          interruptedResult();
          return;
        }
        json({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'word ' }] } });
        await sleep(50);
      }
      json(success);
      return;
    case 'stuck': {
      ignoreInterrupt = true;
      const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
      if (process.env.MAJARRA_REPLAY_PIDFILE) writeFileSync(process.env.MAJARRA_REPLAY_PIDFILE, `${process.pid} ${child.pid}`);
      json(init);
      for (;;) {
        json({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'word ' }] } });
        await sleep(50);
      }
    }
    default:
      lines('plain.jsonl').forEach(out);
  }
}

for (;;) {
  const msg = await next();
  if (msg === null) {
    if (process.env.MAJARRA_REPLAY_IGNORE_EOF === '1') setInterval(() => {}, 1_000);
    else process.exit(0);
    break;
  }
  // A control response with no pending request (e.g. a late approval answer): ignore it.
  if (msg.type !== 'user') continue;
  const given = msg.message?.content;
  // A message with pictures comes as blocks; the words are in the text ones.
  const content = Array.isArray(given) ? given.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n') : (given ?? '');
  turn += 1;
  await play(content);
  earlier.push(content);
  await exportMetrics();
}
