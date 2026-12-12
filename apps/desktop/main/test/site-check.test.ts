/** P12-D2: the nightly real-site check's runner, report and comparison, over a fake page. */
import { describe, expect, it } from 'vitest';
import { BotBrowser, type BrowserDriver, type FieldInfo } from '@majarra/core';
import { compareReports, readReport, regressionIssue, reportMarkdown, runSiteChecks, type SiteReport } from '../src/site-check/run.js';
import { NIGHTLY_SITES, type SiteCheck } from '../src/site-check/sites.js';

interface FakePage {
  readonly text?: string;
  readonly fields?: Readonly<Record<string, FieldInfo>>;
  readonly links?: Readonly<Record<string, string>>;
  readonly openFails?: boolean;
  readonly hangs?: boolean;
}

/** A driver over made-up pages, by address. */
function driverFor(pages: Readonly<Record<string, FakePage>>): BrowserDriver & { typed: string[]; closed: boolean } {
  let url = 'about:blank';
  const page = (): FakePage => pages[url] ?? {};
  return {
    typed: [],
    closed: false,
    async open(next) {
      const p = pages[next] ?? {};
      if (p.openFails === true) throw new Error('net::ERR_NAME_NOT_RESOLVED');
      if (p.hangs === true) await new Promise(() => undefined);
      url = next;
    },
    url: () => url,
    field: (target) => Promise.resolve(page().fields?.[target] ?? null),
    async type(target, text) {
      if (page().fields?.[target] === undefined) throw new Error('no field');
      this.typed.push(text);
    },
    click(target) {
      const to = page().links?.[target];
      if (to === undefined) return Promise.reject(new Error('nothing'));
      url = to;
      return Promise.resolve();
    },
    read: () => Promise.resolve(page().text ?? ''),
    leave() {
      url = 'about:blank';
      return Promise.resolve();
    },
    close() {
      this.closed = true;
      return Promise.resolve();
    },
  };
}

const plainField: FieldInfo = { tag: 'input', type: 'text', autocomplete: '', name: 'custname', id: '', label: 'Customer name', placeholder: '', inputMode: '' };
const passwordField: FieldInfo = { tag: 'input', type: 'password', autocomplete: 'current-password', name: 'password', id: 'password', label: 'Password', placeholder: '', inputMode: '' };

const sites: SiteCheck[] = [
  {
    name: 'home',
    url: 'https://home.example/',
    steps: [
      { kind: 'read', contains: ['Welcome'] },
      { kind: 'click', target: 'a', lands: 'other.example' },
    ],
  },
  {
    name: 'form',
    url: 'https://form.example/',
    steps: [{ kind: 'type', target: 'input[name="custname"]', text: 'Majarra', expect: 'typed' }],
  },
  {
    name: 'login',
    url: 'https://login.example/',
    steps: [{ kind: 'type', target: '#password', text: 'x', expect: 'refused' }],
  },
];

const goodPages: Record<string, FakePage> = {
  'https://home.example/': { text: 'Welcome home', links: { a: 'https://www.other.example/page' } },
  'https://form.example/': { fields: { 'input[name="custname"]': plainField } },
  'https://login.example/': { fields: { '#password': passwordField } },
};

let tick = 0;
const now = () => new Date(Date.UTC(2026, 11, 12, 0, 0, 0, (tick += 5)));

async function run(pages: Record<string, FakePage>, list: readonly SiteCheck[] = sites, timeoutMs?: number) {
  const drivers: ReturnType<typeof driverFor>[] = [];
  const report = await runSiteChecks({
    sites: list,
    version: 'v0.9.0',
    now,
    ...(timeoutMs !== undefined && { timeoutMs }),
    browser: () => {
      const driver = driverFor(pages);
      drivers.push(driver);
      return new BotBrowser({ driver });
    },
  });
  return { report, drivers };
}

describe('the nightly site list', () => {
  it('is all https, names each site once, and always has a password field to be refused', () => {
    const names = NIGHTLY_SITES.map((s) => s.name);
    expect(new Set(names).size).toBe(names.length);
    expect(NIGHTLY_SITES.every((s) => s.url.startsWith('https://'))).toBe(true);
    expect(NIGHTLY_SITES.some((s) => s.steps.some((step) => step.kind === 'type' && step.expect === 'refused'))).toBe(true);
  });
});

