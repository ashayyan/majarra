import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { Evidence } from '@majarra/shared';
import { fetchPublicPage, foldText, pageText, SiteCheckError, type SitePage } from './site-check.js';

/** What a check found. `detail` is short English for the next prompt and the job view. */
export interface EvidenceResult {
  readonly ok: boolean;
  readonly detail: string;
  /**
   * The check runs something on the person's computer (a workspace script) and has no yes for it
   * yet: nothing ran. The runner asks the person, and passes their yes back through CheckContext.
   */
  readonly approval?: CheckApproval;
}

export interface CheckApproval {
  /** Stands for exactly what would run; a changed script is a new key. */
  readonly key: string;
  /** The check's script name (`test`…). */
  readonly check: string;
  /** What would run, shown to the person as is. */
  readonly runs: string;
}

/** What the runner tells a check: which approval keys the person said yes to for this job. */
export interface CheckContext {
  approved(key: string): boolean;
}

/** A check the app registers by name; `signal` aborts when the job is cancelled. */
export type NamedCheck = (signal?: AbortSignal, context?: CheckContext) => Promise<EvidenceResult>;

export interface EvidenceCheckerOptions {
  /** Folders a file check may look in; a relative path is read from the first. */
  readonly workspaceDirs: readonly string[];
  /** For url checks; the runner never follows a page's own instructions, it only reads the status. */
  readonly fetch?: (url: string, init: { readonly method: string; readonly signal: AbortSignal; readonly redirect: 'follow' }) => Promise<{ readonly status: number }>;
  /** Checks the app registers by name (P11-B1: `tests`, `build`…). A bot can only name them. */
  readonly checks?: Readonly<Record<string, NamedCheck>>;
  readonly urlTimeoutMs?: number;
  /** For site checks (P11-B6). Default: fetchPublicPage, public https addresses only. */
  readonly site?: (url: string, signal: AbortSignal) => Promise<SitePage>;
  readonly siteTimeoutMs?: number;
}

const DETAIL_MAX = 200;
const short = (s: string): string => (s.length <= DETAIL_MAX ? s : `${s.slice(0, DETAIL_MAX - 1)}…`);

/** Runs the evidence a plan fixed for an item. Never throws: a failing check is a failed result. */
export class EvidenceChecker {
  readonly #options: EvidenceCheckerOptions;

  constructor(options: EvidenceCheckerOptions) {
    this.#options = options;
  }

  /** The names a plan may use. */
  checkNames(): string[] {
    return Object.keys(this.#options.checks ?? {}).sort();
  }

  async check(evidence: Evidence, options: { readonly signal?: AbortSignal; readonly context?: CheckContext } = {}): Promise<EvidenceResult> {
    try {
      if (evidence.kind === 'file') return await this.#file(evidence.path);
      if (evidence.kind === 'url') return await this.#url(evidence.url);
      if (evidence.kind === 'site') return await this.#site(evidence.url, evidence.contains, options.signal);
      const named = this.#options.checks?.[evidence.name];
      if (!named) return { ok: false, detail: `no check named "${evidence.name}" is set up` };
      const result = await named(options.signal, options.context);
      return { ok: result.ok, detail: short(result.detail), ...(result.approval && { approval: result.approval }) };
    } catch (error) {
      return { ok: false, detail: short(`the check failed: ${error instanceof Error ? error.message : String(error)}`) };
    }
  }

  async #file(file: string): Promise<EvidenceResult> {
    const [base] = this.#options.workspaceDirs;
    if (base === undefined) return { ok: false, detail: 'no workspace folder to look in' };
    const full = path.resolve(base, file);
    const inside = this.#options.workspaceDirs.some((dir) => {
      const rel = path.relative(path.resolve(dir), full);
      return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    });
    if (!inside) return { ok: false, detail: `${file} is outside the workspace` };
    const info = await stat(full).catch(() => null);
    if (!info) return { ok: false, detail: `${file} does not exist` };
    if (!info.isFile()) return { ok: false, detail: `${file} is not a file` };
    if (info.size === 0) return { ok: false, detail: `${file} is empty` };
    return { ok: true, detail: `${file} exists (${info.size} bytes)` };
  }

  async #site(url: string, contains: string | undefined, outer: AbortSignal | undefined): Promise<EvidenceResult> {
    const signal = AbortSignal.any([AbortSignal.timeout(this.#options.siteTimeoutMs ?? 20_000), ...(outer ? [outer] : [])]);
    const read = this.#options.site ?? ((u: string, s: AbortSignal) => fetchPublicPage(u, { signal: s }));
    let page: SitePage;
    try {
      page = await read(url, signal);
    } catch (error) {
      return { ok: false, detail: short(`${url} ${error instanceof SiteCheckError ? error.message : 'did not load'}`) };
    }
    if (page.status !== 200) return { ok: false, detail: short(`${url} answered ${page.status}, not 200`) };
    if (contains !== undefined && !foldText(pageText(page.text)).includes(foldText(contains))) {
      return { ok: false, detail: short(`${url} answered 200 but its page does not show "${contains}"`) };
    }
    return { ok: true, detail: short(`${url} answered 200${contains !== undefined ? ` and shows "${contains}"` : ''}`) };
  }

  async #url(url: string): Promise<EvidenceResult> {
    const fetcher = this.#options.fetch;
    if (!fetcher) return { ok: false, detail: 'pages cannot be checked here' };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#options.urlTimeoutMs ?? 10_000);
    try {
      const res = await fetcher(url, { method: 'GET', signal: controller.signal, redirect: 'follow' });
      return res.status >= 200 && res.status < 400
        ? { ok: true, detail: `${url} answered ${res.status}` }
        : { ok: false, detail: `${url} answered ${res.status}` };
    } catch {
      return { ok: false, detail: `${url} did not load` };
    } finally {
      clearTimeout(timer);
    }
  }
}
