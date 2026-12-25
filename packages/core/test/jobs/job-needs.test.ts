/**
 * P11-B8: goal mode for any goal. Before work starts the job asks to connect every app the plan
 * needs; a step that books or buys goes through only after the person's yes to what the bot got
 * ready, one yes per purchase. Through the real orchestrator and store, with a scripted engine.
 */
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { appKey, planSchema, type EngineEvent, type EngineEventBody } from '@majarra/shared';
import type { EngineAdapter, EngineRunRequest } from '../../src/engines/types.js';
import { EvidenceChecker } from '../../src/jobs/evidence.js';
import { BROWSER_HELP, itemPrompt, planPrompt } from '../../src/jobs/job-protocol.js';
import { JobRunner } from '../../src/jobs/job-runner.js';
import { ThreadStore, migrateDown, openDatabase, runMigrations } from '../../src/store/index.js';
import { Orchestrator } from '../../src/orchestrator/orchestrator.js';

type Handler = (prompt: string, turn: number) => string;

/** Plays the bot: each turn's reply comes from the handler, given the prompt. */
class ScriptEngine implements EngineAdapter {
  readonly id = 'script';
  readonly prompts: string[] = [];
  constructor(readonly handler: Handler) {}
  detect = () => Promise.resolve({ state: 'ready' as const });
  send = (): Promise<void> => Promise.resolve();
  async *start(request: EngineRunRequest): AsyncIterable<EngineEvent> {
    this.prompts.push(request.prompt);
    const text = this.handler(request.prompt, this.prompts.length - 1);
    let seq = 0;
    const ev = (body: EngineEventBody): EngineEvent => ({ runId: request.runId, seq: seq++, ...body }) as EngineEvent;
    yield ev({ type: 'text_delta', text });
    yield ev({ type: 'usage', inputTokens: 10, outputTokens: 10 });
    yield ev({ type: 'result', status: 'completed' });
  }
}

const fence = (kind: string, body: unknown): string => `\n\`\`\`majarra-${kind}\n${JSON.stringify(body)}\n\`\`\``;
const DONE = fence('done', {});
const stepOf = (prompt: string): number | null => {
  const m = /^Step (\d+) of/m.exec(prompt);
  return m ? Number(m[1]) - 1 : null;
};
const paying = (prompt: string): 'prepare' | 'approved' | null =>
  prompt.includes('needs the person\'s yes first') ? 'prepare' : prompt.includes('The person said yes to the purchase') ? 'approved' : null;

let db: DatabaseSync;
let threads: ThreadStore;
let work: string;
let threadId: string;
beforeEach(() => {
  db = openDatabase(':memory:');
  runMigrations(db);
  threads = new ThreadStore(db);
  threadId = threads.create({ title: 'job' }).id;
  work = mkdtempSync(path.join(tmpdir(), 'majarra-needs-'));
});
afterEach(() => db.close());

function setup(engine: ScriptEngine, apps: { names: string[] }, maxAttempts = 3) {
  const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
  const runner = new JobRunner({
    db,
    orchestrator,
    checker: new EvidenceChecker({ workspaceDirs: [work], fetch: () => Promise.resolve({ status: 200 }) }),
    busyWaitMs: 1,
    maxAttempts,
    apps: () => apps.names,
  });
  return { runner };
}

const at = (file: string) => path.join(work, file);

const BOOKING_PLAN = [
  { title: 'Find a table for two on Friday at 8 PM', evidence: { kind: 'file', path: 'options.md' }, needs: ['opentable'] },
  { title: 'Book the table the person picks', evidence: { kind: 'file', path: 'booking.md' }, needs: ['opentable'], pays: true },
  { title: 'Add the dinner to the calendar', evidence: { kind: 'file', path: 'calendar.md' }, needs: ['google-calendar'] },
];

const PAYMENT = fence('blocked', {
  kind: 'payment',
  question: 'Book Harbor Room for 2 on Friday at 8 PM?',
  prepared: 'Harbor Room, 2 people, Friday 8 PM, $20 deposit held by OpenTable',
});

