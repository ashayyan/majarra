import { expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { LaunchedApp } from './launch-app.js';

// Shared by the Phase 2 specs (P2-Q1: team.spec.ts, budget.spec.ts): the starter team as main seeds
// it (P2-B6, packages/core/src/store/starter-team.ts), the renderer's own strings, and a read of what the runs left in the profile's database.

const here = path.dirname(fileURLToPath(import.meta.url));
const catalog = JSON.parse(
  readFileSync(path.resolve(here, '..', 'apps', 'desktop', 'renderer', 'src', 'i18n', 'en.json'), 'utf8'),
) as Record<string, string>;

/** A string the person sees, from apps/desktop/renderer/src/i18n/en.json, filled like fillTemplate. */
export function say(key: string, values: Readonly<Record<string, string>> = {}): string {
  const template = catalog[key];
  if (template === undefined) throw new Error(`no string ${key}`);
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}

/** The starter team's names, as main seeds them; General leads the room. */
export const STARTER = {
  general: 'General',
  researcher: 'Researcher',
  operator: 'Computer operator',
  room: 'Starter room',
} as const;

/** One turn of the E2E FakeEngine `costed` script (packages/core/src/engines/fake-engine.ts). */
export const COSTED_TURN_USD = 0.02;
export const COSTED_REPLY = 'The task is done, and this is its cost.';

const DB_FILE_NAME = 'majarra.db';

/**
 * From 1100 px the sidebar and the work panel both have a place beside the chat. A Windows runner's
 * 1024 x 768 screen gives a window under that, so specs that use the sidebar set the size
 * themselves, as the visual spec does.
 */
export async function useWideLayout(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
}

/** A section of the sidebar. */
export const side = (page: Page, region: 'roomsNav' | 'botsNav'): Locator =>
  page.getByRole('navigation').getByRole('region', { name: say(region) });

/** Press one of the buttons at the end of a bot's or a room's row, which show once the pointer is over it. */
export async function pressInRow(page: Page, region: 'roomsNav' | 'botsNav', name: string, button: string): Promise<void> {
  const row = side(page, region).getByRole('listitem').filter({ hasText: name });
  await row.hover();
  await row.getByRole('button', { name: button, exact: true }).click();
}

/** The shell is up and main has answered with the chats. */
export async function shellReady(page: Page): Promise<void> {
  await expect(page.locator('section.threads')).toHaveAttribute('aria-busy', 'false');
}

/** Press a place at the sidebar's foot, as perf.spec does (the sidebar may be a drawer at the e2e size). */
export async function openPlace(page: Page, name: string): Promise<void> {
  const place = page.locator('.side-foot button').filter({ hasText: name });
  await expect(page.locator('.side-foot button').first()).toBeVisible();
  // Under More where the window is too short for its row.
  if ((await place.count()) === 0) await page.locator('.side-more').click();
  await expect(place).toHaveCount(1);
  await page.evaluate((name) => {
    [...document.querySelectorAll<HTMLButtonElement>('.side-foot button')].find((b) => b.textContent?.trim() === name)?.click();
  }, name);
  await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
}

export const chat = (page: Page): Locator => page.getByRole('main');
/**
 * The chat just picked in the sidebar is the one on screen, has its messages, and nothing runs in it:
 * until then Enter leaves the words in the box. The view before it stays for its picture (viewChange.ts), so
 * its own readiness says nothing.
 */
export async function chatReady(page: Page, title: string): Promise<void> {
  await expect(page.locator('.thread-pick[aria-current="true"]').filter({ hasText: title }).first()).toBeAttached();
  await expect(chat(page).locator('section.chat')).toHaveAttribute('aria-busy', 'false');
}
export const runLine = (page: Page): Locator => chat(page).locator('.run-line-text');
export const speakers = (page: Page): Locator => chat(page).locator('.chat-log .speaker');
export const replies = (page: Page): Locator => chat(page).locator('.chat-log .chat-row--assistant');

/**
 * Type "@", narrow the room's member list with the first letters of `name`, and insert it with
 * Enter, the way a person picks a member (P2-F2 autocomplete).
 */
export async function mention(page: Page, name: string): Promise<void> {
  const list = chat(page).getByRole('listbox', { name: say('roomMentionList') });
  await page.keyboard.type('@');
  await expect(list).toBeVisible();
  await page.keyboard.type(name.slice(0, 3));
  await expect(list.getByRole('option').first()).toContainText(name);
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
}

export interface StoredRun {
  botName: string | null;
  status: string;
  stoppedBy: string | null;
  costUsd: number | null;
}

/**
 * Close the app (SQLite flushes and lets go of the file), then read every run with its bot's
 * name and its `result` cost, oldest first. launched.close() removes the profile afterwards.
 */
export async function readRuns(launched: LaunchedApp): Promise<StoredRun[]> {
  await launched.app.close();
  const db = new DatabaseSync(path.join(launched.profileDir, DB_FILE_NAME), { readOnly: true });
  try {
    return db
      .prepare(
        `SELECT b.name AS botName, r.status AS status, r.stopped_by AS stoppedBy,
                (SELECT SUM(u.cost_usd) FROM usage_event u WHERE u.run_id = r.id AND u.source = 'result') AS costUsd
           FROM run r LEFT JOIN bot b ON b.id = r.bot_id
          ORDER BY r.started_at, r.rowid`,
      )
      .all() as unknown as StoredRun[];
  } finally {
    db.close();
  }
}
