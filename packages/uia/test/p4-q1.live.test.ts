/**
 * P4-Q1 (AC15) on a real Windows desktop (the windows-latest CI runner), end to end below the
 * window: a bot on a model engine (ApiEngine with a scripted model in place of the provider) has
 * Notepad allowed. It opens Notepad, types Arabic, saves the file into a Documents folder, and
 * every step waits for the person's yes, as the approval policy decides at the bot's level. A
 * Deny on the first step stops it: Notepad never opens. The kill switch ends control within 1 s,
 * while a long text is being typed. Skipped on other systems.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiBotEngine, decideApproval, PcControl, PcTools, type PcLogEntry } from '@majarra/core';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { UiaDriver } from '../src/uia-driver.js';

const WINDOWS = process.platform === 'win32';
const ROOT = process.env['SystemRoot'] ?? 'C:\\Windows';
const ARABIC = 'مرحبا من مجرة ١٢٣ - Majarra 123';
const BOT = 'writer';
const THREAD = '11111111-1111-4111-8111-111111111111';
const signal = new AbortController().signal;

function notepadRunning(): boolean {
  const out = spawnSync('tasklist', ['/FI', 'IMAGENAME eq notepad.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true });
  return out.stdout.toLowerCase().includes('notepad.exe');
}

function closeNotepad(): void {
  spawnSync('taskkill', ['/IM', 'notepad.exe', '/F'], { windowsHide: true });
}

/** A file's text, whether Notepad saved it as UTF-8 (with or without a mark) or UTF-16. */
function textOf(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le');
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.subarray(3).toString('utf8');
  return bytes.toString('utf8');
}

interface Call {
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** One Chat Completions stream: a tool call, or a closing text. */
function sse(step: Call | string): Response {
  const base = { id: 'chatcmpl-p4q1', object: 'chat.completion.chunk', created: 1765540000, model: 'scripted-model' };
  const line = (choice: Record<string, unknown> | null, extra: Record<string, unknown> = {}): string =>
    `data: ${JSON.stringify({ ...base, choices: choice ? [choice] : [], ...extra })}\n\n`;
  const out = [line({ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null })];
  if (typeof step === 'string') {
    out.push(line({ index: 0, delta: { content: step }, finish_reason: null }));
    out.push(line({ index: 0, delta: {}, finish_reason: 'stop' }));
  } else {
    const id = `call_${Math.random().toString(36).slice(2, 10)}`;
    const call = { index: 0, id, type: 'function', function: { name: step.name, arguments: JSON.stringify(step.args) } };
    out.push(line({ index: 0, delta: { tool_calls: [call] }, finish_reason: null }));
    out.push(line({ index: 0, delta: {}, finish_reason: 'tool_calls' }));
  }
  out.push(line(null, { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } }));
  out.push('data: [DONE]\n\n');
  return new Response(out.join(''), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

type Message = { role: string; content: string | null };

/**
 * The model, scripted: open Notepad, type the Arabic, Ctrl+S, look until the Save dialog shows,
 * type the file's full path, Enter. It stops when a step is declined or refused.
 */
function scriptedModel(file: string): typeof globalThis.fetch {
  return async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { messages: Message[] };
    const results = body.messages.filter((m) => m.role === 'tool').map((m) => m.content ?? '');
    const last = results.at(-1) ?? '';
    if (/declined|not one of the apps|stopped|is off/i.test(last)) return sse('I stopped: the person said no.');
    const done = (tool: string): number => body.messages.filter((m) => m.role === 'assistant' && JSON.stringify(m).includes(`pc_control__${tool}`)).length;
    if (done('open') === 0) return sse({ name: 'pc_control__open', args: { app: 'notepad.exe' } });
    if (done('type') === 0) return sse({ name: 'pc_control__type', args: { text: ARABIC } });
    if (done('key') === 0) return sse({ name: 'pc_control__key', args: { key: 'Ctrl+S' } });
    if (done('type') === 1) {
      const looks = done('look');
      if (looks > 0 && /save as|file name/i.test(last)) return sse({ name: 'pc_control__type', args: { text: file } });
      if (looks >= 30) return sse('The Save dialog did not show.');
      return sse({ name: 'pc_control__look', args: {} });
    }
    if (done('key') === 1) return sse({ name: 'pc_control__key', args: { key: 'Enter' } });
    return sse('Saved the note in Documents.');
  };
}

type EngineEvent = ReturnType<ReturnType<typeof createApiBotEngine>['start']> extends AsyncIterable<infer E> ? E : never;

interface Turn {
  readonly events: EngineEvent[];
  /** For each approval: the tool, what the policy said, and whether Notepad was running when it was asked. */
  readonly asked: { tool: string; action: 'ask' | 'allow'; notepadBefore: boolean }[];
}

describe.runIf(WINDOWS)('P4-Q1: a bot opens Notepad, types Arabic and saves, with a yes for each step', () => {
  let dir = '';
  let documents = '';
  let driver: UiaDriver;
  let control: PcControl;
  let tools: PcTools;
  const log: PcLogEntry[] = [];

  beforeAll(async () => {
    closeNotepad();
    dir = await mkdtemp(join(tmpdir(), 'majarra-p4q1-'));
    documents = join(dir, 'Documents');
    await mkdir(documents, { recursive: true });
    driver = new UiaDriver({ scriptDir: join(dir, 'pc'), systemRoot: ROOT });
    control = new PcControl({ driver, allowedFor: (id) => (id === BOT ? ['notepad.exe'] : []), log: (e) => log.push(e) });
    tools = new PcTools({ control, botOf: (t) => (t === THREAD ? BOT : undefined) });
  });

  afterEach(() => {
    control.stop();
  });

  afterAll(() => {
    driver.close();
    closeNotepad();
  });

  /** One turn of the bot; the person answers each approval the policy asks for. */
  async function turn(file: string, answer: (tool: string) => 'approve' | 'deny'): Promise<Turn> {
    const engine = createApiBotEngine('openai', {
      tools,
      apiKey: () => Promise.resolve('sk-test-000000000000000000000000'),
      model: () => 'scripted-model',
      fetch: scriptedModel(file),
    });
    const events: EngineEvent[] = [];
    const asked: Turn['asked'] = [];
    const inputs = new Map<string, unknown>();
    const runId = `run-${String(Date.now())}`;
    for await (const event of engine.start({ runId, threadId: THREAD, prompt: 'Open Notepad, write a greeting in Arabic and save it in Documents.' }, signal)) {
      events.push(event);
      if (event.type === 'tool_call') inputs.set(event.toolCallId, event.input);
      if (event.type !== 'approval_request') continue;
      // The bot's level is "ask for risky": the app's own policy decides, as PolicyEngine.review does.
      const verdict = decideApproval(
        { level: 'ask_risky', tainted: false, workspaceDirs: [documents] },
        { tool: event.tool, engineRisk: event.risk, input: inputs.get(event.toolCallId), hints: tools.hints(event.tool)?.hints ?? {}, trustHints: true },
      );
      asked.push({ tool: event.tool, action: verdict.action, notepadBefore: notepadRunning() });
      const decision = verdict.action === 'allow' ? 'approve' : answer(event.tool);
      await engine.send(runId, { type: 'approval_decision', approvalId: event.approvalId, decision });
    }
    return { events, asked };
  }

  it('Deny on the first step stops it: Notepad never opens', async () => {
    closeNotepad();
    control.start(BOT);
    const { events, asked } = await turn(join(documents, 'never.txt'), () => 'deny');
    expect(asked[0]).toEqual({ tool: 'mcp__majarra__pc_control__open', action: 'ask', notepadBefore: false });
    expect(asked).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: 'result', status: 'completed' });
    await new Promise((r) => setTimeout(r, 1_500));
    expect(notepadRunning()).toBe(false);
    expect(existsSync(join(documents, 'never.txt'))).toBe(false);
  }, 60_000);

