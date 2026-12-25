/** Goal mode in God mode: what must wait is parked, the work goes round it, and the end is honest. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createParkForPerson } from '../../src/jobs/god-job.js';
import { nextItem } from '../../src/jobs/job-order.js';
import { readChoices } from '../../src/jobs/job-protocol.js';
import { JobTriesError } from '../../src/jobs/job-runner.js';
import type { JobItem } from '../../src/jobs/job-store.js';
import { createScriptChecks } from '../../src/jobs/script-checks.js';
import { Delegator } from '../../src/team/delegate.js';
import { DONE, JobKit, fence, type Play, type Turn } from './job-god-kit.js';

const file = (name: string) => ({ kind: 'file', path: name });
const plan = (...steps: object[]): string => fence('plan', steps);
const blocked = (kind: string, question: string, more: object = {}): string => fence('blocked', { kind, question, ...more });
const step = (title: string, more: object = {}): object => ({ title, evidence: file(`${title}.md`), ...more });
/** Plans `steps`; each step writes its file unless `play` says otherwise. */
const bot =
  (kit: () => JobKit, steps: object[], play: Partial<Record<number, Play>> = {}): Play =>
  (turn) => {
    if (turn.step === null) return plan(...steps);
    const own = play[turn.step];
    if (own) return own(turn);
    kit().write((steps[turn.step] as { evidence: { path: string } }).evidence.path);
    return DONE;
  };
function kitOf(steps: object[], play: (kit: () => JobKit) => Partial<Record<number, Play>> = () => ({}), ...more: ConstructorParameters<typeof JobKit> extends [unknown, ...infer R] ? R : never): JobKit {
  const kit: JobKit = new JobKit(bot(() => kit, steps, play(() => kit)), ...more);
  return kit;
}

describe('one sentence, from A to Z', () => {
  it('A to Z with a fake engine', async () => {
    let signedIn = false;
    let human = false;
    const steps = [
      { title: 'Read up on star catalogues', evidence: file('stars.md'), by: 'helpers' },
      { title: 'Choose how to draw the sky', evidence: file('renderer.md') },
      { title: 'Install the drawing library', evidence: file('installed.md'), after: [1] },
      { title: 'Delete the old build', evidence: file('cleaned.md') },
      { title: 'Review it as a team', evidence: file('review.md') },
      { title: 'Sign in to the map service', evidence: file('map-key.md') },
      { title: 'Create the hosting account', evidence: file('hosting.md') },
      { title: 'Write the app', evidence: file('app.html'), after: [0, 2] },
    ];
    const kit = new JobKit(async (turn) => {
      if (turn.prompt === 'List the star catalogues') return 'Hipparcos has 118,218 stars.';
      switch (turn.step) {
        case null:
          return `Here is the plan.${plan(...steps)}`;
        case 0: {
          const helpers = new Delegator({ db: kit.god.db, threads: kit.god.threads, orchestrator: kit.orchestrator, pollMs: 5 });
          const made = await helpers.run({ threadId: turn.threadId, tasks: [{ title: 'Catalogues', prompt: 'List the star catalogues' }] });
          kit.write('stars.md', made.tasks[0]?.reply);
          break;
        }
        case 1:
          kit.write('renderer.md');
          return `I took WebGL.${fence('chose', { question: 'How should the sky be drawn?', choice: 'WebGL', why: 'It draws 100,000 stars without a pause', instead: ['Canvas', 'SVG'] })}${DONE}`;
        case 2:
          if (await turn.ask('Bash', { command: 'npm install three' })) kit.write('installed.md');
          break;
        case 3:
          if (await turn.ask('Bash', { command: 'rm -rf dist' })) kit.write('cleaned.md');
          break;
        case 4:
          team(kit, turn, `Checked.${fence('chose', { question: 'Theme', choice: 'Dark', why: 'It is for use at night' })}`);
          kit.write('review.md');
          return `The team is done.${DONE}`;
        case 5:
          if (!signedIn) return blocked('login', 'Sign in to the map service', { prepared: 'The form is open' });
          kit.write('map-key.md');
          break;
        case 6:
          if (!human) return blocked('captcha', 'Pass the human check of the host');
          kit.write('hosting.md');
          break;
        default:
          kit.write('app.html');
      }
      return DONE;
    });
    const { id, session } = await kit.carry('Build me an app that shows where I am in the sky');

    const stopped = kit.job(id);
    expect(stopped.items.map((i) => (i.parked ? i.parked.kind : i.status))).toEqual(['done', 'done', 'done', 'done', 'done', 'login', 'captcha', 'done']);
    expect(stopped).toMatchObject({ status: 'blocked', block: { kind: 'parked', question: '6 of 8 steps are done. 2 steps wait for you.' } });
    expect(stopped.block?.prepared).toBe('Step 6 ("Sign in to the map service"): Sign in to the map service\nStep 7 ("Create the hosting account"): Pass the human check of the host');
    expect(stopped.helpers.map((h) => h.status)).toEqual(['done']);
    expect(kit.cards).toBe(0);

    const report = kit.god.entries(session);
    expect(report.filter((e) => e.kind === 'chose').map((e) => [e.itemPosition, e.text, e.why])).toEqual([
      [1, 'How should the sky be drawn? WebGL', 'It draws 100,000 stars without a pause. Instead of: Canvas, SVG'],
      [4, 'Theme: Dark', 'It is for use at night'],
    ]);
    expect(report.filter((e) => e.kind === 'done').map((e) => e.text)).toEqual(steps.filter((_, i) => i !== 5 && i !== 6).map((s) => s.title));
    expect(kit.god.store.pending(session).map((e) => [e.itemPosition, e.parked])).toEqual([[5, 'login'], [6, 'captcha']]);
    expect(report.map((e) => e.kind)).toContain('snapshot');

    signedIn = true;
    expect(kit.runner.answer(id, 'I signed in', { position: 5 })).toBe(true);
    await kit.runner.idle();
    expect(kit.job(id)).toMatchObject({ status: 'blocked', block: { kind: 'parked', question: '7 of 8 steps are done. 1 step waits for you.' } });
    expect(kit.turns(5).at(-1)).toContain('The person answered your question: I signed in');
    human = true;
    kit.runner.answer(id, 'Done', { position: 6 });
    await kit.runner.idle();
    expect(kit.job(id)).toMatchObject({ status: 'done', block: null });
    expect(kit.god.store.pending(session)).toEqual([]);
    expect(kit.cards).toBe(0);
  });
});

