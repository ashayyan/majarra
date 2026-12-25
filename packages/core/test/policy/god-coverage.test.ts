/** Which chats a God mode session covers, and until when an engine may go on with nobody there. */
import { beforeEach, describe, expect, it } from 'vitest';
import { GodKit, MACHINE, MINUTE, bash, call, pay } from './god-kit.js';

let kit: GodKit;
let top: string;
beforeEach(() => {
  kit = new GodKit();
  top = kit.chat('top');
});
const covered = (id: string, botId: string | null = null): boolean => kit.god.covers(id, botId);

describe('coverage', () => {
  it('covers a helper of a helper and a team step', async () => {
    const [helper, deeper, role, ofRole] = ['h', 'hh', 'r', 'rh'].map((name) => kit.chat(name)) as [string, string, string, string];
    kit.helper(top, helper);
    kit.helper(helper, deeper);
    kit.role(top, role);
    kit.helper(role, ofRole);
    kit.on(top);
    for (const id of [top, helper, deeper, role, ofRole]) {
      expect(covered(id)).toBe(true);
      expect(await kit.says(id, bash('ls'))).toBe('allow');
    }
  });

  it('does not cover the parent, a sibling chat or a routine', async () => {
    const [helper, sibling, byRoutine] = ['h', 's', 'r'].map((name) => kit.chat(name)) as [string, string, string];
    kit.helper(top, helper);
    kit.helper(top, sibling);
    kit.on(helper);
    expect([covered(helper), covered(top), covered(sibling)]).toEqual([true, false, false]);
    expect(await kit.says(top, bash('ls'))).toBe('off');
    // The run says that nobody started it.
    expect(await kit.says(helper, bash('ls'), { unattended: true })).toBe('off');

    // A chat that works for a routine's run, though the run itself does not say so.
    const routine = kit.bot('Routine');
    const run = kit.run(routine.threadId);
    kit.db.exec("PRAGMA foreign_keys = OFF; INSERT INTO routine_run (run_id, routine_id, trigger, created_at) SELECT id, 'x', 'schedule', started_at FROM run");
    kit.helper(routine.threadId, byRoutine);
    kit.on(top, { scope: { kind: 'bot', botId: routine.id } });
    expect(covered(byRoutine)).toBe(false);
    expect(covered(routine.threadId, routine.id)).toBe(false);
    kit.db.prepare("UPDATE run SET status = 'done' WHERE id = ?").run(run);
    expect(covered(routine.threadId, routine.id)).toBe(true);
  });

  it('a session of a bot covers its chats and what works for them, on every run it answers', () => {
    const bot = kit.bot('Ship');
    const helper = kit.chat('helper');
    kit.helper(bot.threadId, helper);
    kit.start({ botOf: (id) => (id === bot.threadId ? bot.id : undefined) });
    kit.on(top, { scope: { kind: 'bot', botId: bot.id } });
    expect([covered(bot.threadId), covered(helper), covered(top), covered(top, bot.id)]).toEqual([true, true, false, true]);
  });

  it('a chat moved to another machine stops being covered', async () => {
    kit.on(top);
    expect(covered(top)).toBe(true);
    kit.targets.set(top, { kind: 'machine', machineId: MACHINE });
    expect(covered(top)).toBe(false);
    expect(await kit.says(top, bash('ls'))).toBe('off');
    kit.targets.delete(top);
    expect(covered(top)).toBe(true);
  });

  it('a session on a server covers the browser and apps there, and no app of this PC', async () => {
    kit.targets.set(top, { kind: 'machine', machineId: MACHINE });
    kit.on(top, { target: { kind: 'machine', machineId: MACHINE } });
    expect(await kit.says(top, call('mcp__majarra__web_browser__open', { url: 'https://example.com' }))).toBe('allow');
    expect(await kit.says(top, call('mcp__majarra__gmail__send_email', { to: 'a@b.c' }))).toBe('allow');
    expect(await kit.says(top, call('mcp__majarra__pc_control__look', {}))).toBe('park');
    expect(kit.god.coveredBots()).toEqual([]);
  });

  it('this PC’s apps open for the bots of a chat and of its helpers', () => {
    const [one, two] = [kit.bot('One'), kit.bot('Two')];
    kit.helper(one.threadId, two.threadId);
    kit.start({ botOf: (id) => (id === one.threadId ? one.id : id === two.threadId ? two.id : undefined) });
    expect(kit.god.coversBot(one.id)).toBe(false);
    kit.on(one.threadId);
    expect(kit.god.coveredBots().sort()).toEqual([one.id, two.id].sort());
  });

  it('spent is one sum across the team', async () => {
    const [helper, role] = [kit.chat('h'), kit.chat('r')];
    kit.helper(top, helper);
    kit.role(top, role);
    kit.on(top, { cap: 100 });
    expect([await kit.says(top, pay(40)), await kit.says(helper, pay(30)), await kit.says(role, pay(20)), await kit.says(helper, pay(15))]).toEqual(['allow', 'allow', 'allow', 'park']);
    expect(kit.god.state().sessions[0]?.spent).toBe(90);
  });
});

describe('with nobody at the computer', () => {
  it('an engine that needs the person stops at 4 hours and a Claude step goes on', async () => {
    const id = kit.on(top, { minutes: 720 });
    kit.now += 240 * MINUTE - 1;
    expect(kit.god.unattended(top)).toBe(false);
    expect(await kit.says(top, bash('ls'), { engine: 'codex' })).toBe('allow');
    kit.now += 1;
    expect(kit.god.unattended(top)).toBe(true);
    expect(await kit.judge(top, bash('ls'), { engine: 'codex' })).toMatchObject({ action: 'park', note: expect.stringContaining('needs you at the computer') });
    expect(await kit.says(top, bash('ls'), { engine: 'devin' })).toBe('park');
    expect(await kit.says(top, bash('ls'), { engine: 'an-engine-nobody-knows' })).toBe('park');
    expect(await kit.says(top, bash('ls'), { engine: null })).toBe('park');
    expect(await kit.says(top, bash('ls'), { engine: 'claude' })).toBe('allow');
    expect(kit.store.pending(id)).toHaveLength(1);
  });

  it('Carry on counts as the person being there', async () => {
    const id = kit.on(top, { minutes: 720 });
    kit.now += 300 * MINUTE;
    kit.god.beat();
    kit.start({ bootId: 'boot-2' }).restart({ crashed: true, updated: false });
    expect(kit.god.confirm(id)).toBe(true);
    expect(kit.god.unattended(top)).toBe(false);
    expect(await kit.says(top, bash('ls'), { engine: 'codex' })).toBe('allow');
  });
});
