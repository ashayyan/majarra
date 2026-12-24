import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

// UX-14 (DESIGN.md §8): an axe pass on the main views, WCAG 2.2 A and AA. axe-core runs inside the
// page from its own file (no network); every violation fails the smoke with its rule and nodes.
const source = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');

interface AxeResult {
  violations: { id: string; impact: string | null; help: string; nodes: { target: unknown[] }[] }[];
}

export async function expectNoAxeViolations(page: Page, view: string): Promise<void> {
  // Let entrances and fonts settle, so contrast is read on the resting colours.
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Finite animations (the gallery's fade-in, a sheet sliding open) end first; loops keep going.
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
        .map((a) => a.finished.catch(() => undefined)),
    );
  });
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ content: source });
  const result = await page.evaluate(
    async () =>
      (await (window as unknown as { axe: { run: (c: unknown, o: unknown) => Promise<AxeResult> } }).axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        resultTypes: ['violations'],
      })) as AxeResult,
  );
  const found = result.violations.map((v) => `${v.id} (${v.impact ?? 'n/a'}): ${v.help} at ${v.nodes.map((n) => JSON.stringify(n.target)).slice(0, 5).join(' ')}`);
  // Soft, so one run lists the violations of every view the test passes through.
  expect.soft(found, `axe on ${view}`).toEqual([]);
}
