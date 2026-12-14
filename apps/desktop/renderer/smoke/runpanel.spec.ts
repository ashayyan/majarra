import { expect, test, type Page } from '@playwright/test';

// UX-4: the run panel against the real renderer build, with the preload stubbed at the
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
  await page.getByRole('button', { name: /Fix CI on Windows runner/ }).first().click();
  const box = page.getByRole('textbox', { name: 'رسالتك' });
  await box.fill('شغّل الأمر');
  await box.press('Enter');
  // The approval's card takes the focus on Deny, whatever the window width (UX-10 keeps it that way).
  await expect(page.getByRole('button', { name: 'ارفض' })).toBeFocused();
}

/** UX-10: Activity is closed by default at every width; the run line's button opens it. */
async function openActivity(page: Page) {
  const open = page.getByRole('button', { name: 'اعرض خطوات التشغيل' });
  await expect(page.getByRole('complementary', { name: 'نشاط التشغيل' })).toHaveCount(0);
  // By keyboard, so the focus ring below is the keyboard's one.
  await open.focus();
  await page.keyboard.press('Enter');
  return page.getByRole('complementary', { name: 'نشاط التشغيل' });
}

test('1280: the Activity drawer follows the run through the approval to the end', async ({ page }) => {
  await openAndSend(page, 1280);
  const panel = await openActivity(page);
  await expect(panel).toBeVisible();
  const steps = panel.getByRole('list', { name: 'خطوات هذا التشغيل' }).getByRole('listitem');
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(3)).toHaveAttribute('aria-current', 'step');
  await expect(steps.nth(3)).toContainText('ينتظرك');

  // The drawer is on the inline-end side (the left edge in Arabic), 360 px wide.
  const p = await page.getByRole('dialog', { name: 'نشاط التشغيل' }).boundingBox();
  expect(p && p.x <= 1 && Math.round(p.width) === 360).toBe(true);

  await expect(panel.getByRole('button', { name: 'كل الخطوات السابقة في السجل' })).toBeVisible();

  // The drawer is modal: close it to answer the approval in the thread, then open it again.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'اسمح' }).click();
  await page.getByRole('button', { name: 'اعرض خطوات التشغيل' }).click();
  await expect(steps.last()).toContainText('اكتمل التشغيل');
  await expect(panel.getByRole('group', { name: 'استهلاك هذا التشغيل' })).toContainText('2,252');
  await expect(panel.getByRole('button', { name: 'أوقف هذا التشغيل' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('1280: Stop this run cancels it and the timeline ends as stopped', async ({ page }) => {
  await openAndSend(page, 1280);
  const panel = await openActivity(page);
  const stop = panel.getByRole('button', { name: 'أوقف هذا التشغيل' });
  await stop.focus();
  expect(await stop.evaluate((el) => getComputedStyle(el).outlineWidth)).toBe('2px');
  await stop.click();
  await expect(panel.getByRole('listitem').last()).toContainText('توقّف');
});

for (const width of [1280, 360]) {
test(`${width}: the run line opens the drawer by keyboard, and Esc brings focus back`, async ({ page }) => {
  await openAndSend(page, width);
  const open = page.getByRole('button', { name: 'اعرض خطوات التشغيل' });
  await expect(open).toBeVisible();
  await open.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'نشاط التشغيل' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'إغلاق' })).toBeFocused();
  await expect(dialog.getByRole('list', { name: 'خطوات هذا التشغيل' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
}

test('Ctrl+Shift+A opens the Activity drawer', async ({ page }) => {
  await openAndSend(page, 1280);
  await expect(page.getByRole('button', { name: 'اعرض خطوات التشغيل' })).toBeVisible();
  await page.keyboard.press('Control+Shift+KeyA');
  const dialog = page.getByRole('dialog', { name: 'نشاط التشغيل' });
  await expect(dialog.getByRole('button', { name: 'إغلاق' })).toBeFocused();
});
