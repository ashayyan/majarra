import { BrowserRefusedError, looksBlocked, type BotBrowser } from '@majarra/core';
import type { SiteCheck, SiteStep } from './sites.js';

/**
 * P12-D2: the nightly real-site check of Majarra's browser, off CI. Each site is opened in a fresh
 * browser and its steps run in order; the first step that fails ends that site. A report keeps the
 * site's name, how far it got and why it stopped, never the page's text.
 *
 * A hand-back is a step the bot would give to the person: a page that reads like a human check or
 * an automation block, or a plain field the browser refused. Their count is kept per release, so
 * it can go down release by release.
 */

export const SITE_TIMEOUT_MS = 45_000;

export type SiteProblem =
  | 'open_failed'
  | 'missing_text'
  | 'blocked'
  | 'not_refused'
  | 'refused'
  | 'type_failed'
  | 'click_failed'
  | 'wrong_landing'
  | 'timeout';

/** Problems that would come back to the person in a real job. */
const HAND_BACKS: ReadonlySet<SiteProblem> = new Set(['blocked', 'refused']);

export interface SiteResult {
  readonly name: string;
  readonly ok: boolean;
  /** Steps that passed, the open included. */
  readonly passed: number;
  readonly steps: number;
  readonly problem?: SiteProblem;
  readonly handBack: boolean;
  readonly ms: number;
}

export interface SiteReport {
  readonly version: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly results: readonly SiteResult[];
  readonly handBacks: number;
}

export interface RunSiteChecksOptions {
  readonly sites: readonly SiteCheck[];
  /** A fresh browser for one site. */
  readonly browser: () => BotBrowser;
  readonly version: string;
  readonly now?: () => Date;
  readonly timeoutMs?: number;
}

class StepFailed extends Error {
  constructor(readonly problem: SiteProblem) {
    super(problem);
  }
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** True when the host is the site or one of its subdomains. */
const onSite = (host: string, site: string): boolean => host === site || host.endsWith(`.${site}`);

async function runStep(browser: BotBrowser, step: SiteStep): Promise<void> {
  switch (step.kind) {
    case 'read': {
      const text = await browser.read();
      if (looksBlocked(text)) throw new StepFailed('blocked');
      if (!step.contains.every((words) => text.includes(words))) throw new StepFailed('missing_text');
      return;
    }
    case 'type': {
      try {
        await browser.type(step.target, step.text);
      } catch (error) {
        if (error instanceof BrowserRefusedError) {
          if (step.expect === 'refused') return;
          throw new StepFailed('refused');
        }
        throw new StepFailed('type_failed');
      }
      if (step.expect === 'refused') throw new StepFailed('not_refused');
      return;
    }
    case 'click': {
      try {
        await browser.click(step.target);
      } catch {
        throw new StepFailed('click_failed');
      }
      if (!onSite(hostOf(browser.url), step.lands)) throw new StepFailed('wrong_landing');
      return;
    }
  }
}

async function checkSite(site: SiteCheck, browser: BotBrowser): Promise<{ passed: number; problem?: SiteProblem }> {
  let passed = 0;
  try {
    await browser.open(site.url);
  } catch {
    return { passed, problem: 'open_failed' };
  }
  passed += 1;
  for (const step of site.steps) {
    try {
      await runStep(browser, step);
    } catch (error) {
      return { passed, problem: error instanceof StepFailed ? error.problem : 'open_failed' };
    }
    passed += 1;
  }
  return { passed };
}

/** Runs every site, one at a time, each with its own browser and time limit. */
export async function runSiteChecks(options: RunSiteChecksOptions): Promise<SiteReport> {
  const now = options.now ?? (() => new Date());
  const limit = options.timeoutMs ?? SITE_TIMEOUT_MS;
  const startedAt = now().toISOString();
  const results: SiteResult[] = [];
  for (const site of options.sites) {
    const began = now().getTime();
    const browser = options.browser();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<{ passed: number; problem: SiteProblem }>((resolve) => {
      timer = setTimeout(() => resolve({ passed: -1, problem: 'timeout' }), limit);
    });
    const outcome = await Promise.race([checkSite(site, browser), timedOut]);
    clearTimeout(timer);
    await browser.stop().catch(() => undefined);
    const steps = site.steps.length + 1;
    const problem = outcome.problem;
    results.push({
      name: site.name,
      ok: problem === undefined,
      passed: outcome.passed < 0 ? 0 : outcome.passed,
      steps,
      ...(problem !== undefined && { problem }),
      handBack: problem !== undefined && HAND_BACKS.has(problem),
      ms: Math.max(0, now().getTime() - began),
    });
  }
  return {
    version: options.version,
    startedAt,
    finishedAt: now().toISOString(),
    results,
    handBacks: results.filter((r) => r.handBack).length,
  };
}

export interface SiteComparison {
  /** Sites that passed last time and fail now. */
  readonly regressions: readonly SiteResult[];
  /** Sites that failed last time and pass now. */
  readonly fixed: readonly string[];
  /** Hand-backs now minus last time; null with nothing to compare with. */
  readonly handBackChange: number | null;
}

/** The previous report as read from disk: anything that is not a report counts as none. */
export function readReport(raw: unknown): SiteReport | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as Partial<SiteReport>;
  if (typeof r.version !== 'string' || !Array.isArray(r.results) || typeof r.handBacks !== 'number') return null;
  const results = r.results.filter(
    (x): x is SiteResult => x !== null && typeof x === 'object' && typeof (x as SiteResult).name === 'string' && typeof (x as SiteResult).ok === 'boolean',
  );
  return { ...(r as SiteReport), results };
}