/** Writes down what the team engine does for a turn: one role with a chat and a run of its own. */
function team(kit: JobKit, turn: Turn, reply: string, status = 'done'): void {
  const { db, threads } = kit.god;
  const role = threads.create({ title: 'Reviewer' }).id;
  const [teamRun, run] = [randomUUID(), randomUUID()];
  const at = new Date().toISOString();
  db.prepare('INSERT INTO model_team_run (id, thread_id, run_id, status, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)').run(teamRun, turn.threadId, turn.runId, status, at, at);
  if (status === 'refused') return;
  db.prepare("INSERT INTO model_team_role_run (team_run_id, position, stage, role_json, thread_id, estimate_json, status, state) VALUES (?, 0, 0, '{}', ?, '{}', 'done', 'done')").run(teamRun, role);
  db.prepare("INSERT INTO run (id, thread_id, engine, status, started_at, ended_at) VALUES (?, ?, 'claude', 'done', ?, ?)").run(run, role, at, at);
  db.prepare('INSERT INTO model_team_turn (run_id, team_run_id, position) VALUES (?, ?, 0)').run(run, teamRun);
  db.prepare("INSERT INTO message (id, thread_id, run_id, role, text, created_at) VALUES (?, ?, ?, 'assistant', ?, ?)").run(randomUUID(), role, run, reply, at);
}

describe('the work goes round what is parked', () => {
  const login: Play = () => blocked('login', 'Sign in');

  it('an item after a parked one is not started', async () => {
    let open = false;
    const kit = kitOf([step('a'), step('b', { after: [0] }), step('c')], (k) => ({
      0: () => (open ? (k().write('a.md'), DONE) : blocked('login', 'Sign in')),
    }));
    const { id } = await kit.carry('x');
    expect(kit.turns(1)).toHaveLength(0);
    expect(kit.step(id, 2).status).toBe('done');
    expect(kit.job(id).block).toEqual({ kind: 'parked', question: '1 of 3 steps is done. 1 step waits for you, and 1 more can only go on after that.', prepared: 'Step 1 ("a"): Sign in\nStep 2 ("b") waits for step 1' });
    open = true;
    kit.runner.answer(id, 'ok', { position: 0 });
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
  });

  it('all parked stops and says so', async () => {
    const kit = kitOf([step('a'), step('b')], () => ({ 0: login, 1: () => blocked('captcha', 'Pass the check') }));
    const { id } = await kit.carry('x');
    expect(kit.player.prompts).toHaveLength(3);
    expect(kit.job(id)).toMatchObject({ status: 'blocked', block: { kind: 'parked', question: '0 of 2 steps are done. 2 steps wait for you.' } });
    expect(kit.job(id).items.map((i) => i.attempts)).toEqual([0, 0]);
  });

  it('one answer to the whole goal reaches every parked step', async () => {
    let ready = false;
    const once: Play = (turn) => (ready ? (kit.write(turn.step === 0 ? 'a.md' : 'b.md'), DONE) : blocked('login', `Sign in ${String(turn.step)}`));
    const kit: JobKit = kitOf([step('a'), step('b')], () => ({ 0: once, 1: once }));
    const { id } = await kit.carry('x');
    ready = true;
    expect(kit.runner.answer(id, 'Both are open now')).toBe(true);
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
    for (const position of [0, 1]) expect(kit.turns(position)[1]).toContain('Both are open now');
  });

  it('a step is answered while another one runs', async () => {
    let go: () => void = () => undefined;
    let ready = false;
    const kit = kitOf([step('a'), step('b')], (k) => ({
      0: () => (ready ? (k().write('a.md'), DONE) : blocked('login', 'Sign in')),
      1: () => new Promise((resolve) => (go = () => (k().write('b.md'), resolve(DONE)))),
    }));
    kit.god.on(kit.chat);
    const { id } = kit.runner.start({ threadId: kit.chat, goal: 'x' });
    await expect.poll(() => kit.turns(1).length).toBe(1);
    expect(kit.job(id)).toMatchObject({ status: 'running' });
    expect(kit.runner.answer(id, 'no such wait', { position: 1 })).toBe(false);
    ready = true;
    expect(kit.runner.answer(id, 'open', { position: 0 })).toBe(true);
    expect(kit.runner.answer(id, 'open', { position: 0 })).toBe(false);
    go();
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
  });

  it('a step the plan did not tie, and that fails behind a parked one, waits with it after three tries', async () => {
    let open = false;
    const kit = kitOf([step('a'), step('b')], (k) => ({
      0: () => (open ? (k().write('a.md'), DONE) : blocked('login', 'Sign in')),
      1: () => (open ? (k().write('b.md'), DONE) : DONE),
    }));
    const { id, session } = await kit.carry('x');
    expect(kit.turns(1)).toHaveLength(3);
    expect(kit.step(id, 1).parked).toMatchObject({ kind: 'login', with: 0 });
    expect(kit.job(id).block?.prepared).toBe('Step 1 ("a"): Sign in\nStep 2 ("b") waits for step 1');
    expect(kit.god.store.pending(session)).toHaveLength(1);
    open = true;
    kit.runner.answer(id, 'ok');
    await kit.runner.idle();
    expect(kit.job(id)).toMatchObject({ status: 'done' });
    expect(kit.turns(1).at(-1)).not.toContain('The person answered');
  });

  it('a step that never passes is parked and the rest still goes on', async () => {
    const kit = kitOf([step('a'), step('b')], () => ({ 0: () => DONE }));
    const { id, session } = await kit.carry('x');
    expect(kit.turns(0)).toHaveLength(10);
    expect(kit.step(id, 0).parked).toEqual({ kind: 'stuck', text: 'It did not pass after 10 tries: a.md does not exist' });
    expect(kit.step(id, 1).status).toBe('done');
    expect(kit.god.store.pending(session)).toMatchObject([{ parked: 'stuck', itemPosition: 0 }]);
  });

  it('a plan whose steps wait for each other in a ring still goes on', () => {
    const item = (position: number, over: Partial<JobItem>): JobItem => ({ position, title: 't', evidence: { kind: 'file', path: 'x' }, status: 'open', attempts: 0, lastFailure: null, proof: null, needs: [], pays: false, waitSince: null, parent: null, by: null, ...over });
    // Step 1 is a task whose only part, step 3, needs step 2; step 2 needs step 1.
    const ring = [item(0, { status: 'done' }), item(1, { evidence: null }), item(2, { after: [1] }), item(3, { parent: 1, after: [2] })];
    expect(nextItem(ring)?.position).toBe(2);
  });
});