  it('opens Notepad only after the yes, types Arabic and saves it to Documents', async () => {
    closeNotepad();
    control.start(BOT);
    const file = join(documents, 'majarra-p4q1.txt');
    const { events, asked } = await turn(file, () => 'approve');
    const transcript = events.map((e) => (e.type === 'tool_call' ? `${e.name}` : e.type)).join(' > ');
    // The first step asked before Notepad was running, and every acting step asked.
    expect(asked[0], transcript).toEqual({ tool: 'mcp__majarra__pc_control__open', action: 'ask', notepadBefore: false });
    for (const a of asked.filter((x) => !x.tool.endsWith('__look'))) expect(a.action, a.tool).toBe('ask');
    const failures = events.filter((e) => e.type === 'error');
    expect(failures, transcript).toEqual([]);
    expect(events.at(-1), transcript).toMatchObject({ type: 'result', status: 'completed' });
    let saved = '';
    for (let tries = 0; tries < 40 && saved === ''; tries++) {
      if (existsSync(file)) saved = textOf(await readFile(file));
      else await new Promise((r) => setTimeout(r, 250));
    }
    expect(saved, transcript).toContain(ARABIC);
    // The logbook has each action, and never the typed text.
    const acts = log.filter((e) => e.kind === 'act').map((e) => (e.kind === 'act' ? e.action : ''));
    expect(acts).toEqual(expect.arrayContaining(['open', 'type', 'key']));
    expect(JSON.stringify(log)).not.toContain('مرحبا');
  }, 180_000);

  it('the kill switch ends control within 1 s while text is being typed, and nothing more is done', async () => {
    closeNotepad();
    control.start(BOT);
    const ctx = { threadId: THREAD };
    const opened = await tools.call('pc_control__open', { app: 'notepad.exe' }, signal, ctx);
    expect(opened.isError, opened.text).toBe(false);
    // The longest text a bot may type: the helper sends it and waits for Notepad to take it, so the
    // action is still running when the kill switch comes.
    const typing = tools.call('pc_control__type', { text: 'ب'.repeat(5_000) }, signal, ctx);
    await new Promise((r) => setTimeout(r, 400));
    const t0 = Date.now();
    control.killSwitch();
    const result = await typing;
    const took = Date.now() - t0;
    expect(result.isError, result.text).toBe(true);
    expect(took).toBeLessThan(1_000);
    expect(control.active).toEqual([]);
    const after = await tools.call('pc_control__type', { text: 'x' }, signal, ctx);
    expect(after.isError).toBe(true);
    expect(after.text).toContain('off');
    expect(log).toContainEqual({ kind: 'stop', by: 'kill-switch' });
  }, 120_000);
});
