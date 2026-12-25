import { EngineRouter, FAKE_SCRIPTS, FakeEngine, type EngineRunRequest, type FakeScript, type ServedTools } from '@majarra/core';
import { API_ENGINES, BOT_ENGINES, type EngineEvent } from '@majarra/shared';
import type { Logger } from './log.js';

/**
 * P1-Q2: test-only FakeEngine script selector. main.ts calls this only in E2E builds
 * (scripts/build.mjs with MAJARRA_E2E_BUILD=1); the shipped build defines the gate as false,
 * so esbuild drops this module and the variable name from dist/main.cjs.
 */
export const FAKE_SCRIPT_ENV = 'MAJARRA_FAKE_SCRIPT';

const said = (text: string): FakeScript => [
  { kind: 'delay', ms: 5 },
  { kind: 'emit', event: { type: 'text_delta', text } },
  { kind: 'emit', event: { type: 'usage', inputTokens: 20, outputTokens: 10 } },
  { kind: 'emit', event: { type: 'result', status: 'completed' } },
];
const block = (name: string, body: unknown): string => `\`\`\`majarra-${name}\n${typeof body === 'string' ? body : JSON.stringify(body)}\n\`\`\``;

/** A role on this model finds its engine at its limit, so its backup goes on. */
export const LIMITED_MODEL = 'limited';

/** Longer than any test runs. */
const HELD_MS = 600_000;

/**
 * A whole team, each role by the part its brief gives it: the planner plans, the one that does the
 * work asks the sidekick once, the reviewer sends the work back once. Every answer ends with the engine and
 * model that gave it. With `held` the executor never comes to an end, so the app can be closed on it.
 */
function teamPlay(held = false): Play {
  const sentBack = new Set<string>();
  return ({ prompt, model, threadId }, engine) => {
    if (model === LIMITED_MODEL) return [{ kind: 'emit', event: { type: 'error', code: 'RATE_LIMITED', message: 'Fake rate limit', retryable: true } }];
    const by = (text: string): FakeScript => said(`${text}\n\n(${engine}, ${model ?? 'its own model'})`);
    if (prompt.includes('Turn the goal into')) return by('The plan: write the page, then check it.');
    if (prompt.includes('Answer the short question')) return by('The colour is blue.');
    if (prompt.includes('Check the work against') && !sentBack.has(threadId)) {
      sentBack.add(threadId);
      return by('SEND BACK:\nThe page has no title.');
    }
    if (prompt.includes('Check the work against')) return by('The page is ready.');
    if (prompt.includes('Find and check the facts')) return by('The shop sells tea.');
    if (held && prompt.includes('Carry out the plan')) return [{ kind: 'delay', ms: HELD_MS }];
    if (prompt.includes('sent your work back')) return by('The page, with a title.');
    return prompt.includes('majarra-ask') ? said(`I have one question.\n\n${block('ask', 'Which colour is the page?')}`) : by('The page.');
  };
}

/** A goal of three steps: a file, a sign-in only the person can do, and a file that needs neither. */
const goalPlay = (held = false): Play => ({ prompt }) => {
  const file = (title: string, path: string) => ({ title, evidence: { kind: 'file', path } });
  if (prompt.includes('Reply with the plan only')) return said(block('plan', [file('Write the notes', 'notes.md'), file('Sign in to the shop', 'orders.csv'), file('Write the summary', 'summary.md')]));
  if (held && prompt.includes('Step 2 of')) return [{ kind: 'delay', ms: HELD_MS }];
  if (prompt.includes('Step 2 of')) return said(block('blocked', { kind: 'login', question: 'Sign in to the shop', prepared: 'The page is open' }));
  const chose = prompt.includes('Step 1 of') ? `${block('chose', { question: 'Which format', choice: 'Markdown', why: 'It opens anywhere', instead: ['PDF'] })}\n` : '';
  return said(`I wrote it.\n${chose}${block('done', '{}')}`);
};

/** Starts and never comes to an end; a question on the side is answered beside it. */
const busyPlay = (): Play => ({ access }) =>
  access === 'none' ? said('It is blue.') : [{ kind: 'emit', event: { type: 'text_delta', text: 'I am on it.' } }, { kind: 'delay', ms: HELD_MS }];

/** A chart, then a flowchart. */
const visualsPlay = (): Play => () =>
  said(
    `Sales went up.\n\n${block('chart', { type: 'bar', title: 'Sales', labels: ['Jan', 'Feb', 'Mar'], series: [{ name: 'Sales', data: [3, 5, 8] }] })}\n\n` +
      'This is how an order goes.\n\n```mermaid\nflowchart TD\n  A[Order] --> B[Pack]\n  B --> C[Send]\n```',
  );

/** Calls the real tools of Majarra: each line after "Use your tools:" is a tool's name and what it gets. */
const toolsPlay = (tools: ServedTools | undefined): Play => async ({ prompt, threadId }, _engine, signal) => {
  const calls = [...prompt.slice(prompt.lastIndexOf('Use your tools:')).matchAll(/^(\w+) (\{.*\})$/gm)];
  const results: string[] = [];
  for (const [, name = '', args = ''] of calls) {
    const result = await tools?.call(name, JSON.parse(args) as Record<string, unknown>, signal, { threadId });
    results.push(`${name}: ${result?.text ?? 'no tools'}`);
  }
  return said(results.join('\n\n') || 'Nothing to do.');
};

