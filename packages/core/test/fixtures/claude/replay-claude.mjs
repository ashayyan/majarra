#!/usr/bin/env node
/* global process, URL, setTimeout */
/**
 * Stand-in for the `claude` binary in tests (P1-B2). It replays the recorded Claude Code
 * 2.1.337 streams in this folder over the same stdio protocol the real CLI uses:
 * stream-json user message in on stdin, stream-json events out on stdout, `can_use_tool`
 * control requests answered with `control_response` lines on stdin.
 *
 * The first user message picks the scenario: plain | tool_call | partial | approval | error | slow | crash.
 * `partial` replays a stream with --include-partial-messages stream_event lines (P1.5-B2).
 * Like the real CLI, it stays alive after `result` until stdin closes.
 * MAJARRA_REPLAY_PIDFILE: write "<own pid>" there, plus " <grandchild pid>" in the slow
 * scenario, so tests can prove a cancel kills the whole process tree.
 */
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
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
const out = (line) => process.stdout.write(`${line}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
const inbox = [];
let waiter = null;
let stdinClosed = false;
rl.on('line', (l) => {
  if (!l.trim()) return;
  inbox.push(JSON.parse(l));
  waiter?.();
});
rl.on('close', () => {
  stdinClosed = true;
  waiter?.();
});
async function next() {
  while (inbox.length === 0 && !stdinClosed) await new Promise((r) => (waiter = r));
  waiter = null;
  return inbox.shift();
}

async function finish() {
  while (!stdinClosed) await next();
  process.exit(0);
}

if (process.env.MAJARRA_REPLAY_PIDFILE) writeFileSync(process.env.MAJARRA_REPLAY_PIDFILE, `${process.pid}`);
const first = await next();
const scenario = first?.message?.content;
const init = JSON.parse(lines('plain.jsonl')[0]);

switch (scenario) {
  case 'tool_call':
    lines('tool-call.jsonl').forEach(out);
    break;
  case 'partial':
    lines('partial.jsonl').forEach(out);
    break;
  case 'error':
    lines('error.jsonl').forEach(out);
    break;
  case 'approval': {
    const prefix = lines('approval.jsonl');
    prefix.forEach(out);
    const request = JSON.parse(prefix.at(-1));
    const reply = await next();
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
    break;
  }
  case 'crash':
    out(lines('plain.jsonl')[0]);
    process.exit(1);
    break;
  case 'slow': {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    if (process.env.MAJARRA_REPLAY_PIDFILE) writeFileSync(process.env.MAJARRA_REPLAY_PIDFILE, `${process.pid} ${child.pid}`);
    out(JSON.stringify(init));
    for (let i = 0; i < 40; i++) {
      out(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'كلمة ' }] } }));
      await sleep(50);
    }
    out(lines('plain.jsonl').at(-1));
    break;
  }
  default:
    lines('plain.jsonl').forEach(out);
}
await finish();
