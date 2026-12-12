import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { DOCUMENT_BYTES_MAX, documentFormatOf, type Evidence } from '@majarra/shared';
import { documentHolds, inspectDocument } from '../documents/inspect.js';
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
  /**
   * P12-D1: a mail or queue check that has not seen its item yet. Not a failure: the runner keeps
   * looking until the step's time runs out.
   */
  readonly wait?: true;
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
  /** P12-D1: when the step started waiting (ISO time); a mail or queue item must come after it. */
  readonly since?: string;
}

/**
 * P12-D1: looks in the person's connected mail for a message after `since`. It answers only
 * whether one matched: the mail's own words never reach the bot or the job view.
 */
export type MailWatch = (
  query: { readonly from?: string; readonly subject?: string; readonly since: string },
  signal: AbortSignal,
) => Promise<boolean>;

/** P12-D1: the app's named queues; counts what arrived on one after `since`. */
export interface QueueWatch {
  names(): readonly string[];
  arrivals(name: string, since: string): number;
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
  /** P12-D1: mail checks; without it a mail step cannot be checked. */
  readonly mail?: MailWatch;
  /** P12-D1: whether mail can be read now (a mail app is connected). Default: `mail` is set. */
  readonly mailReady?: () => boolean;
  readonly mailTimeoutMs?: number;
  /** P12-D1: queue checks; without it a queue step cannot be checked. */
  readonly queues?: QueueWatch;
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

  /** P12-D1: a plan may wait for mail only when mail can be read. */
  hasMail(): boolean {
    if (this.#options.mail === undefined) return false;
    try {
      return this.#options.mailReady?.() ?? true;
    } catch {
      return false;
    }
  }

  /** P12-D1: the queues a plan may wait on. */
  queueNames(): string[] {
    return [...(this.#options.queues?.names() ?? [])].sort();
  }

  async check(evidence: Evidence, options: { readonly signal?: AbortSignal; readonly context?: CheckContext } = {}): Promise<EvidenceResult> {
    try {
      if (evidence.kind === 'file') return await this.#file(evidence.path);
      if (evidence.kind === 'url') return await this.#url(evidence.url);
      if (evidence.kind === 'site') return await this.#site(evidence.url, evidence.contains, options.signal);
      if (evidence.kind === 'mail') return await this.#mail(evidence, options.context?.since, options.signal);
      if (evidence.kind === 'queue') return this.#queue(evidence.queue, options.context?.since);
      if (evidence.kind === 'document') return await this.#document(evidence.path, evidence.contains);
      const named = this.#options.checks?.[evidence.name];
      if (!named) return { ok: false, detail: `no check named "${evidence.name}" is set up` };
      const result = await named(options.signal, options.context);
      return { ok: result.ok, detail: short(result.detail), ...(result.approval && { approval: result.approval }) };
    } catch (error) {
      return { ok: false, detail: short(`the check failed: ${error instanceof Error ? error.message : String(error)}`) };
    }
  }

  /** A path in the workspace, or the words for why not. */
  #inWorkspace(file: string): { full: string } | { detail: string } {
    const [base] = this.#options.workspaceDirs;
    if (base === undefined) return { detail: 'no workspace folder to look in' };
    const full = path.resolve(base, file);
    const inside = this.#options.workspaceDirs.some((dir) => {
      const rel = path.relative(path.resolve(dir), full);
      return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
    });
    return inside ? { full } : { detail: `${file} is outside the workspace` };
  }

  /** P12-O1: a Word, PowerPoint or PDF file that opens as one, holding `contains` when given. */
  async #document(file: string, contains: string | undefined): Promise<EvidenceResult> {
    const where = this.#inWorkspace(file);
    if ('detail' in where) return { ok: false, detail: where.detail };
    const format = documentFormatOf(file);
    if (format === null) return { ok: false, detail: `${file} is not a .docx, .pptx or .pdf file` };
    const info = await stat(where.full).catch(() => null);
    if (!info) return { ok: false, detail: `${file} does not exist` };
    if (!info.isFile() || info.size === 0) return { ok: false, detail: `${file} is empty or not a file` };
    if (info.size > DOCUMENT_BYTES_MAX) return { ok: false, detail: `${file} is too large to check` };
    const check = inspectDocument(await readFile(where.full), format);
    if (!check.ok) return { ok: false, detail: short(`${file} does not open: ${check.detail}`) };
    if (contains !== undefined && !documentHolds(check.text, contains)) return { ok: false, detail: short(`${file} opens but does not say "${contains}"`) };
    return { ok: true, detail: short(`${file} opens as a ${format} file${contains !== undefined ? ` and says "${contains}"` : ''}`) };
  }

  async #file(file: string): Promise<EvidenceResult> {
    const where = this.#inWorkspace(file);
    if ('detail' in where) return { ok: false, detail: where.detail };
    const full = where.full;
    const info = await stat(full).catch(() => null);
    if (!info) return { ok: false, detail: `${file} does not exist` };
    if (!info.isFile()) return { ok: false, detail: `${file} is not a file` };
    if (info.size === 0) return { ok: false, detail: `${file} is empty` };
    return { ok: true, detail: `${file} exists (${info.size} bytes)` };
  }

  async #mail(
    e: { readonly from?: string | undefined; readonly subject?: string | undefined },
    since: string | undefined,
    outer: AbortSignal | undefined,
  ): Promise<EvidenceResult> {
    const watch = this.#options.mail;
    if (!watch) return { ok: false, detail: 'no connected mail to look in' };
    const what = mailWhat(e);
    if (since === undefined) return { ok: false, detail: `nothing to wait from for ${what}` };
    const signal = AbortSignal.any([AbortSignal.timeout(this.#options.mailTimeoutMs ?? 30_000), ...(outer ? [outer] : [])]);
    let found: boolean;
    try {
      found = await watch({ ...(e.from !== undefined && { from: e.from }), ...(e.subject !== undefined && { subject: e.subject }), since }, signal);
    } catch {
      // A mail look that failed is not a no: the runner looks again on the next round.
      return { ok: false, wait: true, detail: short(`could not look for ${what} just now`) };
    }
    return found ? { ok: true, detail: short(`${what} arrived`) } : { ok: false, wait: true, detail: short(`${what} has not arrived yet`) };
  }

  #queue(name: string, since: string | undefined): EvidenceResult {
    const queues = this.#options.queues;
    if (!queues?.names().includes(name)) return { ok: false, detail: `no queue named "${name}" is set up` };
    if (since === undefined) return { ok: false, detail: `nothing to wait from for the "${name}" queue` };
    const n = queues.arrivals(name, since);
    return n > 0
      ? { ok: true, detail: `${n === 1 ? 'an item' : `${n} items`} arrived on the "${name}" queue` }
      : { ok: false, wait: true, detail: `nothing has arrived on the "${name}" queue yet` };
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

/** P12-D1: a mail wait in words, from the plan's own terms (never from a mail's text). */
export function mailWhat(e: { readonly from?: string | undefined; readonly subject?: string | undefined }): string {
  const from = e.from !== undefined ? ` from ${e.from}` : '';
  const subject = e.subject !== undefined ? ` with "${e.subject}" in its subject` : '';
  return `a mail${from}${subject}`;
}