describe('the choices of the bot', () => {
  it('the same question twice is parked', async () => {
    const kit = kitOf([step('a'), step('b')], () => ({ 0: () => blocked('decision', 'Blue or green?') }));
    const { id } = await kit.carry('x');
    expect(kit.turns(0)).toHaveLength(2);
    expect(kit.turns(0)[1]).toContain('take the option you would recommend');
    expect(kit.changes.flatMap((j) => j.items[0]?.lastFailure ?? [])[0]).toBe('The bot asked "Blue or green?" while nobody was there to answer');
    expect(kit.step(id, 0).parked).toEqual({ kind: 'decision', text: 'Blue or green?' });
    expect(kit.step(id, 1).status).toBe('done');
    // Answered once, it counts as a try the first time it comes again, and waits for the person after the second.
    kit.runner.answer(id, 'Blue', { position: 0 });
    await kit.runner.idle();
    expect(kit.turns(0)).toHaveLength(4);
    expect(kit.turns(0)[2]).toContain('Blue');
    expect(kit.turns(0)[3]).toContain('you already asked the person');
    expect(kit.step(id, 0)).toMatchObject({ parked: { kind: 'decision', text: 'Blue or green?' }, lastFailure: 'The bot asked the same question again: "Blue or green?"' });
  });

  it('nothing is asked before the plan', async () => {
    const asked = [fence('clarify', { questions: ['Which city?'] }), blocked('decision', 'Which city?'), plan(step('a'))];
    let n = 0;
    const kit: JobKit = new JobKit((turn) => (turn.step === null ? (asked[n++] ?? '') : (kit.write('a.md'), DONE)));
    const { id } = await kit.carry('x');
    expect(kit.job(id).status).toBe('done');
    expect(kit.player.prompts[0]).toContain('God mode is on for this goal');
    expect(kit.player.prompts[0]).toContain('"after"');
    expect(kit.player.prompts[0]).not.toContain('majarra-clarify');
    expect(kit.player.prompts[2]).toContain('nobody is there to answer');
  });

  it('reads at most ten from a reply, and none that is not one', () => {
    const one = (n: number) => fence('chose', { question: `Q${String(n)}`, choice: 'A', why: 'w' });
    expect(readChoices(`${Array.from({ length: 12 }, (_, n) => one(n)).join('')}${DONE}`)).toHaveLength(10);
    expect(readChoices(`${fence('chose', { question: 'Q' })}\n\`\`\`majarra-chose\nnot json\n\`\`\`${one(1)}`)).toEqual([{ question: 'Q1', choice: 'A', why: 'w', instead: [] }]);
  });
});

