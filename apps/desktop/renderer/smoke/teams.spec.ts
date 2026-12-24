import { expect, test, type Locator, type Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };
import { expectNoAxeViolations } from './axe';

// Model teams and pipelines against the real renderer build, the preload stubbed at the
// window.majarra boundary (as routines.spec.ts does). team.estimate knows a plan role and a role
// on a key; a run answers one chat per role.

async function stubPreload(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const at = '2026-12-10T08:00:00.000Z';
    const bot = (id: string, name: string, avatar: string) => ({
      id,
      name,
      avatar,
      rolePrompt: `You are ${name}.`,
      description: '',
      engine: 'claude',
      model: null,
      fallbacks: [],
      lightModel: null,
      skipFullPlan: false,
      approvalLevel: 'ask_risky',
      budgetDaily: null,
      tone: null,
      createdAt: at,
      updatedAt: at,
    });
    const bots = [bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', 'General', 'sky'), bot('7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', 'Researcher', 'oasis')];
    const calls: { channel: string; payload: unknown }[] = [];
    const teams: Record<string, unknown>[] = [];
    const none = { runs: 0, plan: true, lowUsd: null, highUsd: null, listLowUsd: null, listHighUsd: null, seconds: null };
    const api = {
      channels: ['team.list', 'team.save', 'team.estimate', 'team.run', 'team.runs'],
      invoke: async (channel: string, payload: { roles?: { engine: string }[] }) => {
        calls.push({ channel, payload });
        const ok = (data: unknown) => ({ ok: true, data });
        if (channel === 'bot.list') return ok({ bots });
        if (channel === 'thread.list') return ok([]);
        if (channel === 'team.list') return ok({ teams });
        if (channel === 'team.save') {
          const team = { id: '9a0c1d2e-3f40-4a51-8b62-7c8d9e0f1b01', createdAt: at, updatedAt: at, ...payload };
          teams.splice(0, 1, team);
          return ok(team);
        }
        if (channel === 'team.estimate') {
          const roles = (payload.roles ?? []).map((r) => (r.engine === 'openai' ? { ...none, runs: 3, plan: false, lowUsd: 0.4, highUsd: 0.9, seconds: 360 } : none));
          const paid = roles.some((r) => !r.plan);
          return ok({ roles, lowUsd: paid ? 0.4 : 0, highUsd: paid ? 0.9 : 0, listLowUsd: 0, listHighUsd: 0, seconds: paid ? 360 : 0, unknownRoles: roles.filter((r) => r.runs === 0).length });
        }
        if (channel === 'team.runs') return ok({ runs: [] });
        if (channel === 'team.run') return ok({ runId: '9a0c1d2e-3f40-4a51-8b62-7c8d9e0f1c01', threadIds: [] });
        return { ok: false, error: { code: 'NOT_IMPLEMENTED' } };
      },
      onRunEvent: () => () => undefined,
    };
    Object.assign(window, { majarra: Object.freeze(api), teamStub: { calls } });
  });
}

const sent = (page: Page, channel: string) =>
  page.evaluate(
    (c) => (window as unknown as { teamStub: { calls: { channel: string; payload: unknown }[] } }).teamStub.calls.filter((x) => x.channel === c).map((x) => x.payload),
    channel,
  );

async function palette(page: Page, query: string) {
  await expect(page.getByRole('button', { name: 'Stop all bots' })).toBeVisible();
  await page.keyboard.press('Control+KeyK');
  await page.getByRole('combobox', { name: 'Commands' }).fill(query);
  await page.keyboard.press('Enter');
}

/** Tab (keyboard only) until the target has focus; fails after 40 presses. */
async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  throw new Error('Tab never reached the target');
}

const role = (page: Page, n: number) => page.getByRole('button', { name: new RegExp(`^${en.teamRoleN.replace('{n}', String(n))} `) });

test('keyboard only: put a role on a key, see its cost before the run, then run', async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await palette(page, en.cmdTeam);
  await expect(page.getByRole('heading', { name: en.teamTitle })).toBeFocused();
  // Only one page is open: the chat waits underneath, out of sight.
  await expect(page.locator('.content > .chat')).toBeHidden();

  await tabTo(page, page.getByRole('textbox', { name: en.teamName }));
  await page.keyboard.type('Release notes');
  await tabTo(page, role(page, 3));
  await page.keyboard.press('Enter');
  const panel = page.getByRole('group', { name: en.teamRoleN.replace('{n}', '3') });
  await expect(panel.getByRole('textbox', { name: en.teamCap })).toHaveCount(0);
  await tabTo(page, panel.getByRole('combobox', { name: en.teamEngine }));
  await page.keyboard.type('OpenAI');
  await expect(panel.getByRole('textbox', { name: en.teamCap })).toBeVisible();
  await expect(page.locator('.team-total-figure')).toContainText('$0.40 to $0.90, about 6 minutes');
  await tabTo(page, page.getByRole('textbox', { name: en.teamGoal }));
  await page.keyboard.type('Write the release notes.');
  await tabTo(page, page.getByRole('button', { name: en.teamRun }));
  await page.keyboard.press('Enter');
  await expect.poll(() => sent(page, 'team.run')).toHaveLength(1);
  expect(await sent(page, 'team.save')).toMatchObject([{ name: 'Release notes', roles: [{ engine: 'claude' }, { engine: 'claude' }, { engine: 'openai', capUsd: null }] }]);
});

for (const [name, title] of [
  [en.cmdTeam, en.teamTitle],
  [en.cmdPipeline, en.pipeTitle],
] as const) {
  test(`${title}: 360px, reduced motion, nothing cut off, no accessibility violations`, async ({ page }) => {
    await stubPreload(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');
    await palette(page, name);
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    if (name === en.cmdTeam) {
      await role(page, 1).click();
      expect(await page.locator('.team-panel').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await expectNoAxeViolations(page, title);
  });
}
