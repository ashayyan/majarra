/** A whole run in God mode: the steps of an engine reach the judge, no card is shown, and the bot is told. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { EngineEventBody, EngineInput, RunEventPayload } from '@majarra/shared';
import { FakeEngine, type FakeScript } from '../../src/engines/fake-engine.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';
import { GodKit } from '../policy/god-kit.js';

const emit = (event: EngineEventBody) => ({ kind: 'emit', event }) as const;
const ask = (id: string, tool: string, input: unknown): FakeScript => [
  emit({ type: 'tool_call', toolCallId: id, name: tool, input }),
  {
    kind: 'approval',
    request: { type: 'approval_request', approvalId: `ap-${id}`, toolCallId: id, tool, summary: tool, risk: 'high' },
    approved: [{ kind: 'tool_result', toolCallId: id, status: 'done' }, emit({ type: 'text_delta', text: `${id} ran. ` })],
    denied: [emit({ type: 'text_delta', text: `${id} did not. ` })],
  },
];
const SCRIPT: FakeScript = [
  ...ask('mail', 'mcp__majarra__gmail__send_email', { to: 'a@b.c' }),
  ...ask('force', 'Bash', { command: 'git push --force' }),
  ...ask('key', 'Read', { file_path: '~/.codex/auth.json' }),
  emit({ type: 'result', status: 'completed' }),
];

let kit: GodKit;
let pushed: RunEventPayload[];
let told: EngineInput[];
let orchestrator: Orchestrator;
beforeEach(() => {
  kit = new GodKit();
  pushed = [];
  told = [];
  const engine = new FakeEngine({ scripts: { go: SCRIPT } });
  const send = engine.send.bind(engine);
  engine.send = (runId, input) => {
    told.push(input);
    return send(runId, input);
  };
  orchestrator = new Orchestrator({ db: kit.db, threads: kit.threads, engine, onEvent: (p) => pushed.push(p), godMode: kit.god });
});
afterEach(() => kit.db.close());
const text = () => pushed.flatMap((p) => (p.event.type === 'text_delta' ? [p.event.text] : [])).join('');

describe('a run in God mode', () => {
  it('works to its end with no card, and the bot is told why a step did not run', async () => {
    const chat = kit.chat();
    const session = kit.on(chat);
    await expect(orchestrator.send({ threadId: chat, text: 'go' }).done).resolves.toBe('done');
    expect(pushed.filter((p) => p.event.type === 'approval_request')).toEqual([]);
    expect(text()).toBe('mail ran. force did not. key did not. ');
    expect(told).toMatchObject([{ decision: 'approve' }, { decision: 'deny', note: expect.any(String) }, { decision: 'deny', note: expect.any(String) }]);
    expect(kit.entries(session).map((e) => e.kind)).toEqual(['sent', 'parked', 'refused']);
  });

  it('a plan in the same chat still runs none of it', async () => {
    const chat = kit.chat();
    const session = kit.on(chat);
    await orchestrator.send({ threadId: chat, text: 'go', access: 'read' }).done;
    expect(text()).not.toContain('mail ran');
    expect(kit.entries(session).filter((e) => e.kind === 'sent')).toEqual([]);
  });
});