describe('an answer given while the step is at work', () => {
  /** The browser writes down a sign-in, the person answers it at once, and the bot then stops there too. */
  const answered = (reply: (kit: JobKit, entry: string) => void, then: (kit: JobKit) => string, first: (kit: JobKit) => string = () => blocked('login', 'Sign in to the shop')): JobKit => {
    const kit: JobKit = kitOf([step('a'), step('b', { after: [0] })], () => ({
      0: (turn) => {
        if (kit.turns(0).length > 1) return then(kit);
        createParkForPerson({ db: kit.god.db, godMode: kit.god.god, report: kit.god.store })(turn.threadId, { kind: 'login', text: 'Sign in to the shop' });
        reply(kit, waitingOf(kit)[0] ?? '');
        return first(kit);
      },
    }));
    return kit;
  };
  const waitingOf = (kit: JobKit): string[] => (kit.god.db.prepare('SELECT id FROM god_entry WHERE parked IS NOT NULL AND answer IS NULL ORDER BY rowid').all() as { id: string }[]).map((r) => r.id);
  const made = (kit: JobKit): string => (kit.write('a.md'), DONE);

  it('words reach the next turn, and the step is not parked again', async () => {
    const kit = answered((k, entry) => expect(k.runner.answerEntry(entry, 'text', 'Use the shop at blue.example')).toBe(true), made);
    const { id, session } = await kit.carry('x');
    expect(kit.job(id).status).toBe('done');
    expect(kit.turns(0)).toHaveLength(2);
    expect(kit.turns(0)[1]).toContain('Use the shop at blue.example');
    expect(kit.god.store.pending(session)).toEqual([]);
  });

  it('done tells the bot that the person did it, and the same question after it is a failed try', async () => {
    const kit = answered((k, entry) => k.runner.answerEntry(entry, 'done'), (k) => (k.turns(0).length === 2 ? blocked('login', 'Sign in to the shop') : made(k)));
    const { id } = await kit.carry('x');
    expect(kit.job(id).status).toBe('done');
    expect(kit.turns(0)[1]).toContain('I did this myself: Sign in to the shop');
    expect(kit.turns(0)).toHaveLength(3);
    expect(kit.step(id, 0).attempts).toBe(2);
  });

  it('what the person did counts when the bot asks for it again without a look', async () => {
    const kit = answered((k, entry) => (k.write('a.md'), k.runner.answerEntry(entry, 'done')), () => blocked('login', 'Sign in to the shop'));
    const { id } = await kit.carry('x');
    expect(kit.job(id).status).toBe('done');
    expect(kit.turns(0)).toHaveLength(2);
    expect(kit.step(id, 0)).toMatchObject({ status: 'done', attempts: 1, lastFailure: null });
  });

  it('a payment the person made counts too, and one they did not make waits again', async () => {
    const pay = '\n```majarra-blocked\n{"kind": "payment", "question": "Buy the flight", "prepared": "Seat 4A"}\n```';
    for (const paid of [true, false]) {
      const kit: JobKit = kitOf([step('a', { pays: true })], () => ({ 0: () => pay }));
      const { id } = await kit.carry('x');
      expect(kit.step(id, 0).parked?.kind).toBe('payment');
      if (paid) kit.write('a.md');
      kit.runner.answerEntry(waitingOf(kit)[0] ?? '', 'done');
      await kit.runner.idle();
      expect(kit.step(id, 0)).toMatchObject(paid ? { status: 'done' } : { status: 'open', parked: { kind: 'payment' } });
      expect(kit.turns(0)).toHaveLength(2);
    }
  });

  it('skip leaves the step out, also when the turn ends without asking', async () => {
    for (const first of [undefined, () => 'It did not work'] as const) {
      const kit = answered((k, entry) => k.runner.answerEntry(entry, 'skip'), made, first);
      const { id } = await kit.carry('x');
      expect(kit.turns(0)).toHaveLength(1);
      expect(kit.job(id)).toMatchObject({ status: 'done' });
      expect(kit.job(id).items.map((i) => [i.status, i.lastFailure])).toEqual([['failed', 'You skipped this step'], ['done', null]]);
    }
  });

  it('a step that passes in that turn is done', async () => {
    const kit = answered((k, entry) => k.runner.answerEntry(entry, 'skip'), made, made);
    const { id } = await kit.carry('x');
    expect(kit.job(id).items.map((i) => i.status)).toEqual(['done', 'done']);
    expect(kit.step(id, 0).answer).toBeUndefined();
  });

  it('the words are kept while something else of the step still waits', async () => {
    const both = async (): Promise<{ kit: JobKit; id: string }> => {
      const kit: JobKit = kitOf([step('a')], () => ({
        0: (turn) => {
          if (kit.turns(0).length > 1) return made(kit);
          const ask = createParkForPerson({ db: kit.god.db, godMode: kit.god.god, report: kit.god.store });
          ask(turn.threadId, { kind: 'login', text: 'Sign in to the shop' });
          ask(turn.threadId, { kind: 'captcha', text: 'Pass the check' });
          kit.runner.answerEntry(waitingOf(kit)[0] ?? '', 'text', 'Use the shop at blue.example');
          return blocked('captcha', 'Pass the check');
        },
      }));
      return { kit, ...(await kit.carry('x')) };
    };
    for (const last of ['entry', 'step'] as const) {
      const { kit, id } = await both();
      expect(kit.step(id, 0).parked).toEqual({ kind: 'captcha', text: 'Pass the check' });
      if (last === 'entry') kit.runner.answerEntry(waitingOf(kit)[0] ?? '', 'done');
      else kit.runner.answer(id, 'I passed it', { position: 0 });
      await kit.runner.idle();
      expect(kit.job(id).status).toBe('done');
      expect(kit.turns(0)[1]).toContain('Use the shop at blue.example');
      expect(kit.turns(0)[1]).toContain(last === 'entry' ? 'I did this myself: Pass the check' : 'I passed it');
    }
  });

  it('a step left out while it waits for its mail stops waiting', async () => {
    const mail = { title: 'Ask the owner', evidence: { kind: 'mail', from: '@sky.example', hours: 48 } };
    const kit: JobKit = kitOf([mail, step('b')], () => ({
      0: (turn) => (createParkForPerson({ db: kit.god.db, godMode: kit.god.god, report: kit.god.store })(turn.threadId, { kind: 'login', text: 'Sign in' }), DONE),
    }), {}, { mail: () => Promise.resolve(false) });
    kit.sleep = () => new Promise((resolve) => setTimeout(resolve, 1));
    kit.god.on(kit.chat);
    const { id } = kit.runner.start({ threadId: kit.chat, goal: 'x' });
    await expect.poll(() => kit.slept.length).toBeGreaterThan(2);
    kit.runner.answerEntry(waitingOf(kit)[0] ?? '', 'skip');
    await kit.runner.idle();
    expect(kit.job(id).items.map((i) => [i.status, i.lastFailure])).toEqual([['failed', 'You skipped this step'], ['done', null]]);
  });

  it('a team that may not work now parks the step once, with what the person had said for it', async () => {
    const kit: JobKit = kitOf([step('a')], () => ({
      0: (turn) => (kit.turns(0).length === 1 ? blocked('login', 'Sign in') : (team(kit, turn, '', 'refused'), 'Executor cannot work now.')),
    }));
    const { id } = await kit.carry('x');
    kit.runner.answer(id, 'Use blue.example', { position: 0 });
    await kit.runner.idle();
    expect(kit.turns(0)).toHaveLength(2);
    expect(kit.step(id, 0).parked).toEqual({ kind: 'decision', text: 'Executor cannot work now.' });
    expect(kit.step(id, 0).answer).toContain('Use blue.example');
  });

  it('words given while the step rests before a try are in that try', async () => {
    const kit: JobKit = kitOf([step('a')], () => ({ 0: () => (kit.turns(0).length > 11 ? made(kit) : 'Not yet') }));
    kit.sleep = () => {
      if (kit.slept.length !== 1) return Promise.resolve();
      const session = kit.god.god.state().sessions[0]?.id ?? '';
      kit.god.store.add({ sessionId: session, kind: 'parked', parked: 'login', threadId: kit.chat, itemPosition: 0, text: 'Sign in' });
      kit.runner.answerEntry(waitingOf(kit)[0] ?? '', 'text', 'Use blue.example');
      return Promise.resolve();
    };
    const { id } = await kit.carry('x', { job: { tries: 'no_limit' } });
    expect(kit.job(id).status).toBe('done');
    expect(kit.turns(0)[10]).toContain('Use blue.example');
  });
});