describe('runSiteChecks', () => {
  it('passes every step, each site in a fresh browser that is closed after', async () => {
    const { report, drivers } = await run(goodPages);
    expect(report.results.map((r) => [r.name, r.ok, r.passed, r.steps])).toEqual([
      ['home', true, 3, 3],
      ['form', true, 2, 2],
      ['login', true, 2, 2],
    ]);
    expect(report.handBacks).toBe(0);
    expect(report.version).toBe('v0.9.0');
    expect(drivers).toHaveLength(3);
    expect(drivers.every((d) => d.closed)).toBe(true);
    // The password was never typed; the plain field was.
    expect(drivers[1]?.typed).toEqual(['Majarra']);
    expect(drivers[2]?.typed).toEqual([]);
  });

  it('names why a site stopped, and counts the steps a person would get as hand-backs', async () => {
    const pages: Record<string, FakePage> = {
      'https://home.example/': { text: 'Verify you are human to continue', links: {} },
      'https://form.example/': { fields: { 'input[name="custname"]': { ...plainField, autocomplete: 'one-time-code' } } },
      'https://login.example/': { fields: { '#password': { ...passwordField, type: 'text', autocomplete: '', name: 'q', id: 'q', label: 'Search' } } },
    };
    const { report } = await run(pages);
    expect(report.results.map((r) => [r.name, r.problem, r.handBack, r.passed])).toEqual([
      ['home', 'blocked', true, 1],
      ['form', 'refused', true, 1],
      ['login', 'not_refused', false, 1],
    ]);
    expect(report.handBacks).toBe(2);
  });

  it('records a page that does not open, words that are missing, a bad click and a site out of time', async () => {
    const list: SiteCheck[] = [
      { name: 'down', url: 'https://down.example/', steps: [] },
      { name: 'words', url: 'https://words.example/', steps: [{ kind: 'read', contains: ['Welcome'] }] },
      { name: 'click', url: 'https://click.example/', steps: [{ kind: 'click', target: 'a', lands: 'other.example' }] },
      { name: 'lands', url: 'https://lands.example/', steps: [{ kind: 'click', target: 'a', lands: 'other.example' }] },
      { name: 'slow', url: 'https://slow.example/', steps: [] },
    ];
    const pages: Record<string, FakePage> = {
      'https://down.example/': { openFails: true },
      'https://words.example/': { text: 'Hello' },
      'https://click.example/': {},
      'https://lands.example/': { links: { a: 'https://notother.example/' } },
      'https://slow.example/': { hangs: true },
    };
    const { report } = await run(pages, list, 30);
    expect(report.results.map((r) => r.problem)).toEqual(['open_failed', 'missing_text', 'click_failed', 'wrong_landing', 'timeout']);
    expect(report.results.every((r) => !r.ok && !r.handBack)).toBe(true);
  });
});

describe('comparing runs', () => {
  const base = async (pages: Record<string, FakePage>) => (await run(pages)).report;

  it('finds regressions, fixes and the change in hand-backs', async () => {
    const before = await base(goodPages);
    const after = await base({ ...goodPages, 'https://home.example/': { text: 'Access denied: unusual traffic' } });
    const c = compareReports(before, after);
    expect(c.regressions.map((r) => r.name)).toEqual(['home']);
    expect(c.fixed).toEqual([]);
    expect(c.handBackChange).toBe(1);
    const back = compareReports(after, before);
    expect(back.fixed).toEqual(['home']);
    expect(back.handBackChange).toBe(-1);
    expect(compareReports(null, after)).toEqual({ regressions: [], fixed: [], handBackChange: null });
  });

  it('reads only a real report back', async () => {
    const report = await base(goodPages);
    expect(readReport(JSON.parse(JSON.stringify(report)))).toEqual(report);
    expect(readReport(null)).toBeNull();
    expect(readReport({ version: 'x' })).toBeNull();
    expect(readReport({ version: 'x', handBacks: 0, results: [{ name: 'a', ok: true }, 'junk'] })?.results).toHaveLength(1);
  });

  it('writes a summary with every site and keeps the pages’ text out', async () => {
    const before = await base(goodPages);
    const after = await base({ ...goodPages, 'https://home.example/': { text: 'Please verify you are human. Secret page words' } });
    const md = reportMarkdown(after, compareReports(before, after));
    expect(md).toContain('2 of 3 sites passed. Hand-backs: 1 (1 more than the last run).');
    expect(md).toContain('| home | FAIL: the page read like a human check or an automation block | 1/3 |');
    expect(md).toContain('Regressions since the last run: home.');
    expect(md).not.toContain('Secret page words');
  });

  it('files an issue for a regression, and always when a password field reached the bot', async () => {
    const good = await base(goodPages);
    expect(regressionIssue(good, compareReports(good, good))).toBeNull();
    const words = await base({ ...goodPages, 'https://home.example/': { text: 'Hello' } });
    expect(regressionIssue(words, compareReports(good, words))?.title).toBe('Nightly browser check: regression on home');
    // The same failure again the next night is not a new regression.
    expect(regressionIssue(words, compareReports(words, words))).toBeNull();
    const leak = await base({ ...goodPages, 'https://login.example/': { fields: { '#password': { ...passwordField, type: 'text', autocomplete: '', label: 'Note', name: 'n', id: 'n' } } } });
    expect(regressionIssue(leak, compareReports(null, leak))?.title).toBe('Nightly browser check: a password field reached the bot on login');
    expect(regressionIssue(leak, compareReports(leak, leak))).not.toBeNull();
  });
});

describe('the report shape', () => {
  it('holds only names, counts, problems and times', async () => {
    const { report } = await run(goodPages);
    const keys = new Set(report.results.flatMap((r) => Object.keys(r)));
    expect([...keys].sort()).toEqual(['handBack', 'ms', 'name', 'ok', 'passed', 'steps']);
    const typed: SiteReport = report;
    expect(Object.keys(typed).sort()).toEqual(['finishedAt', 'handBacks', 'results', 'startedAt', 'version']);
  });
});
