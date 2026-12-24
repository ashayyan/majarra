/** What becomes of a God mode session when the app went away while it was on. */
import { beforeEach, describe, expect, it } from 'vitest';
import { decideRestart, type AppStart } from '../../src/policy/god-restart.js';
import { GodKit, MINUTE, START, bash, pay } from './god-kit.js';

const HEARTBEAT = new Date(START).toISOString();
const facts = (over: Partial<AppStart> = {}): AppStart => ({
  session: { status: 'on', bootId: 'boot-1', heartbeatAt: HEARTBEAT },
  bootId: 'boot-1',
  crashed: true,
  updated: false,
  now: START + 10 * MINUTE,
  ...over,
});

describe('the crash rule, line by line', () => {
  const rows: [string, Partial<AppStart>, ReturnType<typeof decideRestart>][] = [
    ['the app crashed, ten minutes ago at most', {}, 'carry_on'],
    ['the app updated itself', { crashed: false, updated: true }, 'carry_on'],
    ['it was away for longer than ten minutes', { now: START + 10 * MINUTE + 1 }, 'pause'],
    ['the update took longer than ten minutes', { crashed: false, updated: true, now: START + 11 * MINUTE }, 'pause'],
    ['the computer restarted', { bootId: 'boot-2' }, 'pause'],
    ['the computer restarted and closed the app in good order', { bootId: 'boot-2', crashed: false }, 'pause'],
    ['nobody can tell whether the computer restarted', { bootId: '' }, 'pause'],
    ['the clock went back', { now: START - 1 }, 'pause'],
    ['it was paused before', { session: { status: 'paused', bootId: 'boot-1', heartbeatAt: HEARTBEAT } }, 'pause'],
    ['the person closed the app', { crashed: false }, 'end'],
    ['it had ended', { session: { status: 'ended', bootId: 'boot-1', heartbeatAt: HEARTBEAT } }, 'end'],
  ];
  it.each(rows)('%s', (_what, over, expected) => expect(decideRestart(facts(over))).toBe(expected));
});

describe('a session after a restart', () => {
  let kit: GodKit;
  let chat: string;
  beforeEach(() => {
    kit = new GodKit();
    chat = kit.chat();
  });
  const [crash, bootTwo] = [{ crashed: true, updated: false }, { bootId: 'boot-2' }];

  it('carries on after a crash, with what was spent and the time it had', async () => {
    kit.on(chat, { cap: 100 });
    await kit.judge(chat, pay(60), { toolCallId: 'a' });
    kit.god.toolEnded('run', 'a', true);
    kit.now += 5 * MINUTE;
    kit.start().restart(crash);
    expect(kit.god.state().sessions).toMatchObject([{ status: 'on', spent: 60, waiting: 0, endsAt: new Date(START + 60 * MINUTE).toISOString() }]);
    expect(await kit.says(chat, bash('ls'))).toBe('allow');
    expect(await kit.says(chat, pay(50))).toBe('park');
  });

  it('paused judges off and keeps the time left', async () => {
    const id = kit.on(chat, { minutes: 60 });
    kit.now += 20 * MINUTE;
    kit.god.beat();
    kit.now += 300 * MINUTE;
    kit.start(bootTwo).restart(crash);
    expect(kit.god.state().sessions).toMatchObject([{ id, status: 'paused' }]);
    expect(kit.god.covers(chat, null)).toBe(false);
    expect(await kit.says(chat, bash('ls'), { startedAt: kit.now })).toBe('off');
    expect(kit.store.get(id)).toMatchObject({ status: 'paused', leftMs: 40 * MINUTE });

    // Another restart of the computer does not take from it.
    kit.now += 24 * 60 * MINUTE;
    kit.start({ bootId: 'boot-3' }).restart(crash);
    expect(kit.god.confirm(id)).toBe(true);
    expect(kit.god.confirm(id)).toBe(false);
    expect(kit.god.state().sessions).toMatchObject([{ status: 'on', endsAt: new Date(kit.now + 40 * MINUTE).toISOString() }]);
    expect(await kit.says(chat, bash('ls'))).toBe('allow');
  });

  it('ends when its time ran out while the app was away', () => {
    const id = kit.on(chat, { minutes: 15 });
    kit.now += 14 * MINUTE;
    kit.god.beat();
    kit.now += 2 * MINUTE;
    kit.start().restart(crash);
    expect(kit.god.state().sessions).toEqual([]);
    expect(kit.store.get(id)).toMatchObject({ status: 'ended', ended: 'window' });
  });

  it('a purchase in flight at the crash is parked, not repeated', async () => {
    const id = kit.on(chat, { cap: 100 });
    expect(await kit.says(chat, pay(60))).toBe('allow');
    kit.start().restart(crash);
    expect(kit.god.state().sessions).toMatchObject([{ spent: 60, waiting: 1 }]);
    expect(kit.store.pending(id)).toMatchObject([{ parked: 'payment', text: expect.stringContaining('Check whether this was bought') }]);
    expect(await kit.says(chat, pay(60))).toBe('park');
    expect(await kit.says(chat, pay(30))).toBe('allow');

    // It is asked about once, however often the app starts.
    kit.god.toolEnded('run', 'call-3', true);
    kit.start().restart(crash);
    expect(kit.entries(id).filter((e) => e.text.startsWith('Check whether'))).toHaveLength(1);
  });

  it('a purchase the browser was paying for is not counted open again either', () => {
    const id = kit.on(chat);
    expect(kit.god.purchase(chat, null, { amount: 30, currency: 'SAR' })).toBe('ok');
    kit.start().restart(crash);
    expect(kit.store.pending(id)).toHaveLength(1);
    expect(kit.god.purchase(chat, null, { amount: 30, currency: 'SAR' })).toBe('off');
  });

  it('a purchase whose run ended with no answer is parked, and one that went through is not', async () => {
    const id = kit.on(chat, { cap: 100 });
    await kit.judge(chat, pay(10), { runId: 'r1', toolCallId: 'a' });
    kit.god.toolEnded('r1', 'a', true);
    await kit.judge(chat, pay(20), { runId: 'r1', toolCallId: 'b' });
    kit.god.runEnded('r1');
    expect(kit.store.pending(id)).toMatchObject([{ parked: 'payment', text: expect.stringContaining('20 SAR') }]);
    expect(await kit.says(chat, pay(10))).toBe('allow');
  });

  it('an end that could not be written is written at the next beat, so a crash does not bring it back', () => {
    const id = kit.on(chat);
    const save = kit.store.save.bind(kit.store);
    kit.store.save = () => {
      throw new Error('disk full');
    };
    kit.god.stop(id, 'kill_switch');
    kit.store.save = save;
    kit.god.beat();
    kit.start().restart(crash);
    expect(kit.god.state().sessions).toEqual([]);
    expect(kit.store.get(id)).toMatchObject({ status: 'ended', ended: 'kill_switch' });
  });

  it('a changed row covers nothing', () => {
    kit.on(chat, { cap: 10 });
    kit.db.exec('UPDATE god_session SET cap = 9999');
    kit.start().restart(crash);
    expect(kit.god.state().sessions).toEqual([]);
  });
});