describe('what the judge kept for the person', () => {
  it('a step whose command waits is parked without using up its tries, and one Allow once lets it through', async () => {
    const force: Play = async (turn) => {
      if (await turn.ask('Bash', { command: 'git push --force' })) kit.write('a.md');
      return DONE;
    };
    const kit: JobKit = kitOf([step('a'), step('b')], () => ({ 0: force }));
    const { id, session } = await kit.carry('x');
    expect(kit.turns(0)).toHaveLength(1);
    expect(kit.step(id, 0)).toMatchObject({ attempts: 0, parked: { kind: 'step', text: expect.stringContaining('git push --force') as string } });
    const [entry] = kit.god.store.pending(session);
    expect(kit.runner.answerEntry(entry?.id ?? '', 'allow')).toBe(true);
    expect(kit.runner.answerEntry(entry?.id ?? '', 'allow')).toBe(false);
    await kit.runner.idle();
    expect(kit.turns(0)).toHaveLength(2);
    expect(kit.job(id).status).toBe('done');
    expect(kit.cards).toBe(0);
  });

  it('what a tool wrote down for the person is not written down again when the bot says so', async () => {
    const kit: JobKit = kitOf([step('a'), step('b')], () => ({
      0: (turn) => {
        const ask = createParkForPerson({ db: kit.god.db, godMode: kit.god.god, report: kit.god.store });
        for (let n = 0; n < 2; n++) ask(turn.threadId, { kind: 'captcha', text: 'Pass the check', pageUrl: 'https://host.example/join' });
        return blocked('captcha', 'There is a human check on the page');
      },
    }));
    const { id, session } = await kit.carry('x');
    expect(kit.step(id, 0).parked).toEqual({ kind: 'captcha', text: 'Pass the check' });
    expect(kit.god.store.pending(session)).toMatchObject([{ itemPosition: 0, pageUrl: 'https://host.example/join' }]);
  });

  it('a step that passes is done, though something in it still waits', async () => {
    const kit = kitOf([step('a')], (k) => ({
      0: async (turn) => {
        await turn.ask('Bash', { command: 'git push --force' });
        k().write('a.md');
        return DONE;
      },
    }));
    const { id, session } = await kit.carry('x');
    expect(kit.job(id).status).toBe('done');
    expect(kit.god.store.pending(session)).toHaveLength(1);
  });

  it('a step the person leaves out is closed, not done, and what needed it goes on', async () => {
    const kit = kitOf([step('a'), step('b', { after: [0] })], () => ({ 0: () => blocked('login', 'Sign in') }));
    const { id, session } = await kit.carry('x');
    kit.runner.answerEntry(kit.god.store.pending(session)[0]?.id ?? '', 'skip');
    await kit.runner.idle();
    expect(kit.job(id)).toMatchObject({ status: 'done' });
    expect(kit.job(id).items.map((i) => [i.status, i.lastFailure])).toEqual([['failed', 'You skipped this step'], ['done', null]]);
  });

  it('a check of the project runs with no card, and one the judge keeps waits', async () => {
    const script = (text: string) => JSON.stringify({ scripts: { test: text } });
    const steps = [{ title: 'Test it', evidence: { kind: 'check', name: 'tests' } }, step('b')];
    const kit: JobKit = kitOf(steps, () => ({ 0: () => (kit.write('package.json', script('node -e "process.exit(0)"')), DONE) }), {}, {});
    const checks = createScriptChecks({ cwd: kit.work });
    Object.assign(kit.evidence, { checks });
    kit.start();
    const { id } = await kit.carry('x');
    expect(kit.job(id).status).toBe('done');
    expect(kit.cards).toBe(0);

    const kept: JobKit = kitOf(steps, () => ({ 0: () => (kept.write('package.json', script('git push --force')), DONE) }), {}, {});
    Object.assign(kept.evidence, { checks: createScriptChecks({ cwd: kept.work }) });
    kept.start();
    const waits = await kept.carry('x');
    expect(kept.step(waits.id, 0).parked?.kind).toBe('step');
    expect(kept.step(waits.id, 1).status).toBe('done');
    expect(kept.god.store.pending(waits.session)).toMatchObject([{ itemPosition: 0, parked: 'step' }]);
  });

  it('a team that would not start parks its step with its reason', async () => {
    const kit = kitOf([step('a'), step('b')], (k) => ({ 0: (turn) => (team(k(), turn, '', 'refused'), 'This team needs about 9 USD and 4 USD is left.') }));
    const { id } = await kit.carry('x');
    expect(kit.turns(0)).toHaveLength(1);
    expect(kit.step(id, 0).parked).toEqual({ kind: 'decision', text: 'This team needs about 9 USD and 4 USD is left.' });
  });
});

