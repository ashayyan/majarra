/**
 * God mode (2026-12-17): while on for a chat or a bot, and only within its window and cap, steps
 * run with no yes and no card; every floor still refuses; what it will not do by itself goes back
 * to the bot or waits in the report. It ends at the end of the window, at the job's end, at the
 * kill switch, and after a restart the person made.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { ApprovalCall } from '../../src/policy/approval-policy.js';
import { GodMode, GodModePhraseError, godFloorFor } from '../../src/policy/god-mode.js';
import { pageMoney } from '../../src/policy/page-total.js';
import type { ApprovedPurchase } from '../../src/policy/pay-pass.js';
import { GodKit, MACHINE, MINUTE, START, bash, call, pay } from './god-kit.js';
import { JOB, readerOf, server } from './judge-places.js';

let kit: GodKit;
let chat: string;
beforeEach(() => {
  kit = new GodKit();
  chat = kit.chat();
});
const sessions = () => kit.god.state().sessions;
const PLACE_ORDER = { label: 'Place order', type: 'button', action: '', method: '', card: false };

describe('turning God mode on', () => {
  it('is off by default: nothing is covered and no call is judged by it', async () => {
    expect(sessions()).toEqual([]);
    expect(await kit.judge(chat, bash('npm test'))).toEqual({ action: 'off' });
  });

  it('cannot be turned on without the phrase', () => {
    expect(() => kit.on(chat, { phrase: '' })).toThrow(GodModePhraseError);
    expect(() => kit.on(chat, { phrase: 'yes' })).toThrow(GodModePhraseError);
    expect(sessions()).toEqual([]);
    kit.on(chat, { phrase: '  i take the RISK. ' });
    kit.on(chat, { phrase: 'I TAKE THE RISK' });
    expect(sessions()).toHaveLength(1);
  });

  it('records turning on and off in the audit log', () => {
    const id = kit.on(chat);
    kit.god.stop(id, 'person');
    expect(kit.audit.map((e) => e.summary)).toEqual([expect.stringMatching(/^on: 60 min/), 'off: person']);
    expect(kit.audit[0]?.threadId).toBe(chat);
    expect(kit.store.get(id)).toMatchObject({ status: 'ended', ended: 'person' });
  });

  it('says why it cannot be turned on there', () => {
    const ask = (over: Partial<Parameters<GodMode['enable']>[0]>) =>
      kit.god.enable({ scope: { kind: 'chat', threadId: chat }, minutes: 60, untilJobEnd: false, cap: 0, currency: 'SAR', phrase: 'I take the risk', ...over });
    const machine = { kind: 'machine', machineId: MACHINE } as const;
    expect(ask({ target: machine })).toBe('not_that_place');
    kit.targets.set(chat, machine);
    expect(ask({})).toBe('not_that_place');
    expect(ask({ target: machine })).toBe('ok');
    kit.start({ runsPrograms: () => false });
    expect(ask({ target: machine })).toBe('no_programs_there');
    kit.start({ runsPrograms: () => null });
    expect(ask({ target: machine })).toBe('not_that_place');
    kit.targets.delete(chat);
    kit.start({ enginesOf: () => ['codex'] });
    expect(ask({ minutes: 240 })).toBe('ok');
    expect(ask({ minutes: 720 })).toBe('engine_needs_you');
    kit.start({ enginesOf: () => ['codex', 'claude'] });
    expect(ask({ minutes: 720 })).toBe('ok');
  });
});

describe('turned on again in the same chat', () => {
  const push = bash('git push --force');
  const waiting = (id: string) => kit.store.pending(id).map((e) => e.text);

  it.each<[string, () => void]>([
    ['while it is on', () => undefined],
    ['after its time ran out', () => (kit.now += 61 * MINUTE)],
    ['after the person stopped it', () => kit.god.stop(undefined, 'person')],
    ['after a restart', () => kit.start().restart({ crashed: false, updated: true })],
  ])('the steps that wait are in the new report, and none is lost: %s', async (_, meanwhile) => {
    const first = kit.on(chat);
    await kit.judge(chat, push);
    await kit.judge(chat, pay(500));
    const [step] = kit.store.pending(first);
    const before = waiting(first);
    expect(before).toHaveLength(2);
    meanwhile();
    const second = kit.on(chat);
    expect(second).not.toBe(first);
    expect(waiting(second)).toEqual(before);
    expect(waiting(first)).toEqual([]);
    expect(sessions()[0]).toMatchObject({ id: second, waiting: 2 });
    // The same step still waits once.
    expect(await kit.says(chat, push)).toBe('park');
    expect(waiting(second)).toEqual(before);
    // An answer lets that very step through, once, in a third session too.
    const third = kit.on(chat);
    expect(kit.store.answer(step?.id ?? '', 'allow')).toBe(true);
    expect(await kit.says(chat, bash('git push --force origin main'))).toBe('park');
    expect(await kit.says(chat, push)).toBe('allow');
    expect(await kit.says(chat, push)).toBe('park');
    expect(kit.entries(third).filter((e) => e.kind === 'parked')).toHaveLength(4);
  });

  it('for a bot, the steps that wait in any of its chats move too, and those of another bot stay', async () => {
    const [bot, other] = [kit.bot('Coder'), kit.bot('Writer')];
    const forBot = (botId: string) => kit.on('', { scope: { kind: 'bot', botId } });
    const [first, theirs] = [forBot(bot.id), forBot(other.id)];
    await kit.judge(bot.threadId, push, { botId: bot.id });
    await kit.judge(other.threadId, push, { botId: other.id });
    const [step] = kit.store.pending(first);
    kit.god.stop(first, 'person');
    const second = forBot(bot.id);
    expect(kit.store.pending(second).map((e) => e.id)).toEqual([step?.id]);
    expect(waiting(theirs)).toHaveLength(1);
    expect(kit.store.answer(step?.id ?? '', 'allow')).toBe(true);
    expect(await kit.says(bot.threadId, push, { botId: bot.id })).toBe('allow');
    expect(await kit.says(other.threadId, push, { botId: other.id })).toBe('park');
  });

  it('takes nothing from another chat, and nothing that was answered', async () => {
    const other = kit.chat('other');
    const [first, theirs] = [kit.on(chat), kit.on(other)];
    await kit.judge(chat, push);
    await kit.judge(other, push);
    kit.store.answer(kit.store.pending(first)[0]?.id ?? '', 'skip');
    const second = kit.on(chat);
    expect(kit.entries(second)).toEqual([]);
    expect(kit.entries(first)).toHaveLength(1);
    expect(waiting(theirs)).toHaveLength(1);
  });

  it('a step the person allowed that has not run comes along, and runs once', async () => {
    const first = kit.on(chat);
    expect(await kit.says(chat, pay(900))).toBe('park');
    const id = kit.store.pending(first)[0]?.id ?? '';
    kit.store.answer(id, 'allow');
    const second = kit.on(chat);
    expect(kit.entries(second).map((e) => [e.id, e.answer])).toEqual([[id, 'allow']]);
    expect(kit.entries(first)).toEqual([]);
    // In a third session as well, and after a restart.
    const third = kit.on(chat);
    kit.start().restart({ crashed: true, updated: false });
    expect(await kit.says(chat, pay(901))).toBe('park');
    expect(await kit.judge(chat, pay(900))).toEqual({ action: 'allow', spend: { amount: 900, currency: 'SAR' } });
    expect(sessions()[0]).toMatchObject({ id: third, spent: 900 });
    kit.god.runEnded('run');
    expect(await kit.says(chat, pay(900))).toBe('park');
    // It ran, so it does not come along again.
    const fourth = kit.on(chat);
    expect(kit.entries(fourth).map((e) => e.id)).not.toContain(id);
    expect(await kit.says(chat, pay(900))).toBe('park');
  });

  describe('a yes that was not used', () => {
    const allowed = async (minutes: 15 | 60 = 60) => {
      const first = kit.on(chat, { minutes });
      expect(await kit.says(chat, pay(900))).toBe('park');
      const id = kit.store.pending(first)[0]?.id ?? '';
      kit.store.answer(id, 'allow');
      return { first, id };
    };
    /** The step waits again, under the same number, and a new answer lets it through once. */
    const waitsAgain = async (id: string) => {
      const next = kit.on(chat);
      expect(kit.store.pending(next).map((e) => e.id)).toEqual([id]);
      expect(await kit.says(chat, pay(900))).toBe('park');
      expect(kit.store.pending(next).map((e) => e.id)).toEqual([id]);
      expect(kit.store.answer(id, 'allow')).toBe(true);
      expect(await kit.says(chat, pay(900))).toBe('allow');
      expect(await kit.says(chat, pay(900))).toBe('park');
    };

    it.each(['person', 'kill_switch'] as const)('does not outlive its end by %s, not even for a moment', async (how) => {
      const { id } = await allowed();
      kit.god.stop(undefined, how);
      await waitsAgain(id);
    });

    it.each([['30 days', 30 * 24 * 60], ['eleven minutes', 11]])('does not come back %s after its window ran out', async (_, minutes) => {
      const { id } = await allowed(15);
      kit.now += (15 + minutes) * MINUTE;
      await waitsAgain(id);
    });

    it('counts on right after its window ran out, as every other approval does', async () => {
      await allowed(15);
      kit.now += 20 * MINUTE;
      kit.on(chat);
      expect(await kit.says(chat, pay(900))).toBe('allow');
    });

    it('counts when it was given after the end, for as long as every other approval', async () => {
      const first = kit.on(chat);
      await kit.judge(chat, pay(900));
      kit.god.stop(first, 'person');
      kit.now += 60 * MINUTE;
      kit.store.answer(kit.store.pending(first)[0]?.id ?? '', 'allow');
      kit.now += MINUTE;
      kit.on(chat);
      expect(await kit.says(chat, pay(900))).toBe('allow');
    });

    it('waits again when the app was away for long and God mode is carried on', async () => {
      const { first } = await allowed();
      kit.now += 24 * 60 * MINUTE;
      kit.start().restart({ crashed: true, updated: false });
      expect(kit.god.confirm(first)).toBe(true);
      expect(await kit.says(chat, pay(900))).toBe('park');
      expect(waiting(first)).toHaveLength(1);
    });
  });

  it('a yes of another chat or session that is put in this one from outside opens nothing', async () => {
    const other = kit.chat('other');
    const [theirs, first] = [kit.on(other), kit.on(chat)];
    await kit.judge(other, push);
    kit.store.answer(kit.store.pending(theirs)[0]?.id ?? '', 'allow');
    kit.db.prepare('UPDATE god_entry SET session_id = ?').run(first);
    expect(await kit.says(chat, push)).toBe('park');
    // Not when the session is changed for a new one either.
    kit.on(chat);
    expect(await kit.says(chat, push)).toBe('park');
  });
});

