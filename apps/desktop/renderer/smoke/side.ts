import type { Page } from '@playwright/test';
import en from '../src/i18n/en.json' with { type: 'json' };

// The shell as a person meets it: the sidebar, its More menu and its plan line. Under 760 px the
// sidebar is a drawer, so these open it first.

export const side = (page: Page) => page.getByRole('navigation', { name: en.sideNav });

/** The sidebar, on screen: from Menu where it is a drawer. */
export async function openSide(page: Page) {
  const menu = page.locator('.title-bar [data-menu]');
  await page.locator('.title-bar').waitFor();
  if ((await menu.count()) > 0 && (await menu.getAttribute('aria-expanded')) !== 'true') await menu.click();
  await side(page).waitFor();
  return side(page);
}

/** The sidebar's plan line, which opens Usage. */
export const planLine = (page: Page) => side(page).getByTitle(en.usageOpen);

/** A place at the foot of the sidebar, or under More where the window is too short for its row. */
export async function openPlace(page: Page, name: string) {
  const row = (await openSide(page)).getByRole('button', { name, exact: true });
  if ((await row.count()) > 0) await row.click();
  else await openMore(page, name);
}

/** One of the places under More. */
export async function openMore(page: Page, name: string) {
  await (await openSide(page)).getByRole('button', { name: en.sideMore, exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}
