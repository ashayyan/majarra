/** createGodMode: God mode with what it reads from the store, as main makes it. */
import { randomUUID } from 'node:crypto';
import { GOD_MODE_PHRASE } from '@majarra/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JobStore } from '../../src/jobs/job-store.js';
import { MachineStore } from '../../src/machines/machine-store.js';
import { createGodMode, type GodModeDeps } from '../../src/policy/god-wiring.js';
import { createRedactor } from '../../src/secrets/redact.js';
import { GodKit, bash, call } from './god-kit.js';

const AT = '2026-12-24T10:00:00.000Z';
let kit: GodKit;
let machines: MachineStore;
let deps: GodModeDeps;
beforeEach(() => {
  kit = new GodKit();
  machines = new MachineStore(kit.db);
  deps = {
    db: kit.db,
    sealKey: new Uint8Array(32).fill(1),
    redactor: createRedactor(() => []),
    machines,
    folderOf: () => process.cwd(),
    home: '/home/me',
    temp: [],
    ownFolders: [],
    snapshots: { take: () => Promise.reject(new Error('x')), takeFile: () => Promise.reject(new Error('x')) },
    settingsFolder: '/nowhere',
    exec: { run: () => Promise.reject(new Error('no such computer')) },
    machineCopies: { folder: () => Promise.reject(new Error('x')), file: () => Promise.reject(new Error('x')), system: () => Promise.reject(new Error('x')) },
    bootId: 'b',
    appVersion: '1',
    now: () => kit.now,
  };
});
afterEach(() => kit.db.close());
const on = (made: ReturnType<typeof createGodMode>, threadId: string) =>
  made.godMode.enable({ scope: { kind: 'chat', threadId }, minutes: 60, untilJobEnd: false, cap: 0, currency: 'SAR', phrase: GOD_MODE_PHRASE });

describe('createGodMode', () => {
  it('covers helpers, not routines, and names the step of the job', async () => {
    const parked: unknown[] = [];
    const made = createGodMode({ ...deps, onParked: (e) => parked.push([e.itemPosition, e.threadId]) });
    const [top, helper] = [kit.chat(), kit.chat()];
    kit.helper(top, helper);
    const job = new JobStore(kit.db).create({ threadId: top, goal: 'Ship it' });
    new JobStore(kit.db).linkRun(job.id, kit.run(top), 0);
    expect(on(made, top)).toBe('ok');
    expect(await made.godMode.judge(kit.ctx(helper), call('Conjure', { a: 1 }))).toMatchObject({ action: 'park' });
    expect(parked).toEqual([[0, helper]]);
    expect(made.store.open()).toMatchObject([{ jobId: job.id }]);

    const { id, threadId } = kit.bot('Routine');
    const routine = randomUUID();
    kit.db.prepare(`INSERT INTO routine (id, name, bot_id, prompt, schedule_json, timezone, created_at, updated_at) VALUES (?, 'r', ?, 'x', '{}', 'UTC', ?, ?)`).run(routine, id, AT, AT);
    const run = kit.run(threadId);
    kit.db.prepare("INSERT INTO routine_run (run_id, routine_id, trigger, created_at) VALUES (?, ?, 'schedule', ?)").run(run, routine, AT);
    const itsHelper = kit.chat();
    kit.helper(threadId, itsHelper);
    on(made, threadId);
    on(made, itsHelper);
    expect([made.godMode.covers(threadId, id), made.godMode.covers(itsHelper, null)]).toEqual([false, false]);
    kit.db.prepare("UPDATE run SET status = 'done' WHERE id = ?").run(run);
    expect([made.godMode.covers(threadId, id), made.godMode.covers(itsHelper, null)]).toEqual([true, false]);
    kit.run(threadId);
    expect(made.godMode.covers(itsHelper, null)).toBe(true);
  });

  it('ties a session to the open goal of its chat, before the goal has a run on its record', () => {
    const made = createGodMode(deps);
    const [later, open] = [kit.chat(), kit.chat()];
    const jobs = new JobStore(kit.db);
    const goal = jobs.create({ threadId: open, goal: 'Ship it' });
    expect([on(made, later), on(made, open)]).toEqual(['ok', 'ok']);
    const ship = jobs.create({ threadId: later, goal: 'Ship it later' });
    made.godMode.runStarted(later);
    expect(Object.fromEntries(made.store.open().map((s) => [s.scope.kind === 'chat' ? s.scope.threadId : '', s.jobId]))).toEqual({ [later]: ship.id, [open]: goal.id });
  });

  it('works on the computer of the chat, and only one that runs programs', async () => {
    const made = createGodMode(deps);
    const chat = kit.chat();
    const box = machines.add({ kind: 'docker', name: 'Box', container: 'box', context: null, workdir: '/srv' });
    machines.setForThread(chat, box.id);
    expect(on(made, chat)).toBe('not_that_place');
    const there = { scope: { kind: 'chat', threadId: chat }, target: { kind: 'machine', machineId: box.id }, minutes: 60, untilJobEnd: false, cap: 0, currency: 'SAR', phrase: GOD_MODE_PHRASE } as const;
    expect(made.godMode.enable(there)).toBe('ok');
    // It cannot be reached, so nothing is known of the place and nothing runs.
    expect((await made.godMode.judge(kit.ctx(chat), bash('ls'))).action).not.toBe('allow');
    machines.setForThread(chat, null);
    expect(made.godMode.covers(chat, null)).toBe(false);
  });

  it('keeps its sessions over a crash', () => {
    const chat = kit.chat();
    on(createGodMode(deps), chat);
    const next = createGodMode(deps);
    next.godMode.restart({ crashed: true, updated: false });
    expect(next.godMode.state().sessions).toMatchObject([{ status: 'on' }]);
    expect(next.store.open()).toHaveLength(1);
  });
});