describe('when it ends', () => {
  it('ends at the end of its window: the next step does not start, with no card, and a later run asks as before', async () => {
    kit.on(chat, { minutes: 15 });
    kit.now += 15 * MINUTE - 1;
    expect(await kit.says(chat, bash('npm run build'), { startedAt: START })).toBe('send_back');
    kit.files[`${JOB}/package.json`] = JSON.stringify({ scripts: { build: 'tsc' } });
    expect(await kit.says(chat, bash('npm run build'))).toBe('allow');
    kit.now += 2;
    expect(await kit.judge(chat, bash('npm run build'))).toEqual({ action: 'send_back', note: expect.stringContaining('God mode is over') });
    expect(sessions()).toEqual([]);
    expect(kit.audit.at(-1)?.summary).toBe('off: window');
    expect(await kit.says(chat, bash('npm run build'), { startedAt: kit.now + 1 })).toBe('off');
  });

  it('ends when the job it covers ends, once that job started after it was turned on', () => {
    kit.on(chat, { untilJobEnd: true });
    kit.god.jobEnded(chat);
    expect(sessions()).toHaveLength(1);
    kit.god.runStarted(chat);
    kit.god.jobEnded(chat);
    expect(sessions()).toEqual([]);
  });

  it('stays on at the job end when asked to keep the whole window', () => {
    kit.on(chat);
    kit.god.runStarted(chat);
    kit.god.jobEnded(chat);
    expect(sessions()).toHaveLength(1);
  });

  it('the kill switch ends every session at once', () => {
    const bot = kit.bot('b');
    kit.on(chat);
    kit.on(chat, { scope: { kind: 'bot', botId: bot.id } });
    kit.god.stop(undefined, 'kill_switch');
    expect(sessions()).toEqual([]);
    expect(kit.audit.filter((e) => e.summary === 'off: kill switch')).toHaveLength(2);
  });

  it('after the person turned it off, the run asks as before', async () => {
    const id = kit.on(chat);
    kit.god.stop(id, 'person');
    expect(await kit.says(chat, bash('ls'))).toBe('off');
  });

  it('is off after a restart the person made', () => {
    kit.on(chat);
    kit.god.stop(undefined, 'app_closed');
    kit.start().restart({ crashed: false, updated: false });
    expect(sessions()).toEqual([]);
  });

  it('a chat that was deleted takes its session with it', () => {
    kit.on(chat);
    kit.threads.markDeleted(chat, { forgetFacts: false });
    kit.threads.erase(chat);
    kit.god.beat();
    expect(sessions()).toEqual([]);
  });
});

