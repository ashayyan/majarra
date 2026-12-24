import { expect, test, type Page } from '@playwright/test';
import { openSide } from './side';
import en from '../src/i18n/en.json' with { type: 'json' };
import { expectNoAxeViolations } from './axe';

// P2-F2: rooms against the real renderer build, the preload stubbed at the window.majarra boundary
// (as bots.spec.ts does). The stub keeps main's room rules (P2-B2) in a simple form: room.create
// checks members and the lead; thread.create takes roomId; thread.send routes like main (a whole
// member name after @, folded NFC + lower case, longest first; no mention → the lead) and plays one
// run per routed member, in order, each run.event payload naming its member (botId).

const BOTS = [
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a01', name: 'General', avatar: 'sky' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a02', name: 'Researcher', avatar: 'oasis' },
  { id: '7b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a03', name: 'Computer operator', avatar: 'rose' },
];

async function stubPreload(page: Page): Promise<void> {
  await page.addInitScript(
    ({ seed }) => {
      const at = '2026-12-10T08:00:00.000Z';
      const bots = seed.map((b) => ({
        ...b,
        rolePrompt: '',
        description: '',
        engine: 'claude',
        model: null,
        approvalLevel: 'ask_risky',
        budgetDaily: null,
        tone: null,
        createdAt: at,
        updatedAt: at,
      }));
      type Room = { id: string; name: string; memberIds: string[]; leadBotId: string | null; createdAt: string; updatedAt: string };
      const rooms: Room[] = [];
      const threads: { id: string; title: string; createdAt: string; updatedAt: string; roomId?: string }[] = [];
      const calls: { channel: string; payload: Record<string, unknown> }[] = [];
      const listeners = new Set<(p: unknown) => void>();
      const fail = (code: string) => ({ ok: false, error: { code, message: 'Request failed' } });
      const fold = (s: string) => s.normalize('NFC').toLowerCase();
      const route = (text: string, room: Room): string[] => {
        const members = room.memberIds.flatMap((id) => bots.filter((b) => b.id === id));
        const names = [...members].sort((a, b) => b.name.length - a.name.length);
        const t = fold(text);
        const found: string[] = [];
        for (let i = t.indexOf('@'); i >= 0; i = t.indexOf('@', i + 1)) {
          if (i > 0 && /[\p{L}\p{N}_.]/u.test(t[i - 1] ?? '')) continue;
          const hit = names.find((m) => t.startsWith(fold(m.name), i + 1) && !/[\p{L}\p{N}_]/u.test(t[i + 1 + m.name.length] ?? ''));
          if (hit && !found.includes(hit.id)) found.push(hit.id);
        }
        return found.length > 0 ? found : room.leadBotId ? [room.leadBotId] : [];
      };
      let runs = 0;
      const play = (threadId: string, botIds: string[]) => {
        botIds.forEach((botId, k) => {
          runs += 1;
          const runId = `run-${runs}`;
          const name = bots.find((b) => b.id === botId)?.name ?? '';
          const events = [
            { type: 'text_delta', text: `${name}: ` },
            { type: 'text_delta', text: 'done.' },
            { type: 'result', status: 'completed' },
          ];
          events.forEach((e, seq) =>
            setTimeout(() => {
              for (const l of listeners) l({ threadId, botId, event: { ...e, runId, seq } });
            }, 200 + k * 600 + seq * 120),
          );
        });
      };
      const api = {
        channels: [],
        invoke: async (channel: string, payload: Record<string, unknown>) => {
          calls.push({ channel, payload });
          switch (channel) {
            case 'engine.detect':
              return { ok: true, data: { state: 'ready', version: '2.1.0' } };
            case 'thread.list':
              return { ok: true, data: threads };
            case 'bot.list':
              return { ok: true, data: { bots } };
            case 'room.list':
              return { ok: true, data: { rooms } };
            case 'room.create': {
              const memberIds = payload.memberIds as string[];
              if (!memberIds.every((id) => bots.some((b) => b.id === id))) return fail('NOT_FOUND');
              const lead = (payload.leadBotId as string | undefined) ?? memberIds[0] ?? null;
              if (lead !== null && !memberIds.includes(lead)) return fail('ROOM_LEAD_NOT_MEMBER');
              const room = { id: crypto.randomUUID(), name: String(payload.name).trim(), memberIds, leadBotId: lead, capDaily: (payload.capDaily as number | null | undefined) ?? null, createdAt: at, updatedAt: at };
              rooms.push(room);
              return { ok: true, data: room };
            }
            case 'thread.create': {
              if (payload.roomId !== undefined && !rooms.some((r) => r.id === payload.roomId)) return fail('NOT_FOUND');
              const thread = {
                id: crypto.randomUUID(),
                title: String(payload.title),
                createdAt: at,
                updatedAt: at,
                ...(typeof payload.roomId === 'string' ? { roomId: payload.roomId } : {}),
              };
              threads.push(thread);
              return { ok: true, data: thread };
            }
            case 'thread.send': {
              const thread = threads.find((t) => t.id === payload.threadId);
              const room = rooms.find((r) => r.id === thread?.roomId);
              if (!thread) return fail('NOT_FOUND');
              if (room && room.memberIds.length === 0) return fail('ROOM_EMPTY');
              play(thread.id, room ? route(String(payload.text), room) : []);
              return { ok: true, data: { id: crypto.randomUUID(), threadId: thread.id, role: 'user', text: payload.text, createdAt: at } };
            }
            default:
              return fail('NOT_IMPLEMENTED');
          }
        },
        onRunEvent: (listener: (p: unknown) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
      Object.assign(window, { majarra: Object.freeze(api), roomStub: { rooms, calls } });
    },
    { seed: BOTS },
  );
}

type Stub = { rooms: { id: string; name: string; memberIds: string[]; leadBotId: string }[]; calls: { channel: string; payload: unknown }[] };
const stub = (page: Page) => page.evaluate(() => (window as unknown as { roomStub: Stub }).roomStub);
const roomsRegion = (page: Page, name: string) => page.getByRole('navigation').getByRole('region', { name });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('create a room, mention a member through autocomplete, the routed reply is attributed', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  const region = roomsRegion(page, 'Rooms');
  await region.getByRole('button', { name: 'New room' }).click();

  // The editor: name, two members picked from the bots' planets, the first of them leads.
  const dialog = page.getByRole('dialog', { name: en.roomEditorNew });
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused();
  await page.keyboard.type('Launch room');
  await dialog.getByRole('checkbox', { name: 'General' }).check();
  await dialog.getByRole('checkbox', { name: 'Researcher' }).check();
  await expect(dialog.getByText('2 of your bots; General leads.')).toBeVisible();
  await expect(dialog.getByRole('group', { name: en.roomLeadLabel }).getByRole('radio')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Create room' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(region.getByRole('status')).toHaveText(en.roomCreated.replace('{name}', 'Launch room'));
  expect((await stub(page)).rooms).toMatchObject([{ name: 'Launch room', memberIds: [BOTS[0]?.id, BOTS[1]?.id], leadBotId: BOTS[0]?.id }]);

  // New chat in the room; the hint names the lead.
  await region.getByRole('listitem').filter({ hasText: 'Launch room' }).hover();
  await region.getByRole('button', { name: 'New chat in Launch room' }).click();
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 2 })).toHaveText('New chat in Launch room');
  await expect(main.getByText('A message with no @name goes to General.', { exact: false })).toBeVisible();
  const box = main.getByRole('combobox', { name: 'Your message' });
  await expect(box).toBeFocused();

  // @ opens the members; typing filters; arrows + Enter insert the name.
  await page.keyboard.type('@');
  const list = main.getByRole('listbox', { name: 'Room members' });
  await expect(list.getByRole('option')).toHaveText(['Generallead', 'Researcher']);
  await page.keyboard.type('res');
  await expect(list.getByRole('option')).toHaveText(['Researcher']);
  await expect(box).toHaveAttribute('aria-activedescendant', (await list.getByRole('option').first().getAttribute('id')) ?? '');
  // The list stays inside the window.
  const listBox = await list.boundingBox();
  expect(listBox && listBox.x >= 0 && listBox.x + listBox.width <= 1280).toBe(true);
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('@Researcher ');
  await page.keyboard.type('find the launch time');
  await page.keyboard.press('Enter');

  const roomId = (await stub(page)).rooms[0]?.id;
  await expect
    .poll(async () => (await stub(page)).calls.find((c) => c.channel === 'thread.create')?.payload)
    .toEqual({ title: '@Researcher find the launch time', roomId });
  // Routed to the mentioned member only, and said so: its planet and name over the reply.
  const reply = main.locator('.chat-row--assistant').last();
  await expect(reply.locator('.speaker')).toHaveText('Researcher');
  await expect(reply.getByRole('article')).toContainText('Researcher: done.');
  await expect(main.locator('.run-line-text')).toHaveText('Reply received.');
  await expect(main.locator('.chat-log .speaker')).toHaveText(['Researcher']);
});