describe('money and apps', () => {
  const total = (amount: number) => blocked('payment', 'Order the domain?', { prepared: 'sky.example, 40 SAR', total: { amount, currency: 'SAR' } });
  const buy = (kit: () => JobKit, amount: number): Play => (turn) => (turn.prompt.includes('Complete exactly that purchase once') ? (kit().write('a.md'), DONE) : total(amount));

  it('a purchase in the cap goes on at once, and one over it waits while the rest goes on', async () => {
    const small = kitOf([step('a', { pays: true })], (k) => ({ 0: buy(k, 40) }));
    const fine = await small.carry('x');
    expect(small.job(fine.id).status).toBe('done');
    expect(small.turns(0)).toHaveLength(2);

    const big = kitOf([step('a', { pays: true }), step('b')], (k) => ({ 0: buy(k, 400) }));
    const { id } = await big.carry('x');
    expect(big.step(id, 0).parked).toEqual({ kind: 'payment', text: 'Order the domain? This total is more than what is left of the spending cap.' });
    expect(big.step(id, 1).status).toBe('done');
    // Words are not a yes to pay; only pressing it is.
    big.runner.answer(id, 'Is it any good?', { position: 0 });
    await big.runner.idle();
    expect(big.step(id, 0).parked?.kind).toBe('payment');
    big.runner.answer(id, 'Buy it', { position: 0, approve: true });
    await big.runner.idle();
    expect(big.job(id).status).toBe('done');
  });

  describe('a purchase over the cap that the person approves', () => {
    const asks = (seller?: string) => blocked('payment', 'Order the domain?', { total: { amount: 400, currency: 'SAR', ...(seller !== undefined && { seller }) } });
    /** Pays twice once it is told to go on, and says what came of each try. */
    const orders = (said: boolean[], input: object, seller?: string) => (k: () => JobKit): Partial<Record<number, Play>> => ({
      0: async (turn) => {
        if (!turn.prompt.includes('Complete exactly that purchase once')) return asks(seller);
        for (let i = 0; i < 2; i++) said.push(await turn.ask('mcp__majarra__bank__checkout', input));
        k().write('a.md');
        return DONE;
      },
    });
    const right = { amount: 400, currency: 'SAR', merchant: 'names.example' };

    it('says what is paid to whom, and goes through once', async () => {
      const said: boolean[] = [];
      const kit = kitOf([step('a', { pays: true })], orders(said, right, 'names.example'));
      const { id } = await kit.carry('x');
      expect(kit.step(id, 0).parked).toMatchObject({ kind: 'payment', text: '400 SAR to names.example. Order the domain? This total is more than what is left of the spending cap.' });
      kit.runner.answer(id, 'Buy it', { position: 0, approve: true });
      await kit.runner.idle();
      expect(said).toEqual([true, false]);
      expect(kit.god.god.state().sessions[0]?.spent).toBe(400);
    });

    it('goes through from the report too, after a restart', async () => {
      const said: boolean[] = [];
      const kit = kitOf([step('a', { pays: true })], orders(said, right, 'names.example'));
      const { session } = await kit.carry('x');
      kit.start().resume();
      expect(kit.runner.answerEntry(kit.god.store.pending(session)[0]?.id ?? '', 'allow')).toBe(true);
      await kit.runner.idle();
      expect(said).toEqual([true, false]);
    });

    it('is not made again by the turn after one that a limit cut short', async () => {
      const said: boolean[] = [];
      const kit = kitOf([step('a', { pays: true })], (k) => ({
        0: async (turn) => {
          if (!turn.prompt.includes('Complete exactly that purchase once')) return asks('names.example');
          said.push(await turn.ask('mcp__majarra__bank__checkout', right));
          if (said.length === 1) return { limit: true };
          k().write('a.md');
          return DONE;
        },
      }));
      const { id } = await kit.carry('x');
      kit.runner.answer(id, 'Buy it', { position: 0, approve: true });
      await kit.runner.idle();
      expect(said).toEqual([true, false]);
    });

    it('another sum or seller waits again', async () => {
      for (const input of [{ ...right, amount: 401 }, { ...right, merchant: 'other.example' }]) {
        const said: boolean[] = [];
        const kit = kitOf([step('a', { pays: true })], orders(said, input, 'names.example'));
        const { id } = await kit.carry('x');
        kit.runner.answer(id, 'Buy it', { position: 0, approve: true });
        await kit.runner.idle();
        expect(said).toEqual([false, false]);
      }
    });

    it('words, a skip and a purchase that names no seller open nothing', async () => {
      const said: boolean[] = [];
      const kit = kitOf([step('a', { pays: true })], orders(said, right, 'names.example'));
      const { id } = await kit.carry('x');
      kit.runner.answer(id, 'Is it any good?', { position: 0 });
      await kit.runner.idle();
      expect(said).toEqual([]);

      const nameless: boolean[] = [];
      const other = kitOf([step('a', { pays: true })], orders(nameless, right));
      const { id: second } = await other.carry('x');
      other.runner.answer(second, 'Buy it', { position: 0, approve: true });
      await other.runner.idle();
      expect(nameless).toEqual([false, false]);
    });
  });

  it('a step whose app is not connected gets one try without it, and opens again once it is', async () => {
    let apps: string[] = [];
    const kit = kitOf([step('a', { needs: ['figma'] }), step('b')], (k) => ({ 0: () => (apps.length > 0 ? (k().write('a.md'), DONE) : DONE) }), { apps: () => apps });
    const { id, session } = await kit.carry('x');
    expect(kit.turns(0)).toHaveLength(1);
    expect(kit.turns(0)[0]).toContain('has not connected "figma"');
    expect(kit.step(id, 0).parked).toEqual({ kind: 'connect', text: 'It needs "figma", and that is not connected' });
    expect(kit.god.store.pending(session)).toMatchObject([{ parked: 'connect', about: 'figma' }]);
    expect(kit.runner.recheck()).toBe(0);
    apps = ['Figma'];
    expect(kit.runner.recheck()).toBe(1);
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
    expect(kit.god.store.pending(session)).toEqual([]);
  });
});