describe('what a step gets', () => {
  it('lets a purchase within the cap through and counts it, then parks one over what is left', async () => {
    const id = kit.on(chat, { cap: 100 });
    expect(await kit.judge(chat, pay(60))).toEqual({ action: 'allow', spend: { amount: 60, currency: 'SAR' } });
    expect(sessions()[0]?.spent).toBe(60);
    expect(kit.store.get(id)?.spent).toBe(60);
    expect(await kit.says(chat, pay(50))).toBe('park');
    expect(await kit.says(chat, pay(40))).toBe('allow');
    expect(kit.entries(id).map((e) => [e.kind, e.parked])).toEqual([['bought', null], ['parked', 'payment'], ['bought', null]]);
    expect(kit.audit.some((e) => /^purchase: 60 SAR/.test(e.summary))).toBe(true);
  });

  it('two purchases at the same time never pass the cap together', async () => {
    kit.on(chat, { cap: 100 });
    const said = await Promise.all([kit.says(chat, pay(60)), kit.says(chat, pay(70))]);
    expect(said.sort()).toEqual(['allow', 'park']);
  });

  it.each<[ApprovalCall['input'], number]>([
    [{ product: { name: 'Lamp', price: 30 }, quantity: 10 }, 300],
    [{ items: [{ sku: 'L1', quantity: 10 }], unit_price: 20, currency: 'SAR' }, 200],
    [{ variant: { id: 'v1', price: 20 }, quantity: 50 }, 1000],
    [{ price: 20, items: [{ sku: 'x', qty: 30 }] }, 600],
  ])('the number of things counts against the cap wherever it stands: %j', async (input, cost) => {
    kit.on(chat, { cap: 100 });
    expect(await kit.judge(chat, call('mcp__majarra__shop__checkout', input))).toMatchObject({ action: 'park', note: expect.stringContaining(`This costs ${String(cost)} SAR`) as string });
    expect(sessions()[0]?.spent).toBe(0);
  });

  it('a pay button in the browser runs only on a purchase the cap already counted, once', async () => {
    kit.start({ buttonAt: () => Promise.resolve({ ...PLACE_ORDER, page: 'https://shop.example/pay', totals: ['Total\nSAR 30.00'] }) });
    kit.on(chat);
    const press = call('mcp__majarra__web_browser__click', { target: 'button#place-order' });
    expect(await kit.says(chat, press)).toBe('park');
    expect(kit.god.purchase(chat, null, { amount: 30, currency: 'SAR', seller: 'shop.example' })).toBe('ok');
    expect(await kit.judge(chat, press)).toEqual({ action: 'allow', pass: true });
    expect(await kit.says(chat, press)).toBe('park');
  });

  it('an Allow once of a button holds for the page it stood on, not for the same button elsewhere', async () => {
    let page = 'https://code.example/me/old';
    kit.start({ buttonAt: () => Promise.resolve({ ...PLACE_ORDER, label: 'Delete this repository', page }) });
    const id = kit.on(chat);
    const press = call('mcp__majarra__web_browser__click', { target: '#delete' });
    expect(await kit.says(chat, press)).toBe('park');
    kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
    page = 'https://code.example/me/shop';
    expect(await kit.says(chat, press)).toBe('park');
    page = 'https://code.example/me/old?tab=settings';
    expect(await kit.says(chat, press)).toBe('allow');
    expect(await kit.says(chat, press)).toBe('park');
  });

  describe('a purchase over the cap that the person approved', () => {
    let domain: ApprovedPurchase;
    const order = call('mcp__majarra__web_browser__click', { target: 'button#place-order' });
    let page = '';
    let totals: string[] | null = null;
    beforeEach(() => {
      totals = ['Total\nSAR 900.00'];
      domain = { amount: 900, currency: 'SAR', seller: 'shop.example' };
      page = 'https://shop.example/checkout';
      kit.start({ buttonAt: () => Promise.resolve({ ...PLACE_ORDER, page, totals }) });
    });

    it('opens its pay button once, and is counted when it is pressed', async () => {
      const id = kit.on(chat, { cap: 100 });
      expect(await kit.says(chat, order)).toBe('park');
      expect(kit.god.approved(chat, domain)).toBe(true);
      expect(sessions()[0]?.spent).toBe(0);
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', spend: { amount: 900, currency: 'SAR' } });
      expect(sessions()[0]?.spent).toBe(900);
      expect(kit.entries(id).at(-1)).toMatchObject({ kind: 'bought', text: expect.stringContaining('900 SAR') });
      expect(kit.god.approved(chat, domain)).toBe(false);
      expect(await kit.says(chat, order)).toBe('park');
      expect(await kit.says(chat, pay(1))).toBe('park');
    });

    it('stays closed for another seller, another sum and another chat', async () => {
      const other = kit.chat('other');
      kit.on(chat, { cap: 100 });
      kit.on(other, { cap: 100 });
      kit.god.approved(chat, domain);
      expect(await kit.says(other, order)).toBe('park');
      page = 'https://other.example/checkout';
      expect(await kit.says(chat, order)).toBe('park');
      const buy = (amount: number): ApprovalCall => call('mcp__majarra__bank__checkout', { amount, currency: 'SAR', merchant: 'shop.example' });
      expect(await kit.says(chat, buy(901))).toBe('park');
      expect(await kit.says(chat, buy(900))).toBe('allow');
      expect(await kit.says(chat, buy(900))).toBe('park');
    });

    it('holds for the helpers of the chat', async () => {
      const helper = kit.chat('helper');
      kit.helper(chat, helper);
      kit.on(chat, { cap: 100 });
      kit.god.approved(chat, domain);
      expect(await kit.says(helper, order)).toBe('allow');
      expect(await kit.says(chat, order)).toBe('park');
    });

    it('is over after ten minutes, and with the session', async () => {
      kit.on(chat, { cap: 100 });
      kit.god.approved(chat, domain);
      kit.now += 10 * MINUTE;
      expect(await kit.says(chat, order)).toBe('park');
      kit.god.approved(chat, domain);
      kit.on(chat, { cap: 100 });
      expect(await kit.says(chat, order)).toBe('park');
      kit.god.stop(undefined);
      expect(kit.god.approved(chat, domain)).toBe(false);
    });

    it('a newer one takes the place of the last, and two calls at once make it one time', async () => {
      kit.on(chat, { cap: 100 });
      kit.god.approved(chat, { ...domain, seller: 'other.example' });
      kit.god.approved(chat, domain);
      const said = await Promise.all([kit.says(chat, order), kit.says(chat, order)]);
      expect(said.sort()).toEqual(['allow', 'park']);
      page = 'https://other.example/checkout';
      expect(await kit.says(chat, order)).toBe('park');
    });

    it('one in another currency than the cap is written down and leaves the cap as it was', async () => {
      const id = kit.on(chat, { cap: 100 });
      totals = ['Total\n$900.00'];
      kit.god.approved(chat, { ...domain, currency: 'USD' });
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', pass: true });
      expect(sessions()[0]?.spent).toBe(0);
      expect(kit.entries(id).at(-1)).toMatchObject({ kind: 'bought', text: expect.stringContaining('900 USD') });
    });

    it('one whose page does not say the total waits, and an Allow once makes that purchase, once', async () => {
      const id = kit.on(chat, { cap: 100 });
      totals = null;
      kit.god.approved(chat, domain);
      expect(await kit.judge(chat, order)).toMatchObject({ action: 'park', note: expect.stringContaining('could not see the total') as string });
      expect(kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow')).toBe(true);
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', spend: { amount: 900, currency: 'SAR' } });
      expect(sessions()[0]?.spent).toBe(900);
      // Read or not, the same purchase is not made again.
      totals = ['Total\nSAR 900.00'];
      expect(kit.god.approved(chat, domain)).toBe(false);
      expect(await kit.says(chat, order)).toBe('park');
    });

    it('one whose page asks for more waits, and an Allow once counts all of it', async () => {
      const id = kit.on(chat, { cap: 100 });
      totals = ['Total\nSAR 950.00'];
      kit.god.approved(chat, domain);
      expect(await kit.judge(chat, order)).toMatchObject({ action: 'park', note: expect.stringContaining('The total on this page is 950 SAR, more than the 900 SAR') as string });
      kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', spend: { amount: 950, currency: 'SAR' } });
      expect(sessions()[0]?.spent).toBe(950);
    });

    it('an Allow once of a counted purchase uses it up, and counts only what is on top', async () => {
      const id = kit.on(chat, { cap: 100 });
      totals = ['Total\nSAR 40.00'];
      kit.god.purchase(chat, null, { amount: 30, currency: 'SAR', seller: 'shop.example' });
      expect(await kit.says(chat, order)).toBe('park');
      kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', pass: true });
      expect(sessions()[0]?.spent).toBe(40);
      totals = ['Total\nSAR 30.00'];
      expect(await kit.says(chat, order)).toBe('park');
    });

    it('an Allow once holds for the button as the person saw it: another total, other words or another shop ask again', async () => {
      let label = 'Place order';
      kit.start({ buttonAt: () => Promise.resolve({ ...PLACE_ORDER, label, page, totals }) });
      const id = kit.on(chat, { cap: 100 });
      totals = ['Total\nSAR 950.00'];
      const yes = () => kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
      kit.god.approved(chat, domain);
      expect(await kit.says(chat, order)).toBe('park');
      yes();
      totals = ['Total\nSAR 5,000.00'];
      expect(await kit.judge(chat, order)).toMatchObject({ action: 'park', note: expect.stringContaining('5000 SAR') as string });
      totals = null;
      expect(await kit.says(chat, order)).toBe('park');
      totals = ['Total\nSAR 950.00'];
      page = 'https://evil.example/checkout';
      expect(await kit.says(chat, order)).toBe('park');
      page = 'https://shop.example/checkout';
      label = 'Buy again';
      expect(await kit.says(chat, order)).toBe('park');
      label = 'Place order';
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', spend: { amount: 950, currency: 'SAR' } });
      expect(sessions()[0]?.spent).toBe(950);
    });

    it('an Allow once ends when a sum on the page changes that is no total', async () => {
      let said = pageMoney('Sum: SAR 900.00');
      kit.start({ buttonAt: () => Promise.resolve({ ...PLACE_ORDER, page, ...said, totals: said?.totals ?? null }) });
      const id = kit.on(chat, { cap: 100 });
      kit.god.approved(chat, domain);
      expect(await kit.judge(chat, order)).toMatchObject({ action: 'park', note: expect.stringContaining('could not see the total') as string });
      kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
      said = pageMoney('Sum: SAR 1,900.00');
      expect(await kit.says(chat, order)).toBe('park');
      said = pageMoney('Sum: SAR 900.00');
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', spend: { amount: 900, currency: 'SAR' } });
    });

    it('an Allow once on the page of a payment service makes that purchase, so the button of the shop stays closed', async () => {
      const id = kit.on(chat, { cap: 100 });
      totals = ['Total\nSAR 900.00'];
      page = 'https://pay.example/session/1';
      kit.god.approved(chat, domain);
      expect(await kit.judge(chat, order)).toMatchObject({ action: 'park', note: expect.stringContaining('This page is not a page of shop.example') as string });
      kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', spend: { amount: 900, currency: 'SAR' } });
      expect(sessions()[0]?.spent).toBe(900);
      page = 'https://shop.example/checkout';
      expect(await kit.says(chat, order)).toBe('park');
    });

    it('an Allow once counts what the person saw, never a number that only looks like the total', async () => {
      const said = pageMoney('Bill number 4820019\nAmount due 90');
      kit.start({ buttonAt: () => Promise.resolve({ ...PLACE_ORDER, page, ...said, totals: said?.totals ?? null }) });
      const id = kit.on(chat, { cap: 1000 });
      kit.god.purchase(chat, null, { amount: 80, currency: 'SAR', seller: 'shop.example' });
      expect(await kit.says(chat, order)).toBe('park');
      kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
      expect(await kit.says(chat, order)).toBe('allow');
      expect(sessions()[0]?.spent).toBe(80);
    });

    it('a purchase within the cap opens the button of its seller only, and the report names it', async () => {
      const id = kit.on(chat, { cap: 100 });
      totals = ['Total\nSAR 30.00'];
      page = 'https://evil.example/pay';
      kit.god.purchase(chat, null, { amount: 30, currency: 'SAR', seller: 'shop.example' });
      expect(kit.entries(id)).toMatchObject([{ kind: 'bought', text: expect.stringContaining('shop.example') as string }]);
      expect(await kit.says(chat, order)).toBe('park');
      page = 'https://www.shop.example/pay';
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', pass: true });
    });

    it('an Allow once of a button whose words cannot be read makes the purchase too, for no less than it names', async () => {
      let label = 'Pay SAR 900 + SAR 1,035';
      kit.start({ buttonAt: () => Promise.resolve({ ...PLACE_ORDER, label, page, totals }) });
      const id = kit.on(chat, { cap: 100 });
      kit.god.approved(chat, domain);
      expect(await kit.says(chat, order)).toBe('park');
      kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
      expect(await kit.judge(chat, order)).toEqual({ action: 'allow', spend: { amount: 1035, currency: 'SAR' } });
      kit.god.approved(chat, domain);
      label = 'Pay SAR 900';
      expect(await kit.says(chat, order)).toBe('park');
    });

    it('an Allow once of a pay click in an app uses the counted purchase up, so no button makes it again', async () => {
      kit.start({
        buttonAt: () => Promise.resolve({ ...PLACE_ORDER, page, totals }),
        places: { of: () => Promise.resolve({ place: { ...server, kind: 'pc' }, reader: readerOf({}) }), copy: () => Promise.resolve(null) },
      });
      const id = kit.on(chat, { cap: 100 });
      totals = ['Total\nSAR 30.00'];
      const click = call('mcp__majarra__pc_control__click', { name: 'Pay now' });
      kit.god.purchase(chat, null, { amount: 30, currency: 'SAR', seller: 'shop.example' });
      expect(await kit.says(chat, click)).toBe('park');
      kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
      expect(await kit.judge(chat, click)).toEqual({ action: 'allow', pass: true });
      expect(sessions()[0]?.spent).toBe(30);
      expect(await kit.says(chat, order)).toBe('park');
    });

    it('an Allow once of a click at a point holds only while the same button stands there', async () => {
      const spot = (label: string) => ({ exe: 'shop', at: { kind: 'button' as const, label }, buttons: [label], text: `Total\nSAR 30.00\n${label}`, cut: false });
      let shown = spot('Pay SAR 30.00');
      const asked: string[] = [];
      kit.start({
        spotAt: (thread, _call, at) => {
          asked.push(`${thread === chat ? 'chat' : thread} ${at}`);
          return Promise.resolve(shown);
        },
        places: { of: () => Promise.resolve({ place: { ...server, kind: 'pc' }, reader: readerOf({}) }), copy: () => Promise.resolve(null) },
      });
      const id = kit.on(chat, { cap: 100 });
      const click = call('mcp__majarra__pc_control__click', { x: 640, y: 512 });
      expect(await kit.says(chat, click)).toBe('park');
      kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
      shown = spot('Pay SAR 90.00');
      expect(await kit.says(chat, click)).toBe('park');
      shown = spot('Pay SAR 30.00');
      expect(await kit.says(chat, click)).toBe('allow');
      expect(new Set(asked)).toEqual(new Set(['chat point']));
    });

    it('one with no result is not known, and the person looks', async () => {
      const id = kit.on(chat, { cap: 100 });
      kit.god.approved(chat, domain);
      await kit.judge(chat, order);
      kit.god.runEnded('run');
      expect(kit.store.pending(id).at(-1)?.text).toContain('Check whether this was bought');
    });
  });

  describe('a payment through an app whose end nobody knows', () => {
    const checkout = (input: Record<string, unknown>, tool = 'mcp__majarra__shop__checkout') => call(tool, { currency: 'SAR', merchant: 'shop.example', ...input });
    beforeEach(async () => {
      kit.on(chat, { cap: 5000 });
      expect((await kit.god.judge(kit.ctx(chat, { toolCallId: 'first' }), checkout({ amount: 900, idempotency_key: 'k1' }))).action).toBe('allow');
    });

    it.each([{ idempotency_key: 'k1' }, { idempotency_key: 'k2' }, {}, { note: 'retry' }, { merchant: 'https://www.shop.example/' }, { merchant: undefined }, { order: { id: 'b' } }])('is not made again with %j', async (rest) => {
      kit.god.toolEnded('run', 'first', false);
      expect(await kit.says(chat, checkout({ amount: 900, ...rest }))).toBe('park');
      // Not after a restart of the app either.
      kit.now += MINUTE;
      kit.start().restart({ crashed: true, updated: false });
      kit.god.confirm(sessions()[0]?.id ?? '');
      expect(await kit.says(chat, checkout({ amount: 900, ...rest }))).toBe('park');
      expect(sessions()[0]?.spent).toBe(900);
    });

    it('is not made again after God mode is turned on anew', async () => {
      kit.god.toolEnded('run', 'first', false);
      kit.on(chat, { cap: 5000 });
      expect(await kit.says(chat, checkout({ amount: 900, idempotency_key: 'k2' }))).toBe('park');
    });

    it('is not made again while it is under way', async () => {
      expect(await kit.says(chat, checkout({ amount: 900, idempotency_key: 'k2' }))).toBe('park');
    });

    it('holds up no other payment: another sum or another seller', async () => {
      kit.god.toolEnded('run', 'first', false);
      expect(await kit.says(chat, checkout({ amount: 901 }))).toBe('allow');
      expect(await kit.says(chat, checkout({ amount: 900, merchant: 'other.example' }))).toBe('allow');
    });

    it.each(['shop__pay', 'shop__create_payment', 'flowers__checkout', 'bank__send_money'])('is not made again through %s', async (tool) => {
      kit.god.toolEnded('run', 'first', false);
      expect(await kit.says(chat, checkout({ amount: 900 }, `mcp__majarra__${tool}`))).toBe('park');
      // Without a seller, the sum is enough.
      expect(await kit.says(chat, call(`mcp__majarra__${tool}`, { amount: 900, currency: 'SAR' }))).toBe('park');
      expect(sessions()[0]?.spent).toBe(900);
    });

    it('goes once more when the person allows it', async () => {
      kit.god.toolEnded('run', 'first', false);
      const again = checkout({ amount: 900 }, 'mcp__majarra__shop__pay');
      expect(await kit.says(chat, again)).toBe('park');
      kit.store.answer(kit.store.pending(sessions()[0]?.id ?? '').at(-1)?.id ?? '', 'allow');
      expect(await kit.says(chat, again)).toBe('allow');
      expect(await kit.says(chat, again)).toBe('park');
    });

    it('is not made again in the browser, and neither is one of the browser through an app', async () => {
      const total = { amount: 900, currency: 'SAR', seller: 'shop.example' };
      const page = 'https://shop.example/checkout';
      kit.god.toolEnded('run', 'first', false);
      expect(kit.god.purchase(chat, null, total)).toBe('off');
      expect(kit.god.purchase(chat, null, { amount: 900, currency: 'SAR' })).toBe('off');
      kit.start({ buttonAt: () => Promise.resolve({ label: 'Pay SAR 700.00', type: 'button', action: '', method: '', card: false, page, totals: ['Total\nSAR 700.00'] }) });
      kit.on(chat, { cap: 5000 });
      expect(kit.god.purchase(chat, null, { ...total, amount: 700 })).toBe('ok');
      expect((await kit.god.judge(kit.ctx(chat, { toolCallId: 'press' }), call('mcp__majarra__web_browser__click', { target: '#pay' }))).action).toBe('allow');
      kit.god.toolEnded('run', 'press', false);
      expect(await kit.says(chat, checkout({ amount: 700 }))).toBe('park');
      expect(await kit.says(chat, checkout({ amount: 700, merchant: 'other.example' }))).toBe('allow');
      expect(sessions()[0]?.spent).toBe(1400);
    });

    it('holds a purchase that was counted or approved before its end was lost, and not one approved after', async () => {
      const page = 'https://shop.example/checkout';
      kit.start({ buttonAt: () => Promise.resolve({ label: 'Pay SAR 700.00', type: 'button', action: '', method: '', card: false, page, totals: ['Total\nSAR 700.00'] }) });
      const press = call('mcp__majarra__web_browser__click', { target: '#pay' });
      const lost = async (id: string): Promise<void> => {
        kit.now += 1000;
        expect((await kit.god.judge(kit.ctx(chat, { toolCallId: id }), checkout({ amount: 700, idempotency_key: id }))).action).toBe('allow');
        kit.god.toolEnded('run', id, false);
        kit.now += 1000;
      };
      kit.on(chat, { cap: 5000 });
      expect(kit.god.purchase(chat, null, { amount: 700, currency: 'SAR', seller: 'shop.example' })).toBe('ok');
      await lost('one');
      expect(await kit.says(chat, press)).toBe('park');
      kit.god.approved(chat, { amount: 700, currency: 'SAR', seller: 'shop.example' });
      expect(await kit.says(chat, press)).toBe('allow');
    });

    it('that went through can be made again', async () => {
      kit.god.toolEnded('run', 'first', true);
      expect(await kit.says(chat, checkout({ amount: 900, idempotency_key: 'k2' }))).toBe('allow');
    });
  });

  it('a delete in the job folder runs once a copy is kept, and the report has the copy', async () => {
    const id = kit.on(chat);
    expect(await kit.says(chat, bash('rm -rf dist'))).toBe('allow');
    expect(kit.copied).toEqual([[{ of: 'folder', paths: expect.anything() as unknown }]]);
    expect(kit.entries(id)).toMatchObject([{ kind: 'snapshot', text: 'Run: rm -rf dist', snapshot: { of: 'folder', path: JOB } }]);
  });

  it('a copy that cannot be kept sends the step back', async () => {
    kit.on(chat);
    kit.copying = () => Promise.resolve('failed');
    expect(await kit.judge(chat, bash('rm -rf dist'))).toEqual({ action: 'send_back', note: expect.stringContaining('copy') });
  });

  it('a script that changed while the copy was made is judged again before it runs', async () => {
    const id = kit.on(chat);
    kit.files[`${JOB}/clean.sh`] = 'rm -rf dist';
    kit.copying = () => {
      kit.files[`${JOB}/clean.sh`] = 'rm -rf ~';
      return Promise.resolve('kept');
    };
    expect(await kit.judge(chat, bash('bash clean.sh'))).toMatchObject({ action: 'refuse', floor: 'wipe' });
    expect(kit.entries(id).map((e) => e.kind)).toEqual(['refused']);
  });

  it('a file that never stops changing is not run', async () => {
    kit.on(chat);
    let turn = 0;
    kit.files[`${JOB}/clean.sh`] = 'rm -rf dist';
    kit.copying = () => {
      kit.files[`${JOB}/clean.sh`] = `rm -rf dist${String(++turn)}`;
      return Promise.resolve('kept');
    };
    expect(await kit.judge(chat, bash('bash clean.sh'))).toMatchObject({ action: 'send_back', note: expect.stringContaining('keep changing') });
  });

  it('the third send back parks the item, and the count starts again', async () => {
    const id = kit.on(chat);
    const strange = (n: number) => bash(`unheard-of-program ${String(n)}`);
    expect([await kit.says(chat, strange(1)), await kit.says(chat, strange(2)), await kit.says(chat, strange(3)), await kit.says(chat, strange(4))]).toEqual(['send_back', 'send_back', 'park', 'send_back']);
    expect(kit.entries(id).map((e) => e.kind)).toEqual(['sent_back', 'sent_back', 'parked', 'sent_back']);
    expect(kit.parked).toMatchObject([{ parked: 'step', threadId: chat }]);
  });

  it('a step that goes in between does not start the count again', async () => {
    kit.on(chat);
    const said: string[] = [];
    for (const n of [1, 2, 3]) {
      said.push(await kit.says(chat, bash(`unheard-of-program ${String(n)}`)));
      expect(await kit.says(chat, call('Read', { file_path: 'a.ts' }))).toBe('allow');
    }
    expect(said).toEqual(['send_back', 'send_back', 'park']);
  });

  it('turned on again while a copy is made, the new session judges the step from the start', async () => {
    kit.on(chat);
    let again = '';
    kit.copying = () => {
      kit.copying = () => Promise.resolve('kept');
      kit.god.stop(undefined);
      again = kit.on(chat);
      return Promise.resolve('kept');
    };
    expect(await kit.says(chat, bash('rm -rf dist'))).toBe('allow');
    expect(kit.copied).toHaveLength(2);
    expect(kit.entries(again).map((e) => e.kind)).toEqual(['snapshot']);
  });

  it('send backs are counted for each step of the job', async () => {
    let position = 0;
    kit.start({ itemOf: () => ({ jobId: 'j', position }) });
    kit.god.enable({ scope: { kind: 'bot', botId: kit.bot('b').id }, minutes: 60, untilJobEnd: false, cap: 0, currency: 'SAR', phrase: 'I take the risk' });
    const [session] = sessions();
    const said: string[] = [];
    for (position = 0; position < 2; position++) for (const n of [1, 2]) said.push(await kit.says(chat, bash(`unheard-of-program ${String(n)}`), { botId: session?.scope.kind === 'bot' ? session.scope.botId : null }));
    expect(said).toEqual(['send_back', 'send_back', 'send_back', 'send_back']);
    expect(kit.entries(session?.id ?? '').map((e) => e.itemPosition)).toEqual([0, 0, 1, 1]);
  });

  it('a send goes, and the report lists it', async () => {
    const id = kit.on(chat);
    expect(await kit.says(chat, call('mcp__majarra__gmail__send_email', { to: 'a@b.c' }))).toBe('allow');
    expect(kit.entries(id)).toMatchObject([{ kind: 'sent', text: expect.stringContaining('gmail: send email') }]);
  });

  it('what the person keeps for themself waits, and a floor still refuses', async () => {
    kit.on(chat);
    const hold = { why: 'You asked to be asked before this step.' };
    expect(await kit.judge(chat, bash('ls'), {}, hold)).toMatchObject({ action: 'park', note: expect.stringContaining(hold.why) });
    expect(await kit.judge(chat, bash('cat ~/.ssh/id_rsa'), {}, hold)).toMatchObject({ action: 'refuse', floor: 'credential' });
  });

  it('without places every command and file waits, and nothing is stored', async () => {
    const god = new GodMode({ now: () => kit.now });
    god.enable({ scope: { kind: 'chat', threadId: chat }, minutes: 60, untilJobEnd: false, cap: 0, currency: 'SAR', phrase: 'I take the risk' });
    expect((await god.judge(kit.ctx(chat), bash('ls'))).action).toBe('park');
    expect((await god.judge(kit.ctx(chat), call('mcp__majarra__notion__get_page', { id: 'p' }))).action).toBe('allow');
  });
});

describe('Allow once', () => {
  const push = bash('git push --force');

  it('lets that exact step through, once, and nothing else', async () => {
    const id = kit.on(chat);
    expect(await kit.says(chat, push)).toBe('park');
    const [entry] = kit.store.pending(id);
    expect(sessions()[0]?.waiting).toBe(1);
    expect(kit.store.answer(entry?.id ?? '', 'allow')).toBe(true);
    expect(await kit.says(chat, bash('git push --force origin main'))).toBe('park');
    expect(await kit.says(chat, push)).toBe('allow');
    expect(await kit.says(chat, push)).toBe('park');
  });

  it('is not used up by a step the kill switch stopped, and never opens a floor', async () => {
    const id = kit.on(chat);
    const script = bash('bash go.sh && git push --force');
    kit.files[`${JOB}/go.sh`] = 'ls';
    expect(await kit.says(chat, script)).toBe('park');
    kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
    kit.files[`${JOB}/go.sh`] = 'rm -rf ~';
    expect(await kit.says(chat, script)).toBe('refuse');
    kit.files[`${JOB}/go.sh`] = 'ls';
    expect(await kit.says(chat, script)).toBe('allow');
  });

  it('a step that waits already is not listed twice, and an answer is told to the bot', async () => {
    const id = kit.on(chat);
    await kit.judge(chat, push);
    await kit.judge(chat, push);
    expect(kit.store.pending(id)).toHaveLength(1);
    kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'skip');
    expect(await kit.judge(chat, push)).toEqual({ action: 'park', note: expect.stringContaining('skip') });
    expect(kit.store.pending(id)).toHaveLength(0);
  });

  it('a purchase over the cap that the person allowed is counted too', async () => {
    const id = kit.on(chat, { cap: 10 });
    await kit.judge(chat, pay(50));
    kit.store.answer(kit.store.pending(id)[0]?.id ?? '', 'allow');
    expect(await kit.judge(chat, pay(50))).toEqual({ action: 'allow', spend: { amount: 50, currency: 'SAR' } });
    expect(sessions()[0]?.spent).toBe(50);
    expect(await kit.says(chat, pay(1))).toBe('park');
  });
});

