import { expect, test, type Page } from '@playwright/test';
import { expectNoAxeViolations } from './axe';
import en from '../src/i18n/en.json' with { type: 'json' };
import { openMore, openSide, side } from './side';

// UX-4: the run's steps in the work panel, against the real renderer build, with the preload stubbed at the
// window.majarra boundary (as palette.spec.ts does). thread.send plays the FakeEngine approval
// script on run.event; approval.decide plays the rest; run.cancel ends the run as cancelled.

const THREAD = { id: '3f1c2a8e-6b1d-4c1e-9f3a-1a2b3c4d5e02', title: 'Fix CI on Windows runner', updatedAt: '2026-12-09T18:05:00.000Z' };

async function stubPreload(page: Page): Promise<void> {
  await page.addInitScript((thread) => {
    const listeners = new Set<(payload: unknown) => void>();
    const runId = 'smoke-run-1';
    let seq = 0;
    let ended = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const play = (events: Record<string, unknown>[]) =>
      events.forEach((event, i) =>
        timers.push(
          setTimeout(() => {
            if (ended) return;
            if (event.type === 'result') ended = true;
            const payload = { threadId: thread.id, event: { ...event, runId, seq: seq++ } };
            for (const l of listeners) l(payload);
          }, 120 * (i + 1)),
        ),
      );
    const full = { ...thread, createdAt: thread.updatedAt };
    const api = {
      channels: [
        'app.ping',
        'engine.detect',
        'thread.list',
        'thread.get',
        'thread.send',
        'approval.decide',
        'approval.listPending',
        'run.cancel',
        'run.stopAll',
      ],
      invoke: async (channel: string, payload: Record<string, unknown>) => {
        switch (channel) {
          case 'engine.detect':
            return { ok: true, data: { state: 'ready', version: '2.1.0' } };
          case 'thread.list':
            return { ok: true, data: [full] };
          case 'thread.get':
            return { ok: true, data: { ...full, messages: [] } };
          case 'approval.listPending':
            return { ok: true, data: { approvals: [] } };
          case 'thread.send':
            play([
              { type: 'text_delta', text: 'I need to run a command.' },
              { type: 'tool_call', toolCallId: 'tc-shell', name: 'shell', input: { command: 'dir' } },
              { type: 'approval_request', approvalId: 'ap-shell', toolCallId: 'tc-shell', tool: 'shell', summary: 'dir', risk: 'high' },
            ]);
            return {
              ok: true,
              data: { id: 'm-1', threadId: thread.id, role: 'user', text: String(payload.text), createdAt: thread.updatedAt },
            };
          case 'approval.decide':
            play([
              { type: 'text_delta', text: 'The command ran.' },
              { type: 'usage', inputTokens: 1840, outputTokens: 412, cacheReadTokens: 1200, costUsd: 0.0186 },
              { type: 'result', status: 'completed' },
            ]);
            return { ok: true, data: { approvalId: payload.approvalId, decision: 'approved' } };
          case 'run.cancel':
            for (const t of timers) clearTimeout(t);
            ended = true;
            // One payload for every listener, as main sends it (the shell and the galaxy both listen, P2-F1).
            {
              const payload = { threadId: thread.id, event: { type: 'result', status: 'cancelled', runId, seq: seq++ } };
              for (const l of listeners) l(payload);
            }
            return { ok: true, data: { cancelled: true } };
          default:
            return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'stub' } };
        }
      },
      onRunEvent: (listener: (payload: unknown) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    Object.assign(window, { majarra: Object.freeze(api) });
  }, THREAD);
}

async function openAndSend(page: Page, width: number) {
  await stubPreload(page);
  await page.setViewportSize({ width, height: 800 });
  await page.goto('/');
  await (await openSide(page)).getByRole('button', { name: /Fix CI on Windows runner/ }).first().click();
  // Home has a message box too: the chat's own is there once the title bar says its name.
  await expect(page.locator('.title-bar .chat-title')).toHaveText(THREAD.title);
  const box = page.getByRole('textbox', { name: 'Your message' });
  await box.fill('run the command');
  // While the chat is still being read, Enter leaves the text where it is.
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  await box.press('Enter');
}