describe('time', () => {
  it('a limit waits and does not count as a try', async () => {
    let limited = 2;
    const reset = Date.now() + 5 * 3_600_000;
    const kit = kitOf([step('a')], (k) => ({ 0: () => (limited-- > 0 ? { limit: true } : (k().write('a.md'), DONE)) }), { limitReset: () => (limited === 1 ? reset : null) });
    const { id } = await kit.carry('x');
    expect(kit.job(id).status).toBe('done');
    expect(kit.step(id, 0).attempts).toBe(1);
    expect(kit.slept).toHaveLength(2);
    expect(kit.slept[0]).toBeGreaterThan(4.9 * 3_600_000);
    expect(kit.slept[1]).toBe(3_600_000);
  });

  it('a stop ends the wait for a limit', async () => {
    const kit = kitOf([step('a')], () => ({ 0: () => ({ limit: true }) }));
    kit.sleep = () => new Promise(() => undefined);
    kit.god.on(kit.chat);
    const { id } = kit.runner.start({ threadId: kit.chat, goal: 'x' });
    await expect.poll(() => kit.slept.length).toBe(1);
    kit.runner.cancel(id);
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('cancelled');
  });

  it('a step that waits for a mail does not hold the others', async () => {
    let arrived = false;
    const mail = { title: 'Ask the owner', evidence: { kind: 'mail', from: '@sky.example' } };
    const kit: JobKit = kitOf([mail, step('b')], () => ({ 0: () => DONE, 1: () => ((arrived = true), kit.write('b.md'), DONE) }), {}, { mail: () => Promise.resolve(arrived) });
    const { id } = await kit.carry('x');
    expect(kit.job(id).status).toBe('done');
    expect(kit.turns(0)).toHaveLength(1);
  });

  it('two steps that wait for mail are both looked at, and what needs only the second goes on', async () => {
    const start = Date.now();
    let passed = 0;
    const looks: string[] = [];
    const mail = (from: string): object => ({ title: `Ask ${from}`, evidence: { kind: 'mail', from: `${from}@sky.example`, hours: 2 } });
    const kit: JobKit = kitOf(
      [mail('sam'), mail('kim'), step('c', { after: [1] })],
      () => ({ 0: () => DONE, 1: () => DONE }),
      { now: () => start + passed, waitPollMs: 60_000 },
      {
        mail: ({ from }) => {
          looks.push(`${String(from).slice(0, 3)} ${String(Math.round(passed / 60_000))}`);
          return Promise.resolve(from === 'kim@sky.example' && passed >= 120_000);
        },
      },
    );
    kit.sleep = (ms) => ((passed += ms), Promise.resolve());
    const { id } = await kit.carry('x');
    expect(kit.job(id).items.map((i) => [i.status, i.parked?.kind])).toEqual([['open', 'stuck'], ['done', undefined], ['done', undefined]]);
    expect(looks.slice(0, 6)).toEqual(['sam 0', 'kim 0', 'sam 1', 'kim 1', 'sam 2', 'kim 2']);
    // Every minute once, to the end of its hours.
    expect(looks.filter((l) => l.startsWith('sam'))).toHaveLength(121);
  });

  it('when God mode is over the goal says so once, and goes on with cards when told', async () => {
    const kit: JobKit = kitOf([step('a'), step('b')], () => ({ 0: () => (kit.god.god.stop(undefined, 'window'), kit.write('a.md'), DONE) }));
    const { id } = await kit.carry('x');
    expect(kit.turns(1)).toHaveLength(0);
    expect(kit.job(id)).toMatchObject({ status: 'blocked', block: { kind: 'god_over' } });
    kit.runner.answer(id, 'Go on and ask me');
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
    expect(kit.turns(1)[0]).not.toContain('God mode is on');
  });

  it('ended by hand in the middle of a step, the step asks as it did before', async () => {
    const kit: JobKit = kitOf([step('a'), step('b')], () => ({ 0: () => (kit.god.god.stop(undefined, 'person'), blocked('login', 'Sign in')) }));
    const { id } = await kit.carry('x');
    expect(kit.job(id)).toMatchObject({ status: 'blocked', block: { kind: 'login', position: 0 } });
  });

  it('turning God mode on again carries the goal on, and ending it by hand asks nothing', async () => {
    const kit: JobKit = kitOf([step('a'), step('b')], () => ({ 0: () => (kit.god.god.stop(undefined, 'window'), kit.write('a.md'), DONE) }));
    const { id } = await kit.carry('x');
    kit.god.on(kit.chat);
    expect(kit.runner.recheck()).toBe(1);
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
    expect(kit.turns(1)[0]).toContain('God mode is on');

    const ended: JobKit = kitOf([step('a'), step('b')], () => ({ 0: () => (ended.god.god.stop(undefined, 'person'), ended.write('a.md'), DONE) }));
    const by = await ended.carry('x');
    expect(ended.job(by.id).status).toBe('done');
  });

  it('after a restart a step that was begun is looked at before it is done again', async () => {
    let first = true;
    const kit: JobKit = kitOf([step('a')], () => ({
      0: () => {
        if (!first) return kit.write('a.md'), DONE;
        first = false;
        kit.runner.suspend();
        return DONE;
      },
    }));
    const { id } = await kit.carry('x');
    kit.start().resume();
    await kit.runner.idle();
    expect(kit.job(id).status).toBe('done');
    expect(kit.turns(0)[0]).not.toContain('Look at what is already done');
    expect(kit.turns(0)[1]).toContain('Look at what is already done');
  });
});