/** What a turn plays, picked by its words. */
type Play = (request: EngineRunRequest, engine: string, signal: AbortSignal) => FakeScript | Promise<FakeScript>;
const PLAYS = { team: () => teamPlay(), 'team-held': () => teamPlay(true), goal: () => goalPlay(), 'goal-held': () => goalPlay(true), busy: busyPlay, visuals: visualsPlay, tools: toolsPlay };

class PlayingEngine extends FakeEngine {
  readonly #play: Play;
  readonly #name: string;
  constructor(name: string, play: Play) {
    super();
    this.#name = name;
    this.#play = play;
  }
  override async *start(request: EngineRunRequest, signal: AbortSignal): AsyncIterable<EngineEvent> {
    yield* new FakeEngine({ scripts: { plain: await this.#play(request, this.#name, signal) } }).start(request, signal);
  }
}

export type FakeScriptName = keyof typeof FAKE_SCRIPTS;
const isPlayName = (name: string): name is keyof typeof PLAYS => Object.hasOwn(PLAYS, name);

export function isFakeScriptName(name: string): name is FakeScriptName {
  return Object.hasOwn(FAKE_SCRIPTS, name);
}

/** The engine id a plain chat runs on in E2E builds (run and usage rows say `fake`). */
export const E2E_DEFAULT_ENGINE = 'fake';

/**
 * With MAJARRA_FAKE_SCRIPT naming a script, every run plays that script whatever the prompt,
 * so E2E tests can type real prompts. Unset or unknown: the prompt picks the script as usual.
 *
 * P3-Q1: like the shipped build, turns go through an EngineRouter: a plain chat on `fake`, and a
 * bot on the FakeEngine of its own engine id (Claude Code, Codex, a model API…), each keeping its
 * own sessions, so a provider switch mid-thread runs on another engine as it would for real.
 */
export function createE2eEngine(env: Readonly<Record<string, string | undefined>>, log?: Logger, tools?: ServedTools): EngineRouter {
  const name = env[FAKE_SCRIPT_ENV];
  const ids = [E2E_DEFAULT_ENGINE, ...BOT_ENGINES, ...API_ENGINES];
  if (name !== undefined && isPlayName(name)) {
    const play = PLAYS[name](tools);
    return new EngineRouter({ defaultEngine: E2E_DEFAULT_ENGINE, engines: Object.fromEntries(ids.map((id) => [id, () => new PlayingEngine(id, play)])) });
  }
  let scripts: ConstructorParameters<typeof FakeEngine>[0];
  if (name === undefined || name === '') scripts = {};
  else if (!isFakeScriptName(name)) {
    log?.({ event: 'fake-script-unknown', known: [...Object.keys(FAKE_SCRIPTS), ...Object.keys(PLAYS)] });
    scripts = {};
  } else {
    // FakeEngine plays `plain` for any prompt it has no script for; make that the chosen one.
    scripts = { scripts: { plain: FAKE_SCRIPTS[name] } };
  }
  return new EngineRouter({
    defaultEngine: E2E_DEFAULT_ENGINE,
    // P7-B1: a plain chat's engine takes notes mid-run, like Codex; the others stand in for engines
    // that read a note only when they finish, so both steering paths can be seen.
    engines: Object.fromEntries(ids.map((id) => [id, () => new FakeEngine({ ...scripts, steerable: id === E2E_DEFAULT_ENGINE })])),
  });
}

/**
 * P1.5-Q1: test-only seeded slow paint path. In E2E builds, MAJARRA_E2E_SLOW_PAINT_MS=<ms> makes
 * main sleep that long before it records a run's first paint, so the measured overhead
 * (t_first_paint - t_first_token) grows by that much and e2e/tests/speed.spec.ts must fail.
 * Dropped from the shipped build with the rest of this module.
 */
export const SLOW_PAINT_ENV = 'MAJARRA_E2E_SLOW_PAINT_MS';
/** Longest seeded delay honoured; anything above is clamped. */
export const MAX_SLOW_PAINT_MS = 10_000;

/** Whole milliseconds from the env value; 0 when unset, empty or not a plain non-negative integer. */
export function parseSlowPaintMs(env: Readonly<Record<string, string | undefined>>): number {
  const raw = env[SLOW_PAINT_ENV]?.trim();
  if (raw === undefined || !/^\d{1,6}$/.test(raw)) return 0;
  return Math.min(Number(raw), MAX_SLOW_PAINT_MS);
}

/** The delay to run before each paint report, or undefined when none is seeded. */
export function createE2ePaintDelay(
  env: Readonly<Record<string, string | undefined>>,
  log?: Logger,
): (() => Promise<void>) | undefined {
  const ms = parseSlowPaintMs(env);
  if (ms === 0) return undefined;
  log?.({ event: 'e2e-slow-paint', ms });
  return () => new Promise((resolve) => setTimeout(resolve, ms));
}