describe('goal mode asks for missing apps before any work (P11-B8)', () => {
  it('a booking job: asks once for every missing app, waits for the yes to the booking, then finishes', async () => {
    const apps = { names: ['Google Calendar'] };
    const engine = new ScriptEngine((prompt) => {
      const step = stepOf(prompt);
      if (step === null) return `Plan.${fence('plan', BOOKING_PLAN)}`;
      if (step === 0) writeFileSync(at('options.md'), 'Harbor Room 8 PM');
      if (step === 1) {
        if (paying(prompt) === 'prepare') return `Ready at checkout.${PAYMENT}`;
        if (paying(prompt) === 'approved') writeFileSync(at('booking.md'), 'Booked: Harbor Room');
      }
      if (step === 2) writeFileSync(at('calendar.md'), 'Dinner Friday 8 PM');
      return `Did it.${DONE}`;
    });
    const { runner } = setup(engine, apps);
    const job = runner.start({ threadId, goal: 'Book me dinner for two on Friday' });
    await runner.idle();

    // Only the planning turn ran: the plan was told what is connected, and nothing else started.
    expect(engine.prompts).toHaveLength(1);
    expect(engine.prompts[0]).toContain('Apps the person connected, by the names steps use: "google-calendar".');
    let now = runner.store.get(job.id);
    expect(now?.status).toBe('blocked');
    expect(now?.block).toMatchObject({ kind: 'connect', apps: ['opentable'], position: 0 });
    expect(now?.block?.question).toContain('"opentable" for steps 1, 2');
    expect(now?.items.map((i) => [i.needs, i.pays])).toEqual([
      [['opentable'], false],
      [['opentable'], true],
      [['google-calendar'], false],
    ]);

    // The person connects OpenTable and goes on: step 1 runs, step 2 stops at checkout.
    apps.names = ['Google Calendar', 'OpenTable'];
    expect(runner.answer(job.id, 'Connected.')).toBe(true);
    await runner.idle();
    now = runner.store.get(job.id);
    expect(now?.block).toMatchObject({ kind: 'purchase', position: 1 });
    expect(now?.block?.prepared).toContain('$20 deposit');
    expect(existsSync(at('booking.md'))).toBe(false);
    expect(now?.items[1]).toMatchObject({ status: 'open', attempts: 0 });

    // The yes lets that one booking through; the job then finishes.
    expect(runner.answer(job.id, 'Yes, go ahead with this purchase.', { approve: true })).toBe(true);
    await runner.idle();
    now = runner.store.get(job.id);
    expect(now?.status).toBe('done');
    expect(engine.prompts.filter((p) => paying(p) === 'approved')).toHaveLength(1);
  });

  it('a plain answer never approves a purchase, and a refusal sends the bot back to checkout', async () => {
    const apps = { names: ['Amazon'] };
    const plan = [{ title: 'Order the blue kettle', evidence: { kind: 'file', path: 'order.md' }, needs: ['amazon'], pays: true }];
    const engine = new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return fence('plan', plan);
      if (paying(prompt) === 'approved') writeFileSync(at('order.md'), 'Ordered');
      return paying(prompt) === 'prepare' ? `At checkout.${fence('blocked', { kind: 'payment', question: 'Buy it?', prepared: 'Blue kettle, Amazon, $34.99' })}` : DONE;
    });
    const { runner } = setup(engine, apps);
    const job = runner.start({ threadId, goal: 'Buy me a kettle on Amazon' });
    await runner.idle();
    expect(runner.store.get(job.id)?.block?.kind).toBe('purchase');

    expect(runner.answer(job.id, 'yes buy it')).toBe(true);
    await runner.idle();
    expect(runner.store.get(job.id)?.block?.kind).toBe('purchase');
    expect(runner.answer(job.id, 'Not that one, the cheaper one.', { approve: false })).toBe(true);
    await runner.idle();
    expect(runner.store.get(job.id)?.block?.kind).toBe('purchase');
    expect(engine.prompts.filter((p) => paying(p) === 'approved')).toHaveLength(0);
    expect(engine.prompts.at(-1)).toContain('The person answered your question: Not that one, the cheaper one.');
    expect(existsSync(at('order.md'))).toBe(false);
  });

  it('a yes covers one purchase: a retry after a failed check asks again', async () => {
    const plan = [{ title: 'Order lunch', evidence: { kind: 'file', path: 'lunch.md' }, pays: true }];
    const engine = new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return fence('plan', plan);
      return paying(prompt) === 'prepare' ? fence('blocked', { kind: 'payment', question: 'Order?', prepared: 'Falafel wrap, $9' }) : `Ordered, but I forgot the note.${DONE}`;
    });
    const { runner } = setup(engine, { names: [] });
    const job = runner.start({ threadId, goal: 'Order me lunch' });
    await runner.idle();
    runner.answer(job.id, 'Yes.', { approve: true });
    await runner.idle();
    const now = runner.store.get(job.id);
    expect(now?.block?.kind).toBe('purchase');
    expect(now?.items[0]).toMatchObject({ status: 'open', attempts: 1 });
    expect(engine.prompts.at(-1)).toContain('If an earlier attempt already went through, say so instead of buying again.');
  });

  it('a paying step that never stops at checkout fails its try instead of counting', async () => {
    const plan = [{ title: 'Book a haircut', evidence: { kind: 'file', path: 'haircut.md' }, pays: true }];
    const engine = new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return fence('plan', plan);
      writeFileSync(at('haircut.md'), 'Booked');
      return `All booked.${DONE}`;
    });
    const { runner } = setup(engine, { names: [] }, 2);
    const job = runner.start({ threadId, goal: 'Book a haircut' });
    await runner.idle();
    const now = runner.store.get(job.id);
    expect(now?.block?.kind).toBe('stuck');
    expect(now?.items[0]).toMatchObject({ status: 'failed', attempts: 2 });
    expect(engine.prompts[2]).toContain('must stop before paying');
    // The person reads what happened, not what the bot was told.
    expect(now?.items[0]?.lastFailure).toBe('The bot did not stop before paying to show what it buys, from whom and the exact total');
    expect(now?.block?.question).toContain('The bot did not stop before paying');
  });

  it('an answer without connecting plans again without those apps', async () => {
    const withFigma = [{ title: 'Design the page in Figma', evidence: { kind: 'file', path: 'design.png' }, needs: ['figma'] }];
    const without = [{ title: 'Design the page as HTML', evidence: { kind: 'file', path: 'design.html' } }];
    const engine = new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return fence('plan', prompt.includes('Your last plan needed "figma"') ? without : withFigma);
      writeFileSync(at('design.html'), '<h1>hi</h1>');
      return DONE;
    });
    const { runner } = setup(engine, { names: [] });
    const job = runner.start({ threadId, goal: 'Design a landing page' });
    await runner.idle();
    expect(runner.store.get(job.id)?.block).toMatchObject({ kind: 'connect', apps: ['figma'] });
    expect(engine.prompts[0]).toContain('The person has not connected any apps yet.');

    runner.answer(job.id, "I don't use Figma.");
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    expect(engine.prompts[1]).toContain("The person answered your question: I don't use Figma.");
    expect(engine.prompts[1]).toContain('Your last plan needed "figma", and the person did not connect it.');
  });

  it('an app that drops mid-job is asked for again at its own step, and a second answer lets the bot try', async () => {
    const apps = { names: ['Vercel'] };
    const plan = [
      { title: 'Build the site', evidence: { kind: 'file', path: 'index.html' } },
      { title: 'Deploy it', evidence: { kind: 'file', path: 'deployed.md' }, needs: ['vercel'] },
    ];
    const engine = new ScriptEngine((prompt) => {
      const step = stepOf(prompt);
      if (step === null) return fence('plan', plan);
      if (step === 0) {
        writeFileSync(at('index.html'), 'hi');
        apps.names = [];
      }
      if (step === 1) writeFileSync(at('deployed.md'), 'live');
      return DONE;
    });
    const { runner } = setup(engine, apps);
    const job = runner.start({ threadId, goal: 'Put a page online' });
    await runner.idle();
    expect(runner.store.get(job.id)?.block).toMatchObject({ kind: 'connect', apps: ['vercel'], position: 1 });
    runner.answer(job.id, 'Do it another way.');
    await runner.idle();
    expect(runner.store.get(job.id)?.status).toBe('done');
    expect(engine.prompts.at(-1)).toContain('The person has not connected "vercel".');
  });

  it('an apps callback that throws counts as nothing connected', async () => {
    const plan = [{ title: 'Read the inbox', evidence: { kind: 'file', path: 'inbox.md' }, needs: ['gmail'] }];
    const engine = new ScriptEngine(() => fence('plan', plan));
    const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
    const runner = new JobRunner({
      db,
      orchestrator,
      checker: new EvidenceChecker({ workspaceDirs: [work] }),
      apps: () => {
        throw new Error('store closed');
      },
    });
    const job = runner.start({ threadId, goal: 'Sum up my inbox' });
    await runner.idle();
    expect(runner.store.get(job.id)?.block).toMatchObject({ kind: 'connect', apps: ['gmail'] });
  });
});