/** The work panel, opened from its switch in the title bar. */
async function openPanel(page: Page) {
  await page.getByRole('button', { name: 'Work panel', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Work panel' });
  await expect(panel).toBeVisible();
  return panel;
}
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('1280: the steps follow the run through the approval to the end', async ({ page }) => {
  await openAndSend(page, 1280);
  const panel = await openPanel(page);
  const steps = panel.getByRole('list', { name: 'Steps of this run' }).getByRole('listitem');
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(3)).toHaveAttribute('aria-current', 'step');
  await expect(steps.nth(3)).toContainText('Needs you');
  // What waits says so in the title bar and at the top of the sidebar.
  await expect(page.locator('.chat-head-state')).toHaveText('Needs you');
  await expect(side(page).getByRole('list', { name: 'Needs you' }).getByRole('listitem')).toHaveCount(1);

  // Panel on the right of the thread, 440 px, once it has opened.
  await expect.poll(async () => (await panel.boundingBox())?.width).toBe(440);
  const p = await panel.boundingBox();
  const main = await page.locator('main').boundingBox();
  expect(p && main && Math.abs(main.x + main.width - p.x) <= 1).toBe(true);
  // UX-14: the chat with its work panel and an approval waiting.
  await expectNoAxeViolations(page, 'chat with work panel and approval');

  await page.getByRole('button', { name: 'Run this command', exact: true }).click();
  await expect(steps.last()).toContainText('Finished');
  // Its tokens are for a person who has every step on show.
  await expect(panel.getByRole('group', { name: 'This reply' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Stop this run' })).toHaveCount(0);
  await expect(side(page).getByRole('list', { name: 'Needs you' })).toHaveCount(0);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

test('1280: Stop this run cancels it and the timeline ends as stopped', async ({ page }) => {
  await openAndSend(page, 1280);
  // The question leaves the cursor in the message box when it comes.
  await expect(page.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Your message' })).toBeFocused();
  const panel = await openPanel(page);
  const stop = panel.getByRole('button', { name: 'Stop this run' });
  await stop.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(stop).toBeFocused();
  expect(await stop.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
  await stop.click();
  await expect(panel.getByRole('listitem').last()).toContainText('Stopped');
});

test('Stop all is in the title bar while something runs, on screen at every width', async ({ page }) => {
  await openAndSend(page, 1280);
  const stop = page.locator('.title-bar').getByRole('button', { name: 'Stop all', exact: true });
  for (const width of [1280, 1000, 700, 390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(stop).toBeInViewport({ ratio: 1 });
    // One row: the chat's words and every button in the bar share one centre line.
    const centres = await page.locator('.title-bar').evaluate((bar) =>
      [...bar.querySelectorAll('.chat-head-words, button')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0).map((r) => r.top + r.height / 2),
    );
    expect(Math.max(...centres) - Math.min(...centres), `${width}`).toBeLessThanOrEqual(2);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  }
});

test('the title bar at every width: Stop all never moves the buttons beside it, and the state is always in words', async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await (await openSide(page)).getByRole('button', { name: /Fix CI on Windows runner/ }).first().click();
  const bar = page.locator('.title-bar');
  const state = bar.locator('.chat-head-state');
  const widths = [1280, 700, 390, 360];
  const places = async () => {
    const out: number[] = [];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      // The layout for this width first, then what slides with it: the bar is measured where it comes to rest.
      await expect(page.locator(width >= 1100 ? '.shell--wide' : width >= 760 ? '.shell--compact' : '.shell--narrow')).toBeVisible();
      await page.locator('.shell').evaluate((shell) =>
        Promise.allSettled(shell.getAnimations({ subtree: true }).filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished)),
      );
      for (const name of ['Chat actions', 'Work panel']) {
        const b = await bar.getByRole('button', { name, exact: true }).boundingBox();
        out.push(Math.round(b?.x ?? -1));
      }
      await expect(state).toBeInViewport({ ratio: 1 });
      expect((await state.boundingBox())?.width, `state at ${width}`).toBeGreaterThan(12);
    }
    return out;
  };
  await expect(state).toHaveText('Idle');
  const before = await places();
  await page.getByRole('textbox', { name: 'Your message' }).fill('run the command');
  await page.keyboard.press('Enter');
  await expect(state).toHaveText('Needs you');
  await expect(bar.getByRole('button', { name: 'Stop all', exact: true })).toBeVisible();
  expect(await places()).toEqual(before);
  // With no chat title to make room for, Stop all keeps its word on a phone.
  await (await openSide(page)).getByRole('button', { name: 'New chat', exact: true }).click();
  await expect(bar.locator('.btn-stop-words')).toBeInViewport({ ratio: 1 });
  expect((await bar.locator('.btn-stop-words').boundingBox())?.width).toBeGreaterThan(40);
});

for (const width of [1280, 390]) {
  test(`${width}: a row under Needs you goes to the question and keeps what is being written, from the chat and from a screen over it`, async ({ page }) => {
    await openAndSend(page, 1280);
    const deny = page.getByRole('button', { name: 'Deny', exact: true });
    await expect(deny).toBeVisible();
    await page.setViewportSize({ width, height: 800 });
    const box = page.getByRole('textbox', { name: 'Your message' });
    await box.fill('not sent yet');
    const goTo = async () => (await openSide(page)).getByRole('button', { name: /Fix CI on Windows runner.*dir/ }).click();
    await goTo();
    await expect(deny).toBeFocused();
    await expect(box).toHaveValue('not sent yet');
    await openMore(page, en.sideLogbook);
    await expect(box).toBeHidden();
    await goTo();
    await expect(deny).toBeFocused();
    await expect(box).toHaveValue('not sent yet');
  });
}

test('the + menu opens inside the window at every width', async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await (await openSide(page)).getByRole('button', { name: /Fix CI on Windows runner/ }).first().click();
  const plus = page.locator('.plus-menu > button');
  const pop = page.locator('.plus-pop');
  for (const width of [1280, 760, 600, 390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await plus.click();
    await expect(pop, `${width}`).toBeInViewport({ ratio: 1 });
    const [b, at] = [await pop.boundingBox(), await plus.boundingBox()];
    expect(b && at && b.y + b.height <= at.y, `over its button at ${width}`).toBe(true);
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
  }
});

test('the panel survives every width: same tab, same steps; the sidebar makes room under 1100', async ({ page }) => {
  await openAndSend(page, 1280);
  const panel = await openPanel(page);
  const list = await panel.getByRole('list', { name: 'Steps of this run' }).elementHandle();
  await expect(side(page)).toBeVisible();
  await page.setViewportSize({ width: 1000, height: 800 });
  await expect(panel).toBeVisible();
  await expect(side(page)).toBeHidden();
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 600, height: 800 });
  await expect.poll(() => panel.boundingBox()).toMatchObject({ x: 0, y: 0, width: 600, height: 800 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(side(page)).toBeVisible();
  await expect(panel.getByRole('tab', { selected: true })).toHaveText('Plan');
  expect(await list?.evaluate((el) => el.isConnected)).toBe(true);
});

test('its edge resizes it with the pointer and with the arrows, and the width is kept', async ({ page }) => {
  await openAndSend(page, 1440);
  const panel = await openPanel(page);
  const edge = panel.getByRole('separator', { name: 'Resize work panel' });
  await expect.poll(async () => (await panel.boundingBox())?.width).toBe(440);
  const b = await edge.boundingBox();
  if (!b) throw new Error('no edge');
  await page.mouse.move(b.x + b.width / 2, 400);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 60, 400, { steps: 4 });
  await page.mouse.up();
  expect((await panel.boundingBox())?.width).toBe(500);
  await edge.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await panel.boundingBox())?.width).toBeLessThan(500);
  await page.keyboard.press('Home');
  await expect.poll(async () => (await panel.boundingBox())?.width).toBe(360);
  await page.reload();
  expect(await page.evaluate(() => localStorage.getItem('majarra.work-panel.width'))).toBe('360');
});

test('360: the panel covers the chat, and closing it brings focus back', async ({ page }) => {
  await openAndSend(page, 360);
  const panel = await openPanel(page);
  await expect.poll(() => panel.boundingBox()).toMatchObject({ x: 0, width: 360 });
  await expect(panel.getByRole('tab', { selected: true })).toBeFocused();
  await expect(panel.getByRole('list', { name: 'Steps of this run' })).toBeVisible();
  await panel.getByRole('button', { name: 'Close work panel' }).click();
  await expect(panel).toHaveCount(0);
  // A question waits under it, so that gets the focus, on the button that lets nothing run.
  const deny = page.getByRole('button', { name: 'Deny', exact: true });
  await expect(deny).toBeFocused();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  // With nothing waiting it goes back to the switch that opened the panel.
  await deny.click();
  await expect(deny).toHaveCount(0);
  await openPanel(page);
  await panel.getByRole('button', { name: 'Close work panel' }).click();
  await expect(page.getByRole('button', { name: 'Work panel', exact: true })).toBeFocused();
});

test('reduced motion: the panel and the view change at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openAndSend(page, 1280);
  await openPanel(page);
  const seconds = await page.locator('.shell').evaluate((el) => Number.parseFloat(getComputedStyle(el).transitionDuration));
  expect(seconds).toBeLessThan(0.01);
});

for (const [width, height] of [[640, 360], [360, 640]] as const) {
  test(`a question about a long command fits a ${width} by ${height} window with its buttons and the message box`, async ({ page }) => {
    await openAndSend(page, width);
    await page.setViewportSize({ width, height });
    const card = page.locator('.chat-dock .approval-card');
    await expect(card).toBeVisible();
    // The layout is what is judged here, so the words stand in for a long command from main.
    await card.locator('.approval-command').evaluate((el) => {
      el.textContent = Array.from({ length: 30 }, (_, i) => `copy part-${i} to the server`).join('\n');
    });
    await expect(card.getByRole('button', { name: 'Deny' })).toBeInViewport({ ratio: 1 });
    await expect(card.getByRole('button', { name: 'Run this command', exact: true })).toBeInViewport({ ratio: 1 });
    const boxFits = async () => {
      const box = await page.locator('main .chat-composer').boundingBox();
      expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(height);
    };
    await boxFits();
    // It says that more follows, cut in the middle of a line, and shows all of it on a press.
    const more = card.getByRole('button', { name: /^\d+ more lines$/ });
    await expect(more).toBeInViewport({ ratio: 1 });
    const cut = await card.locator('.approval-command').evaluate((el) => {
      const { lineHeight, paddingTop } = getComputedStyle(el);
      return ((el.clientHeight - parseFloat(paddingTop)) / parseFloat(lineHeight)) % 1;
    });
    expect(cut).toBeGreaterThan(0.3);
    expect(cut).toBeLessThan(0.8);
    await more.click();
    const words = card.locator('.approval-words');
    await words.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    const last = await card.locator('.approval-command').evaluate((el) => {
      const range = document.createRange();
      range.setStart(el.firstChild as Text, (el.textContent ?? '').lastIndexOf('copy part-29'));
      range.setEnd(el.firstChild as Text, (el.textContent ?? '').length);
      return range.getBoundingClientRect().toJSON() as { top: number; bottom: number };
    });
    const seen = await words.evaluate((el) => el.getBoundingClientRect().toJSON() as { top: number; bottom: number });
    expect(last.top).toBeGreaterThanOrEqual(seen.top);
    expect(last.bottom).toBeLessThanOrEqual(seen.bottom);
    await expect(card.getByRole('button', { name: 'Run this command', exact: true })).toBeInViewport({ ratio: 1 });
    await card.getByRole('button', { name: 'Show less' }).click();
    await boxFits();
  });
}
