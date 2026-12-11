import { expect, type Locator, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import type { LaunchedApp } from './launch-app.js';

// Shared by the Phase 2 specs (P2-Q1: team.spec.ts, budget.spec.ts): the starter team as main seeds
// it (P2-B6, packages/core/src/store/starter-team.ts), the renderer's own strings in either UI
// language, and a read of what the runs left in the profile's database.

export type Locale = 'ar' | 'en';

const here = path.dirname(fileURLToPath(import.meta.url));
const i18nDir = path.resolve(here, '..', 'apps', 'desktop', 'renderer', 'src', 'i18n');
const catalogs: Partial<Record<Locale, Record<string, string>>> = {};

/** A string the person sees, from apps/desktop/renderer/src/i18n/<locale>.json, filled like fillTemplate. */
export function say(locale: Locale, key: string, values: Readonly<Record<string, string>> = {}): string {
  const catalog = (catalogs[locale] ??= JSON.parse(readFileSync(path.join(i18nDir, `${locale}.json`), 'utf8')) as Record<
    string,
    string
  >);
  const template = catalog[key];
  if (template === undefined) throw new Error(`no ${locale} string ${key}`);
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}

/** The starter team's names in the UI language it was seeded in; General leads the room. */
export const STARTER = {
  ar: { general: 'المساعد', researcher: 'الباحث', operator: 'مشغّل الحاسوب', room: 'فريق البداية' },
  en: { general: 'General', researcher: 'Researcher', operator: 'Computer operator', room: 'Starter team' },
} as const satisfies Record<Locale, Record<string, string>>;

/** One turn of the E2E FakeEngine `costed` script (packages/core/src/engines/fake-engine.ts). */
export const COSTED_TURN_USD = 0.02;
export const COSTED_REPLY = 'تمّت المهمة، وهذه كلفتها.';

const DB_FILE_NAME = 'majarra.db';

/**
 * The rail's per-bot and per-room "New chat" buttons exist only in the wide layout (>= 1024 px,
 * UX.md §2). A Windows runner's 1024 x 768 screen gives a window just under that, so specs that
 * use the rail set the size themselves, as the visual spec does.
 */
export async function useWideLayout(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
}

export const rail = (page: Page, locale: Locale, region: 'roomsNav' | 'botsNav'): Locator =>
  page.getByRole('navigation').getByRole('region', { name: say(locale, region) });

export const chat = (page: Page): Locator => page.getByRole('main');
export const runLine = (page: Page): Locator => chat(page).locator('.run-line-text');
export const speakers = (page: Page): Locator => chat(page).locator('.chat-log .speaker');
export const replies = (page: Page): Locator => chat(page).locator('.chat-log .chat-row--assistant');

/**
 * Type "@", narrow the room's member list with the first letters of `name`, and insert it with
 * Enter, the way a person picks a member (P2-F2 autocomplete).
 */
export async function mention(page: Page, locale: Locale, name: string): Promise<void> {
  const list = chat(page).getByRole('listbox', { name: say(locale, 'roomMentionList') });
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