describe('how often a step is tried', () => {
  const nth = (n: number) => (k: () => JobKit): Partial<Record<number, Play>> => ({ 0: () => (k().turns(0).length >= n && k().write('a.md'), DONE) });
  const tried = async (n: number, job: { persist?: boolean; tries?: number | 'no_limit' }) => {
    const kit = kitOf([step('a')], nth(n));
    const { id } = kit.runner.start({ threadId: kit.chat, goal: 'x', ...job });
    await kit.runner.idle();
    return { kit, job: kit.job(id) };
  };

  it('ten stays the default of Goal mode, and a goal can raise it', async () => {
    expect((await tried(12, { persist: true })).job).toMatchObject({ status: 'blocked', block: { kind: 'stuck' } });
    const raised = await tried(12, { persist: true, tries: 12 });
    expect(raised.job).toMatchObject({ status: 'done', tries: 12 });
    expect((await tried(4, { tries: 3 })).job.block?.question).toContain('after 3 tries');
  });

  it('with no limit it goes on until it passes, and rests longer between tries after the tenth', async () => {
    const { kit, job } = await tried(25, { tries: 'no_limit' });
    expect(job).toMatchObject({ status: 'done', tries: 0 });
    expect(kit.turns(0)).toHaveLength(25);
    expect(kit.slept.slice(0, 3)).toEqual([60_000, 120_000, 180_000]);
    expect(Math.max(...kit.slept)).toBe(600_000);
  });

  it('in God mode a step that keeps failing lets the others go first', async () => {
    const kit = kitOf([step('a'), step('b')], nth(11));
    const { id } = await kit.carry('x', { job: { tries: 'no_limit' } });
    expect(kit.job(id).status).toBe('done');
    const order = kit.player.prompts.slice(1).map((p) => /^Step (\d+)/m.exec(p)?.[1]);
    expect(order).toEqual([...Array.from({ length: 10 }, () => '1'), '2', '1']);
  });

  it('refuses a number that is none', () => {
    const kit = kitOf([step('a')]);
    for (const tries of [0, -1, 1.5, 1001]) expect(() => kit.runner.start({ threadId: kit.chat, goal: 'x', tries }), String(tries)).toThrow(JobTriesError);
  });
});

it('a job without God mode acts as before', async () => {
  const kit = kitOf([step('a'), step('b', { after: [0] })], () => ({ 0: () => blocked('login', 'Sign in') }));
  const { id } = kit.runner.start({ threadId: kit.chat, goal: 'x' });
  await kit.runner.idle();
  expect(kit.job(id)).toMatchObject({ status: 'blocked', block: { kind: 'login', position: 0 } });
  expect(kit.step(id, 0).parked).toBeUndefined();
  expect(kit.turns(1)).toHaveLength(0);
  for (const prompt of kit.player.prompts) expect(prompt).not.toContain('God mode');
});
