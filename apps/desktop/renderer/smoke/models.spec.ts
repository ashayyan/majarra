import { expect, test, type Page } from '@playwright/test';
import type { BridgeChannel } from '../src/bridge';
import en from '../src/i18n/en.json' with { type: 'json' };
import { createMockBridge, SAMPLE_BOTS, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';
import { expectNoAxeViolations } from './axe';
import { openSide } from './side';

// Models on the real build: web research with pages a person can check, pictures a reply made, reading
// aloud, their parts of Settings, and installing a tool. Main is the mock bridge, run here.

const THREAD = SAMPLE_THREADS[0]?.id ?? '';
const PICTURE = '5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a77';
const WORDS = 'A small corner shop at dusk, warm light in the window';
const page_ = (n: number, title: string, site: string, path = '') => ({ n, title, site, url: `https://${site}/${path}`, readAt: `2026-12-24T09:0${String(n)}:00.000Z` });
const PAGES = [
  page_(1, 'What a small shop pays for boxes in 2026', 'packaging.example.com', 'prices'),
  page_(2, 'A guide to packing orders by hand', 'guides.example.org'),
  page_(3, '<b>Recycled card</b>: what the numbers say', 'paper.example.net'),
  page_(4, 'Box sizes the carriers accept, and what they charge for the ones they do not', 'carriers.example.com'),
  page_(5, 'How we cut our packing cost by a third', 'shopkeepers.example.org'),
  page_(6, 'Printing on boxes: when it pays', 'print.example.com'),
];
const REPLY = [
  'For 300 orders a month, buy **plain boxes in three sizes** and print only the tape.',
  '- Plain boxes cost about 0.38 each at that number [1], and three sizes cover nine orders in ten [2].',
  '- Recycled card is now the same price [3], and carriers charge extra above 60 cm [4].',
  '- One shop cut its cost by a third that way [5]. Printing pays only from 2,000 boxes [6].',
  'A fourth size would pay for itself in a year [9].',
].join('\n\n');

type Answer = (channel: BridgeChannel, payload: Record<string, unknown>) => unknown;

async function modelsApp(page: Page, options: MockBridgeOptions = {}, answer: Answer = () => undefined) {
  const mock = createMockBridge({
    threads: SAMPLE_THREADS.map((t, i) => (i === 0 && SAMPLE_BOTS[1] ? { ...t, botId: SAMPLE_BOTS[1].id } : t)),
    messages: {
      [THREAD]: [
        { role: 'user', text: 'Which boxes should the shop buy? Check the prices on the web.' },
        { role: 'assistant', text: REPLY, tools: [{ name: 'mcp__majarra__web_research__search', input: { query: 'shop box prices' } }] },
        { role: 'user', text: 'Make a picture for the shop page.' },
        { role: 'assistant', text: 'Here it is. I kept the window warm and the street quiet.', tools: [{ name: 'mcp__majarra__pictures__generate', input: { prompt: WORDS, name: 'Corner shop at dusk' } }] },
      ],
    },
    ...options,
  });
  const calls: { channel: BridgeChannel; payload: unknown }[] = [];
  const own: Answer = (channel, payload) => {
    if (channel === 'research.sources') return { sources: PAGES };
    if (channel === 'library.list' && payload.kind === 'image') {
      const item = { id: PICTURE, kind: 'image', title: 'Corner shop at dusk', name: 'Corner shop at dusk.png', source: 'file', boardId: null, botId: null, threadId: THREAD, bytes: 812_000, at: '2026-01-01T09:00:00.000Z', kept: true, missing: false, words: false };
      return { items: [item], more: false };
    }
    if (channel === 'fileView.open') return { ok: true, file: { token: PICTURE, name: 'Corner shop at dusk.png', format: 'image', bytes: 812_000, text: '', frameUrl: `app://majarra/frames/${PICTURE}.png`, canSave: false, savesAs: false } };
    return undefined;
  };
  await page.route('**/made-picture', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#26304a"/><rect y="760" width="1024" height="264" fill="#1a2030"/><rect x="232" y="300" width="560" height="470" fill="#5a4336"/><path d="M200 300h624l-50-90H250z" fill="#8c4a3a"/><rect x="282" y="410" width="300" height="230" fill="#ffd98a"/><rect x="630" y="410" width="112" height="360" fill="#3d2c24"/><circle cx="850" cy="130" r="44" fill="#f2e6c8"/></svg>',
    }),
  );
  await page.exposeFunction('sampleInvoke', (channel: BridgeChannel, payload: never) => {
    calls.push({ channel, payload });
    const said = answer(channel, payload) ?? own(channel, payload);
    return said === undefined ? mock.invoke(channel, payload) : { ok: true, data: said };
  });
  await page.addInitScript((channels) => {
    // Only the app has the scheme its frames are served on.
    const shown = (value: string) => (value.startsWith('app://majarra/frames/') ? '/made-picture' : value);
    const { setAttribute } = Element.prototype;
    HTMLImageElement.prototype.setAttribute = function (name, value) {
      setAttribute.call(this, name, name === 'src' ? shown(String(value)) : value);
    };
    const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(value: string) { src?.set?.call(this, shown(value)); } });
    // The browser here has no voices of its own.
    const voices = [
      { name: 'Microsoft Aria', lang: 'en-US', localService: true, default: true, voiceURI: 'aria' },
      { name: 'Microsoft Ryan', lang: 'en-GB', localService: true, default: false, voiceURI: 'ryan' },
      { name: 'Google US English', lang: 'en-US', localService: false, default: false, voiceURI: 'google' },
    ];
    const said: string[] = [];
    class Utterance extends EventTarget {
      constructor(readonly text: string) {
        super();
      }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: Utterance });
    Object.defineProperty(window, 'speechSynthesis', {
      value: Object.assign(new EventTarget(), { getVoices: () => voices, speak: (u: Utterance) => said.push(u.text), cancel: () => undefined, speaking: false }),
    });
    const { sampleInvoke } = window as unknown as Record<'sampleInvoke', (...args: unknown[]) => Promise<unknown>>;
    Object.assign(window, { said, majarra: { channels, invoke: sampleInvoke, copyText: async () => true, onRunEvent: () => () => undefined } });
  }, [...mock.channels]);
  return { sent: (channel: BridgeChannel) => calls.filter((c) => c.channel === channel).map((c) => c.payload as Record<string, unknown>) };
}