test('an untagged message goes to the lead, two mentions answer in turn', async ({ page }) => {
  await stubPreload(page);
  await page.goto('/');
  await roomsRegion(page, 'Rooms').getByRole('button', { name: 'New room' }).waitFor();
  const region = roomsRegion(page, 'Rooms');
  await region.getByRole('button', { name: 'New room' }).click();
  const dialog = page.getByRole('dialog', { name: en.roomEditorNew });
  await page.keyboard.type('Crew');
  await dialog.getByRole('checkbox', { name: 'General' }).check();
  await dialog.getByRole('checkbox', { name: 'Computer operator' }).check();
  await dialog.getByRole('button', { name: 'Create room' }).click();
  await region.getByRole('listitem').filter({ hasText: 'Crew' }).hover();
  await region.getByRole('button', { name: 'New chat in Crew' }).click();
  const main = page.getByRole('main');
  const box = main.getByRole('combobox', { name: 'Your message' });
  await expect(box).toBeFocused();

  await page.keyboard.type('@comp');
  await page.keyboard.press('Tab');
  await page.keyboard.type('and @Gen');
  await page.keyboard.press('Enter');
  await expect(box).toHaveValue('@Computer operator and @General ');
  await page.keyboard.press('Enter');
  await expect(main.locator('.run-line-text')).toHaveText('Computer operator is answering… Next: General.');
  await expect(main.locator('.run-line-text')).toHaveText('Reply received.', { timeout: 5000 });
  await expect(main.locator('.chat-log .speaker')).toHaveText(['Computer operator', 'General']);

  await page.keyboard.type('thanks');
  await page.keyboard.press('Enter');
  await expect(main.locator('.chat-log .speaker')).toHaveText(['Computer operator', 'General', 'General'], { timeout: 5000 });
});

test('360px: the room editor fits and the page never scrolls sideways', async ({ page }) => {
  await stubPreload(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/');
  await openSide(page);
  await roomsRegion(page, 'Rooms').getByRole('button', { name: 'New room' }).click();
  const dialog = page.getByRole('dialog', { name: en.roomEditorNew });
  // The sheet slides in, so its box is measured by layout; then it rests against the edge.
  expect(await dialog.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(360);
  await expect.poll(async () => (await dialog.boundingBox())?.x).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await dialog.getByRole('checkbox').first().click();
  await expectNoAxeViolations(page, 'the room editor');
});