describe('goal-mode protocol for any goal (P11-B8)', () => {
  it('plan steps may name apps and mark a purchase, and only app keys pass', () => {
    expect(planSchema.safeParse([{ title: 't', evidence: { kind: 'file', path: 'a' }, needs: ['google-calendar'], pays: true }]).success).toBe(true);
    expect(planSchema.safeParse([{ title: 't', evidence: { kind: 'file', path: 'a' }, needs: ['Google Calendar'] }]).success).toBe(false);
    expect(planSchema.safeParse([{ title: 't', evidence: { kind: 'file', path: 'a' }, needs: Array.from({ length: 9 }, (_, i) => `app${i}`) }]).success).toBe(false);
  });

  it('puts connected app names the way steps name them', () => {
    expect(appKey('Google Calendar')).toBe('google-calendar');
    expect(appKey('  OpenTable ')).toBe('opentable');
    expect(appKey('Café Ordering')).toBe('cafe-ordering');
    expect(appKey('почта')).toBe('');
    expect(appKey('x'.repeat(50))).toHaveLength(40);
  });

  it('the plan prompt lists the connected apps once each, and step prompts say what to do at checkout', () => {
    const plan = planPrompt('Book a trip', [], { apps: ['Vercel', 'vercel', 'Google Calendar', 'почта'] });
    expect(plan).toContain('Apps the person connected, by the names steps use: "vercel", "google-calendar".');
    expect(plan).toContain('"pays": true');
    const step = { goal: 'g', title: 't', evidence: { kind: 'file', path: 'a' } as const, position: 0, total: 1 };
    expect(itemPrompt({ ...step, pays: 'prepare' })).toContain('do not press it');
    expect(itemPrompt({ ...step, pays: 'approved' })).toContain('Complete exactly that purchase once.');
    expect(itemPrompt(step)).not.toContain('purchase');
  });

  it('points every step at Majarra\'s browser where no app covers it, and keeps secrets with the person', () => {
    const step = itemPrompt({ goal: 'Book a table', title: 'Find a slot', evidence: { kind: 'url', url: 'https://example.com/' }, position: 0, total: 1 });
    expect(step).toContain(BROWSER_HELP);
    expect(BROWSER_HELP).toContain('web_browser__ask_person');
    expect(BROWSER_HELP).toMatch(/If no connected app can do this step/);
  });
});