async function openChat(page: Page) {
  await page.goto('/');
  await (await openSide(page)).locator('.thread-pick', { hasText: SAMPLE_THREADS[0]?.title ?? '' }).click();
  await page.getByRole('list', { name: en.modelSourcesTitle }).waitFor();
}

async function openSettings(page: Page, group: string) {
  await page.goto('/');
  await (await openSide(page)).getByRole('button', { name: en.settingsTitle, exact: true }).click();
  // Where there is no room beside the panel, one button shows the list.
  const menu = page.locator('.settings-screen button[aria-expanded="false"][aria-controls$="-list"]');
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('tab', { name: group, exact: true }).click();
}

const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

for (const width of [1280, 360]) {
  test.describe(`${String(width)}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('a reply names its pages, and each number and row leads to one', async ({ page }) => {
      await modelsApp(page);
      await openChat(page);
      const list = page.getByRole('list', { name: en.modelSourcesTitle });
      await expect(list.getByRole('listitem')).toHaveCount(4);
      await expect(list.getByRole('link', { name: '<b>Recycled card</b>: what the numbers say' })).toBeVisible();
      await expect(page.getByText(en.modelSourceMissing.replace('{n}', '[9]'))).toBeVisible();
      const mark = page.getByRole('link', { name: `Source 1: ${PAGES[0]?.title ?? ''}` });
      await mark.scrollIntoViewIfNeeded();
      await mark.focus();
      const tip = page.getByRole('tooltip');
      await expect(tip).toContainText('packaging.example.com');
      const box = await tip.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= width && box.y >= 0, JSON.stringify(box)).toBe(true);
      await page.screenshot({ path: test.info().outputPath('sources.png') });
      await page.keyboard.press('Escape');
      await expect(tip).toHaveCount(0);
      await expect(mark).toBeFocused();
      await page.getByRole('button', { name: en.modelSourcesMore.replace('{n}', '2') }).click();
      await expect(list.getByRole('listitem')).toHaveCount(6);
      await expect(list.getByRole('link').nth(4)).toBeFocused();
      await list.scrollIntoViewIfNeeded();
      await fits(page);
      await expectNoAxeViolations(page, 'a reply with sources');
      await page.screenshot({ path: test.info().outputPath('sources-all.png') });
    });

    test('a made picture shows under its reply and opens in the Files tab', async ({ page }) => {
      await modelsApp(page);
      await openChat(page);
      const picture = page.getByRole('button', { name: WORDS });
      await picture.scrollIntoViewIfNeeded();
      await expect(picture.getByRole('img')).toBeVisible();
      await expect(page.getByText('Corner shop at dusk.png').first()).toBeVisible();
      await fits(page);
      await expectNoAxeViolations(page, 'a reply with a picture');
      await page.screenshot({ path: test.info().outputPath('picture.png') });
      await picture.press('Enter');
      await expect(page.locator('.fv-image')).toBeVisible();
      await expectNoAxeViolations(page, 'the picture in the Files tab');
      await page.screenshot({ path: test.info().outputPath('picture-open.png') });
    });

    test('research is for the next message, and asks for a key when there is none', async ({ page }) => {
      const { sent } = await modelsApp(page);
      await openChat(page);
      const composer = page.locator('.chat-composer textarea');
      await composer.fill('Find the best tape for those boxes');
      const ask = async () => {
        await page.locator('.plus-menu > button').click();
        await page.locator('.plus-pop').getByText(en.modelResearchPlus).click();
      };
      await page.locator('.plus-menu > button').click();
      await page.screenshot({ path: test.info().outputPath('plus.png') });
      await page.keyboard.press('Escape');
      await ask();
      const dialog = page.getByRole('dialog', { name: en.modelResearchAskTitle });
      await expect(dialog.getByRole('button', { name: en.modelResearchPaste })).toBeFocused();
      await expectNoAxeViolations(page, 'the key dialog');
      await page.screenshot({ path: test.info().outputPath('key-dialog.png') });
      await dialog.getByRole('button', { name: en.modelResearchPaste }).click();
      await expect(dialog).toHaveCount(0);
      const chip = page.locator('.research-chip');
      await expect(chip).toContainText(en.modelResearchChip);
      // One row still, with Send at its end.
      const [at, send] = await Promise.all([chip.boundingBox(), page.locator('.chat-actions button[type="submit"]').boundingBox()]);
      expect(at && send && Math.abs(at.y + at.height / 2 - (send.y + send.height / 2)) < 4 && at.x + at.width <= send.x, JSON.stringify([at, send])).toBe(true);
      await fits(page);
      await expectNoAxeViolations(page, 'the research chip');
      await page.screenshot({ path: test.info().outputPath('chip.png') });
      await page.getByRole('button', { name: en.modelResearchOff }).click();
      await expect(composer).toBeFocused();
      await expect(composer).toHaveValue('Find the best tape for those boxes');
      await ask();
      await expect(page.locator('.research-chip')).toBeVisible();
      await composer.press('Enter');
      await expect.poll(() => sent('thread.send')).toMatchObject([{ text: 'Find the best tape for those boxes', research: true }]);
      await expect(page.locator('.research-chip')).toHaveCount(0);
    });

    test('a reply is read aloud until Escape', async ({ page }) => {
      await modelsApp(page);
      await openChat(page);
      await page.getByRole('button', { name: en.modelReadAloud }).first().click();
      const stop = page.getByRole('button', { name: en.modelReadStop });
      await expect(stop).toBeVisible();
      const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said.join(' '));
      await expect.poll(said).toContain('plain boxes in three sizes');
      expect(await said()).not.toMatch(/\*|\[1\]/);
      await page.screenshot({ path: test.info().outputPath('reading.png') });
      await page.keyboard.press('Escape');
      await expect(stop).toHaveCount(0);
    });

    test('Settings: the search key, the picture model and the voice', async ({ page }) => {
      await modelsApp(page);
      await openSettings(page, en.settingsGroupAccounts);
      const research = page.getByRole('region', { name: en.modelResearchTitle });
      await research.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath('settings-research.png') });
      await research.getByRole('button', { name: en.modelResearchPaste }).click();
      await expect(research.getByRole('status')).toHaveText(en.modelResearchKeyKept);
      await research.getByRole('button', { name: en.modelResearchRemove }).click();
      await expect(research.getByRole('button', { name: en.modelResearchKeep })).toBeFocused();
      const pictures = page.getByRole('region', { name: en.modelPicturesTitle });
      await pictures.getByRole('combobox').selectOption('gpt-image-2.6-flare');
      await expect(pictures.getByText(en.modelPicturesOnHint)).toBeVisible();
      await pictures.scrollIntoViewIfNeeded();
      await fits(page);
      await expectNoAxeViolations(page, 'settings, research and pictures');
      await page.screenshot({ path: test.info().outputPath('settings-pictures.png') });
      await openSettings(page, en.settingsGroupAsk);
      const voice = page.getByRole('region', { name: en.modelReadTitle });
      await voice.scrollIntoViewIfNeeded();
      await fits(page);
      await expectNoAxeViolations(page, 'settings, read aloud');
      await page.screenshot({ path: test.info().outputPath('settings-voice.png') });
    });

    test('a tool is installed and signed in to from its row', async ({ page }) => {
      let there = false;
      const line = 'irm https://x.ai/cli/install.ps1 | iex';
      const { sent } = await modelsApp(page, {}, (channel) => {
        if (channel === 'toolInstall.start') there = true;
        if (channel !== 'toolInstall.list') return undefined;
        return { tools: [{ id: 'grok', name: 'Grok Build', state: there ? 'installed' : 'missing', line, updateLine: 'grok update', needs: null, page: 'https://github.com/xai-org/grok-build' }] };
      });
      await openSettings(page, en.settingsGroupAccounts);
      const row = page.locator('[data-subscription="grok_plan"]');
      await row.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath('subscriptions.png') });
      await row.getByRole('button', { name: en.modelInstall }).press('Enter');
      const sheet = page.getByRole('dialog', { name: 'Install Grok Build' });
      await expect(sheet.getByText(line)).toBeVisible();
      await expect(sheet.getByRole('button', { name: en.modelInstall })).toBeFocused();
      await expectNoAxeViolations(page, 'the install sheet');
      await page.screenshot({ path: test.info().outputPath('install.png') });
      await page.keyboard.press('Enter');
      await expect(sheet.getByText(en.modelInstallRunning)).toBeVisible();
      await page.screenshot({ path: test.info().outputPath('install-running.png') });
      await sheet.getByRole('button', { name: en.modelCheckNow }).click();
      await expect(sheet.getByRole('button', { name: en.accSignIn })).toBeFocused();
      await page.screenshot({ path: test.info().outputPath('install-there.png') });
      await page.keyboard.press('Enter');
      await expect(sheet.getByRole('button', { name: en.modelInstallDone })).toBeFocused();
      await page.screenshot({ path: test.info().outputPath('install-sign-in.png') });
      await page.keyboard.press('Enter');
      await expect(sheet).toHaveCount(0);
      expect(sent('toolInstall.start')).toEqual([{ id: 'grok', action: 'install', line }]);
      expect(sent('accounts.signIn')).toHaveLength(1);
      await expect(row.getByText(en.subsNotInstalled)).toHaveCount(0);
    });

    test('the first run installs from the same card', async ({ page }) => {
      await modelsApp(page, { onboarding: { done: false, step: 'engine' }, detect: { state: 'not_installed' } });
      await page.goto('/');
      const welcome = page.getByRole('dialog', { name: en.onbLabel });
      await expect(welcome.getByRole('button', { name: en.modelInstall })).toBeVisible();
      await expectNoAxeViolations(page, 'the first run, nothing installed');
      await page.screenshot({ path: test.info().outputPath('first-run.png') });
      await welcome.getByRole('button', { name: en.modelInstall }).click();
      const sheet = page.getByRole('dialog', { name: 'Install Claude Code' });
      await expect(sheet.getByRole('button', { name: en.modelInstall })).toBeFocused();
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press('Tab');
        expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
      }
      await page.screenshot({ path: test.info().outputPath('first-run-install.png') });
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(welcome.getByRole('button', { name: en.modelInstall })).toBeFocused();
      await fits(page);
    });
  });
}
