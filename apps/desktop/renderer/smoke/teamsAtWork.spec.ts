import { expect, test, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { SAMPLE_THREADS } from '../src/mockBridge';
import { SAMPLE_TEAM, SAMPLE_TEAM_LIVE } from '../src/mock/orchestra';
import { expectNoAxeViolations } from './axe';
import { teamsApp } from './teamsApp';

// A team in a chat with real layout: picked over a draft, watched and steered, and its answers compared.

const say = (key: keyof typeof en, values: Record<string, string>) => Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), en[key]);
const ok = (data: unknown) => ({ ok: true, data });
const CHAT = SAMPLE_THREADS[0] as (typeof SAMPLE_THREADS)[number];
const threads = (teamId?: string) => SAMPLE_THREADS.map((t) => (t.id === CHAT.id && teamId !== undefined ? { ...t, teamId } : t));
const role = (at: number) => SAMPLE_TEAM_LIVE.roles[at] as (typeof SAMPLE_TEAM_LIVE.roles)[number];
const box = (page: Page) => page.getByRole('textbox', { name: en.msgFromYou });

async function openChat(page: Page, [width, height]: readonly [number, number]) {
  await page.setViewportSize({ width, height });
  await page.goto('/');
  if (width < 760) await page.locator('.title-bar button').first().click();
  await page.getByRole('list', { name: en.threadsNav }).getByRole('button', { name: CHAT.title, exact: true }).click();
  await expect(page.getByRole('heading', { name: CHAT.title, level: 2 })).toBeVisible();
}
/** Nothing sticks out of the window. */
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

for (const size of [[1280, 800], [360, 800]] as const) {
  test(`a team is on in two presses and the draft stays, ${String(size[0])} px`, async ({ page }) => {
    const { sent } = await teamsApp(page, { threads: threads() }, { 'team.live': () => ok({ live: null }) });
    await openChat(page, size);
    await box(page).fill('Now the pricing page');
    await page.getByRole('button', { name: en.chatPlusMenu }).click();
    await page.getByRole('menuitem', { name: en.teamUse }).click();
    const picker = page.getByRole('dialog', { name: en.teamUse });
    await expect(picker.getByRole('button', { name: en.teamPresetBuild })).toBeVisible();
    const at = await picker.boundingBox();
    expect(at && at.x >= 0 && at.y >= 0 && at.x + at.width <= size[0] && at.y + at.height <= size[1]).toBe(true);
    await expectNoAxeViolations(page, 'team picker');
    await picker.getByRole('button', { name: SAMPLE_TEAM.name }).click();
    await expect(page.getByRole('button', { name: say('teamChip', { name: SAMPLE_TEAM.name }) })).toBeVisible();
    expect(sent('thread.setTeam')).toEqual([{ threadId: CHAT.id, teamId: SAMPLE_TEAM.id }]);
    await expect(box(page)).toHaveValue('Now the pricing page');
    await expect(box(page)).toBeFocused();
    await fits(page);
  });

  test(`the roles at work can be watched, steered and stopped, ${String(size[0])} px`, async ({ page }) => {
    const live = { ...SAMPLE_TEAM_LIVE, status: 'running' as const, roles: SAMPLE_TEAM_LIVE.roles.map((r, i) => ({ ...r, state: (['done', 'working', 'needs_you', 'waiting'] as const)[i], ...(i === 3 && { threadId: null, seconds: 0 }) })) };
    const { push, sent } = await teamsApp(page, { threads: threads(SAMPLE_TEAM.id) }, { 'team.live': () => ok({ live }), 'plan.get': () => ok({ on: false, plan: null }), 'thread.queue.steer': () => ok({ outcome: 'steered', note: { id: 'n', text: 'Use blue' }, runId: null, reason: null, queued: [] }) });
    await openChat(page, size);
    // A wide window shows the team by itself; a narrow one leaves the chat in sight.
    if (size[0] < 760) {
      await page.locator('[data-panel-toggle]').click();
      await page.getByRole('tab', { name: en.teamTab }).click();
    }
    const panel = page.getByRole('region', { name: SAMPLE_TEAM.name });
    await expect(panel).toBeVisible();
    await expectNoAxeViolations(page, 'team at work');
    await panel.getByRole('button', { name: say('teamLiveSteer', { role: role(1).label }) }).click();
    await page.keyboard.type('Use blue');
    await page.keyboard.press('Enter');
    await expect(panel.getByText(say('teamLiveTold', { role: role(1).label }))).toBeVisible();
    expect(sent('thread.queue.steer')).toEqual([{ threadId: role(1).threadId, text: 'Use blue' }]);
    await panel.getByRole('button', { name: say('teamLiveStop', { role: role(1).label }) }).click();
    expect(sent('run.cancel')).toEqual([{ threadId: role(1).threadId }]);
    await push({ ...live, status: 'cancelled', roles: live.roles.map((r) => ({ ...r, state: r.state === 'done' ? 'done' : 'stopped' })) });
    await expect(panel.getByRole('button', { name: en.teamLiveGoOn })).toBeVisible();
    await expectNoAxeViolations(page, 'team stopped');
    await fits(page);
  });

  test(`two answers stand side by side, or under each other where there is no room, ${String(size[0])} px`, async ({ page }) => {
    const roles = [0, 1].map((i) => ({ ...role(i), roleId: `a${String(i)}`, label: `Answer ${String(i + 1)}`, stage: 0, threadId: SAMPLE_THREADS[i + 1]?.id ?? null, startedAt: '1969-01-01T00:00:00.000Z' }));
    const live = { ...SAMPLE_TEAM_LIVE, style: 'compare' as const, roles, helpers: [], sentBack: 0 };
    const answers = Object.fromEntries(roles.map((r) => [r.threadId, [{ role: 'assistant' as const, text: `I say ${r.label}.` }]]));
    const messages = { ...answers, [CHAT.id]: [{ role: 'user' as const, text: 'Name it.' }, { role: 'assistant' as const, text: 'Both of them.', why: { code: 'team', detail: SAMPLE_TEAM.name } }] };
    const app: Awaited<ReturnType<typeof teamsApp>> = await teamsApp(page, { threads: threads(SAMPLE_TEAM.id), messages }, { 'team.live': () => ok({ live }), 'plan.get': () => ok({ on: false, plan: null }), 'team.keep': () => app.mock.invoke('thread.setTeam', { threadId: CHAT.id, teamId: null }) });
    await openChat(page, size);
    const compare = page.getByRole('region', { name: en.teamCompareTitle });
    const [first, second] = await Promise.all([0, 1].map((i) => compare.locator('> ul > li').nth(i).boundingBox()));
    if (!first || !second) throw new Error('No answers');
    if (size[0] < 760) expect(second.y).toBeGreaterThan(first.y + first.height);
    else expect(second.x).toBeGreaterThan(first.x + first.width);
    // The answers are said once.
    await expect(page.getByText('Both of them.')).toBeHidden();
    await expectNoAxeViolations(page, 'answers to compare');
    await compare.getByRole('button', { name: say('teamKeepNamed', { name: 'Answer 2' }) }).click();
    await expect(compare.getByText(en.teamKept, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: en.teamOff })).toHaveCount(0);
    await fits(page);
  });
}
