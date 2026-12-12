import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { app, BrowserWindow, session } from 'electron';
import { BOT_PARTITION, BotBrowser } from '@majarra/core';
import { BOT_VIEW_PREFERENCES, ElectronBotDriver, guardBotContents, hardenBotSession } from '../bot-browser-view.js';
import { compareReports, readReport, regressionIssue, reportMarkdown, runSiteChecks } from './run.js';
import { NIGHTLY_SITES } from './sites.js';

/**
 * P12-D2: the nightly real-site check, run by its own workflow and never shipped (it is built
 * only with MAJARRA_SITE_CHECK_BUILD=1, to dist/site-check.cjs, which electron-builder does not
 * pack). It uses the same hardened partition, page rules and driver as the app's browser.
 *
 * Environment: SITE_CHECK_OUT (folder for report.json, summary.md and issue.json), SITE_CHECK_PREVIOUS
 * (the last run's report.json, if any) and SITE_CHECK_VERSION (the release it checks).
 */

const out = process.env['SITE_CHECK_OUT'] ?? '.';
const previousPath = process.env['SITE_CHECK_PREVIOUS'];
const version = process.env['SITE_CHECK_VERSION'] ?? 'unknown';

function previous(): ReturnType<typeof readReport> {
  if (previousPath === undefined || previousPath === '') return null;
  try {
    return readReport(JSON.parse(readFileSync(previousPath, 'utf8')));
  } catch {
    return null;
  }
}

app.disableHardwareAcceleration();
// Each site gets a fresh window, so between sites there is a moment with none open. Without this
// listener Electron quits then, and the next window is made on a quitting app, which crashes it.
app.on('window-all-closed', () => {});

void app.whenReady().then(async () => {
  const bots = session.fromPartition(BOT_PARTITION);
  hardenBotSession(bots);
  // Each night starts signed out of everything, like a new person's browser.
  await bots.clearStorageData();
  const report = await runSiteChecks({
    sites: NIGHTLY_SITES,
    version,
    browser: () => {
      for (const old of BrowserWindow.getAllWindows()) old.destroy();
      const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { ...BOT_VIEW_PREFERENCES } });
      guardBotContents(win.webContents);
      return new BotBrowser({ driver: new ElectronBotDriver(win.webContents) });
    },
  });
  for (const old of BrowserWindow.getAllWindows()) old.destroy();
  await bots.clearStorageData();
  const comparison = compareReports(previous(), report);
  writeFileSync(`${out}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(`${out}/summary.md`, reportMarkdown(report, comparison));
  const issue = regressionIssue(report, comparison);
  if (issue !== null) writeFileSync(`${out}/issue.json`, `${JSON.stringify(issue)}\n`);
  app.exit(0);
});