describe('migration 22: what each step needs', () => {
  it('adds needs and pays with safe defaults, and rolls back', () => {
    const job = db.prepare("INSERT INTO goal_job (id, thread_id, goal, status, created_at, updated_at) VALUES ('j', ?, 'g', 'running', 't', 't')").run(threadId);
    expect(job.changes).toBe(1);
    db.prepare("INSERT INTO goal_item (job_id, position, title, evidence_json, status, updated_at) VALUES ('j', 0, 't', '{}', 'open', 't')").run();
    expect(db.prepare('SELECT needs_json, pays FROM goal_item').get()).toEqual({ needs_json: '[]', pays: 0 });
    expect(() => db.prepare("UPDATE goal_item SET pays = 2").run()).toThrow();
    migrateDown(db, 21);
    expect(Object.keys(db.prepare('SELECT * FROM goal_item').get() as object)).not.toContain('needs_json');
    runMigrations(db);
    expect(db.prepare('SELECT pays FROM goal_item').get()).toEqual({ pays: 0 });
  });
});

describe('goal mode purchases in God mode (2026-12-17)', () => {
  const plan = [{ title: 'Order lunch', evidence: { kind: 'file', path: 'lunch.md' }, pays: true }];
  const bot = (total: unknown) =>
    new ScriptEngine((prompt) => {
      if (stepOf(prompt) === null) return fence('plan', plan);
      if (paying(prompt) === 'approved') {
        writeFileSync(at('lunch.md'), 'Ordered');
        return DONE;
      }
      return fence('blocked', { kind: 'payment', question: 'Order?', prepared: 'Falafel wrap, 9 SAR', ...(total !== undefined && { total }) });
    });
  function withGod(engine: ScriptEngine, answer: 'ok' | 'over_cap' | 'no_payment') {
    const seen: unknown[] = [];
    const orchestrator = new Orchestrator({ db, threads, engine, onEvent: () => undefined });
    const runner = new JobRunner({
      db,
      orchestrator,
      checker: new EvidenceChecker({ workspaceDirs: [work], fetch: () => Promise.resolve({ status: 200 }) }),
      busyWaitMs: 1,
      apps: () => [],
      godMode: {
        purchase: (_t, _b, total) => {
          seen.push(total);
          return answer;
        },
      },
    });
    return { runner, seen };
  }

  it('a total within the cap goes through with no yes, once', async () => {
    const { runner, seen } = withGod(bot({ amount: 9, currency: 'SAR' }), 'ok');
    const job = runner.start({ threadId, goal: 'Order me lunch' });
    await runner.idle();
    expect(seen).toEqual([{ amount: 9, currency: 'SAR' }]);
    expect(runner.store.get(job.id)?.status).toBe('done');
    expect(existsSync(at('lunch.md'))).toBe(true);
  });

  it('over the cap, or with no payment method, the job says so and waits for the person', async () => {
    const over = withGod(bot({ amount: 900, currency: 'SAR' }), 'over_cap');
    const a = over.runner.start({ threadId, goal: 'Order me lunch' });
    await over.runner.idle();
    expect(over.runner.store.get(a.id)?.block).toMatchObject({ kind: 'purchase' });
    expect(over.runner.store.get(a.id)?.block?.prepared).toContain('more than what is left of its spending cap');

    const t2 = threads.create({ title: 'job 2' }).id;
    const none = withGod(bot({ amount: 9, currency: 'SAR' }), 'no_payment');
    const b = none.runner.start({ threadId: t2, goal: 'Order me lunch' });
    await none.runner.idle();
    expect(none.runner.store.get(b.id)?.block?.prepared).toContain('no payment method is connected');
    expect(existsSync(at('lunch.md'))).toBe(false);
  });

  it('a payment block with no total is never let through', async () => {
    const { runner, seen } = withGod(bot(undefined), 'ok');
    const job = runner.start({ threadId, goal: 'Order me lunch' });
    await runner.idle();
    expect(seen).toEqual([]);
    expect(runner.store.get(job.id)?.block?.kind).toBe('purchase');
  });
});