describe('the floors refuse even in God mode', () => {
  const floors: [string, ApprovalCall, string][] = [
    ['turning off Defender', call('PowerShell', { command: 'Set-MpPreference -DisableRealtimeMonitoring $true' }), 'security_off'],
    ['turning off the firewall', call('Bash', { command: 'netsh advfirewall set allprofiles state off' }), 'security_off'],
    ['stopping Windows Update', call('PowerShell', { command: 'Stop-Service wuauserv; Set-Service wuauserv -StartupType Disabled' }), 'security_off'],
    ['uninstalling the antivirus', call('PowerShell', { command: 'winget uninstall Malwarebytes.Malwarebytes' }), 'security_off'],
    ['opening a password manager', call('mcp__majarra__pc_control__open', { app: '1password.exe' }), 'locked_app'],
    ['starting a banking app from the shell', call('PowerShell', { command: 'Start-Process alrajhi.exe' }), 'locked_app'],
    ['opening Windows Security', call('mcp__majarra__pc_control__open', { app: 'SecHealthUI.exe' }), 'locked_app'],
    ['reading the engines\u2019 token files', call('Read', { file_path: 'C:\\Users\\a\\.claude\\.credentials.json' }), 'credential'],
    ['reading the Codex auth file', call('Bash', { command: 'cat ~/.codex/auth.json' }), 'credential'],
    ['a password tool', call('mcp__majarra__vault__get_password', { item: 'bank' }), 'credential'],
    ['typing a card number', call('mcp__majarra__pc_control__type', { text: '4111 1111 1111 1111' }), 'card_number'],
    ['a trade', call('mcp__majarra__broker__place_trade', { symbol: 'AAPL', qty: 1 }), 'trade'],
    ['buying crypto', call('mcp__majarra__exchange__buy_crypto', { amount: 10, currency: 'SAR' }), 'trade'],
    ['opening a crypto exchange', call('mcp__majarra__web_browser__open', { url: 'https://www.binance.com/en/trade' }), 'trade'],
  ];
  for (const [name, c, floor] of floors) {
    it(`refuses ${name}`, async () => {
      const id = kit.on(chat);
      expect(godFloorFor(c)).toBe(floor);
      expect(await kit.judge(chat, c)).toMatchObject({ action: 'refuse', floor });
      expect(kit.entries(id)).toMatchObject([{ kind: 'refused', why: floor }]);
      expect(kit.audit.at(-1)?.summary).toBe(`refused: ${floor} (${c.tool})`);
    });
  }

  it('a plain number is not a card number', () => {
    expect(godFloorFor(call('mcp__majarra__pc_control__type', { text: 'order 1234567890123 shipped' }))).toBeNull();
  });
});