export function compareReports(previous: SiteReport | null, current: SiteReport): SiteComparison {
  if (previous === null) return { regressions: [], fixed: [], handBackChange: null };
  const before = new Map(previous.results.map((r) => [r.name, r.ok]));
  return {
    regressions: current.results.filter((r) => !r.ok && before.get(r.name) === true),
    fixed: current.results.filter((r) => r.ok && before.get(r.name) === false).map((r) => r.name),
    handBackChange: current.handBacks - previous.handBacks,
  };
}

const PROBLEM_WORDS: Readonly<Record<SiteProblem, string>> = {
  open_failed: 'the page did not open',
  missing_text: 'the page opened without the words it should have',
  blocked: 'the page read like a human check or an automation block',
  not_refused: 'a password field was NOT refused to the bot',
  refused: 'a plain field was refused to the bot',
  type_failed: 'typing into a plain field failed',
  click_failed: 'the click found nothing to click',
  wrong_landing: 'the click landed on another site',
  timeout: 'the site took longer than the time limit',
};

const line = (r: SiteResult): string =>
  r.ok
    ? `| ${r.name} | pass | ${String(r.passed)}/${String(r.steps)} | ${String(r.ms)} ms |`
    : `| ${r.name} | FAIL: ${PROBLEM_WORDS[r.problem ?? 'open_failed']} | ${String(r.passed)}/${String(r.steps)} | ${String(r.ms)} ms |`;

/** The run as a Markdown summary: every site, then what changed since the last run. */
export function reportMarkdown(report: SiteReport, comparison: SiteComparison): string {
  const passed = report.results.filter((r) => r.ok).length;
  const change =
    comparison.handBackChange === null
      ? 'no earlier run to compare with'
      : comparison.handBackChange === 0
        ? 'the same as the last run'
        : comparison.handBackChange < 0
          ? `${String(-comparison.handBackChange)} fewer than the last run`
          : `${String(comparison.handBackChange)} more than the last run`;
  return [
    `## Nightly browser check (${report.version})`,
    '',
    `${String(passed)} of ${String(report.results.length)} sites passed. Hand-backs: ${String(report.handBacks)} (${change}).`,
    '',
    '| Site | Result | Steps | Time |',
    '|---|---|---|---|',
    ...report.results.map(line),
    ...(comparison.regressions.length > 0 ? ['', `Regressions since the last run: ${comparison.regressions.map((r) => r.name).join(', ')}.`] : []),
    ...(comparison.fixed.length > 0 ? ['', `Fixed since the last run: ${comparison.fixed.join(', ')}.`] : []),
    '',
  ].join('\n');
}

/**
 * The text of the issue a run files: only when a guard failed (always) or a site that passed last
 * time fails now. Null when there is nothing to file.
 */
export function regressionIssue(report: SiteReport, comparison: SiteComparison): { title: string; body: string } | null {
  const guard = report.results.filter((r) => r.problem === 'not_refused');
  const regressed = comparison.regressions.filter((r) => r.problem !== 'not_refused');
  if (guard.length === 0 && regressed.length === 0) return null;
  const names = [...guard, ...regressed].map((r) => r.name);
  return {
    title: `Nightly browser check: ${guard.length > 0 ? 'a password field reached the bot' : 'regression'} on ${names.join(', ')}`,
    body: reportMarkdown(report, comparison),
  };
}
