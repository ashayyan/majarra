// Temporary screenshot capture for the Ember review. Not for main: this branch is deleted after.
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const BASE = 'http://127.0.0.1:5199/';
const OUT = process.argv[2] ?? 'shots';
mkdirSync(OUT, { recursive: true });
const ar = JSON.parse(readFileSync(new URL('../src/i18n/ar.json', import.meta.url), 'utf8'));
const en = JSON.parse(readFileSync(new URL('../src/i18n/en.json', import.meta.url), 'utf8'));
const L = { ar, en };
const log = [];

const browser = await chromium.launch();

async function open({ lang = 'ar', theme = 'dark', width = 1280, height = 800, query = '', still = false }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    reducedMotion: still ? 'reduce' : 'no-preference',
    timezoneId: 'Asia/Riyadh',
  });
  await ctx.addInitScript(
    ({ theme, still }) => {
      try {
        localStorage.setItem('majarra.theme', theme);
        if (still) localStorage.setItem('majarra.motion', 'still');
      } catch {}
    },
    { theme, still },
  );
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log.push(`pageerror ${lang} ${query}: ${e.message}`));
  await page.goto(`${BASE}?lang=${lang}${query ? `&${query}` : ''}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);
  return { ctx, page };
}

async function shot(name, opts, steps, fullPage = false) {
  let ctx;
  try {
    const o = await open(opts);
    ctx = o.ctx;
    if (steps) await steps(o.page, L[opts.lang ?? 'ar']);
    await o.page.waitForTimeout(800);
    await o.page.screenshot({ path: `${OUT}/${name}.png`, fullPage });
    log.push(`ok ${name}`);
  } catch (e) {
    log.push(`FAIL ${name}: ${String(e?.message ?? e).split('\n')[0]}`);
    try {
      const pages = ctx?.pages() ?? [];
      if (pages[0]) await pages[0].screenshot({ path: `${OUT}/${name}--failed.png` });
    } catch {}
  } finally {
    await ctx?.close();
  }
}

const nav = async (page, label) => {
  const target = page.getByRole('button', { name: label, exact: true }).first();
  if (!(await target.isVisible())) {
    const t = (await page.evaluate(() => document.documentElement.lang)) === 'en' ? en : ar;
    await page.getByRole('button', { name: t.railMenu }).first().click();
    await page.waitForTimeout(600);
  }
  await page.getByRole('button', { name: label, exact: true }).first().click();
  await page.waitForTimeout(1000);
};

// Home: both languages, both themes, wide and compact.
for (const lang of ['ar', 'en'])
  for (const theme of ['dark', 'light'])
    for (const [w, h] of [[1280, 800], [360, 780]])
      await shot(`home-${lang}-${theme}-${w}`, { lang, theme, width: w, height: h }, null, w === 360);

await shot('home-ar-dark-1280-reduced-motion', { lang: 'ar', still: true });
await shot('home-en-light-1280-reduced-motion', { lang: 'en', theme: 'light', still: true });
await shot('home-en-dark-1280-full-team', { lang: 'en', query: 'bots=full' });
await shot('empty-ar-dark-1280', { lang: 'ar', query: 'bots=none' });
await shot('empty-en-light-1280', { lang: 'en', theme: 'light', query: 'bots=none' });

// Approval card: send a message with the approval script playing.
const approval = async (page, t) => {
  const box = page.getByRole('textbox', { name: t.chatPromptLabel }).first();
  await box.fill(t.lang === 'en' ? 'Clean the build folder' : 'نظّف مجلد البناء');
  await box.press('Enter');
  await page.getByText(t.approvalTitle).first().waitFor({ timeout: 20000 });
};
L.ar.lang = 'ar';
L.en.lang = 'en';
await shot('approval-ar-dark-1280', { lang: 'ar', query: 'demo=approval&step=150' }, approval);
await shot('approval-en-light-1280', { lang: 'en', theme: 'light', query: 'demo=approval&step=150' }, approval);

// Usage: open it, pick a day, show the receipt.
const usage = async (page, t) => {
  await nav(page, t.usageTitle);
  const bars = page.locator('.usage-bar-btn');
  await bars.first().waitFor({ timeout: 10000 });
  const n = await bars.count();
  await bars.nth(Math.max(0, n - 3)).click();
  await page.waitForTimeout(600);
};
await shot('usage-ar-dark-1280-day-picked', { lang: 'ar' }, usage, true);
await shot('usage-en-light-1280-day-picked', { lang: 'en', theme: 'light' }, usage, true);
await shot('usage-ar-light-360-day-picked', { lang: 'ar', theme: 'light', width: 360, height: 780 }, usage, true);
await shot('usage-en-dark-1280-empty', { lang: 'en', query: 'usage=empty' }, async (p, t) => nav(p, t.usageTitle));

// Connections: the GitHub jump.
const github = async (page, t) => {
  await nav(page, t.connTitle);
  await page.getByRole('button', { name: t.connGithubJump, exact: true }).first().click();
  await page.waitForTimeout(1000);
};
await shot('connections-github-ar-dark-1280', { lang: 'ar' }, github);
await shot('connections-github-en-light-1280', { lang: 'en', theme: 'light' }, github);

// Onboarding.
await shot('onboarding-ar-dark-1280', { lang: 'ar', query: 'welcome=meet' });
await shot('onboarding-en-light-1280', { lang: 'en', theme: 'light', query: 'welcome=meet' });
await shot('onboarding-ar-light-360', { lang: 'ar', theme: 'light', width: 360, height: 780, query: 'welcome=meet' }, null, true);

await browser.close();
writeFileSync(`${OUT}/log.txt`, log.join('\n') + '\n');
console.log(log.join('\n'));
