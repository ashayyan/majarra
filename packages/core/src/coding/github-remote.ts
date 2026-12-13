import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GITHUB_PULL_URL_PATTERN } from '@majarra/shared';

/**
 * P7-B4: sending a chat's branch to GitHub. Only a remote on github.com counts (https or ssh form);
 * the branch always goes up over https with the person's GitHub sign-in (the GitHub connector's
 * token, P6-B3). That token reaches git only through the environment of the one command that needs
 * it, as git config given by GIT_CONFIG_COUNT: never an argument, a remote address, a config file
 * or a log. GitHub's own words never reach the screen: each failure becomes a plain problem code.
 */

export interface GithubRepoRef {
  readonly owner: string;
  readonly repo: string;
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

function ref(owner: string, repoWithGit: string): GithubRepoRef | null {
  const repo = repoWithGit.endsWith('.git') ? repoWithGit.slice(0, -4) : repoWithGit;
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === '.' || repo === '..') return null;
  return { owner, repo };
}

/** owner and repo of a github.com remote address, or null for any other host or form. */
export function parseGithubRemote(url: string): GithubRepoRef | null {
  const scp = /^[A-Za-z0-9._-]+@github\.com:([^/]+)\/([^/]+?)\/?$/i.exec(url);
  if (scp) return ref(scp[1] as string, scp[2] as string);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'ssh:') return null;
  if (parsed.hostname.toLowerCase() !== 'github.com') return null;
  if (parsed.search !== '' || parsed.hash !== '') return null;
  const parts = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '').split('/');
  if (parts.length !== 2) return null;
  return ref(decodeURIComponent(parts[0] as string), decodeURIComponent(parts[1] as string));
}

/** The plain address shown to the person (no name, no token). */
export function githubRemoteUrl(r: GithubRepoRef): string {
  return `https://github.com/${r.owner}/${r.repo}`;
}

/** Where git pushes to: always https, whatever form the remote was written in. */
export function githubPushUrl(r: GithubRepoRef): string {
  return `${githubRemoteUrl(r)}.git`;
}

/**
 * The environment for one git command that talks to GitHub: the sign-in as an http header sent
 * only to https://github.com/, no credential helper, prompt or redirect, and no hooks (a hook would
 * see this environment). GIT_CONFIG_COUNT is git's own config-by-environment (git 2.31+).
 */
export function githubGitEnv(token: string): Record<string, string> {
  const header = `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  const config: [string, string][] = [
    ['http.https://github.com/.extraheader', header],
    ['credential.helper', ''],
    ['http.followRedirects', 'false'],
    ['core.askPass', ''],
    // A folder that does not exist: no hook runs with this environment.
    ['core.hooksPath', path.join(tmpdir(), `majarra-no-hooks-${randomUUID()}`)],
  ];
  const env: Record<string, string> = {
    GIT_CONFIG_COUNT: String(config.length),
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    GCM_INTERACTIVE: 'never',
    GIT_TRACE: '0',
    GIT_TRACE_CURL: '0',
    GIT_TRACE_PACKET: '0',
    GIT_CURL_VERBOSE: '0',
  };
  config.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

export type GithubRemoteProblem = 'rejected' | 'auth' | 'forbidden' | 'offline' | 'failed';

/** A failed push or ls-remote, from git's own (English, LC_ALL=C) output, as a plain problem. */
export function classifyRemoteFailure(stdout: string, stderr: string): GithubRemoteProblem {
  const text = `${stdout}\n${stderr}`;
  if (/\[remote rejected\]|GH006|protected branch|pre-receive hook declined/i.test(text)) return 'forbidden';
  if (/\[rejected\]|non-fast-forward|fetch first|stale info/i.test(text)) return 'rejected';
  if (/could not read (Username|Password)|Authentication failed|returned error: 401|terminal prompts disabled|Invalid username or (password|token)/i.test(text)) {
    return 'auth';
  }
  if (/returned error: 40[34]|Permission to \S+ denied|Repository not found|not found/i.test(text)) return 'forbidden';
  if (/Could not resolve host|Failed to connect|Connection (timed out|refused|reset)|Operation timed out|unable to access|SSL|TLS|proxy/i.test(text)) {
    return 'offline';
  }
  return 'failed';
}

export type PullRequestResult =
  | { readonly ok: true; readonly number: number; readonly url: string }
  | { readonly ok: false; readonly problem: 'auth' | 'forbidden' | 'pr_exists' | 'offline' | 'failed' };

export interface OpenPullRequestOptions extends GithubRepoRef {
  readonly token: string;
  /** The chat's branch on GitHub. */
  readonly head: string;
  /** The branch it goes into: the repository's default branch. */
  readonly base: string;
  readonly title: string;
  readonly body: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
}

const GITHUB_API = 'https://api.github.com';

/** GitHub's REST call that opens a pull request. Only on the person's yes on its card. */
export async function openGithubPullRequest(options: OpenPullRequestOptions): Promise<PullRequestResult> {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const url = `${GITHUB_API}/repos/${encodeURIComponent(options.owner)}/${encodeURIComponent(options.repo)}/pulls`;
  let response: Response;
  try {
    response = await doFetch(url, {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${options.token}`,
        'content-type': 'application/json',
        'user-agent': 'Majarra',
        'x-github-api-version': '2022-11-28',
      },
      body: JSON.stringify({ title: options.title, body: options.body, head: options.head, base: options.base }),
      redirect: 'error',
      signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
    });
  } catch {
    return { ok: false, problem: 'offline' };
  }
  const data: unknown = await response.json().catch(() => null);
  if (response.status === 201) {
    const d = (data ?? {}) as { number?: unknown; html_url?: unknown };
    if (typeof d.number === 'number' && Number.isInteger(d.number) && d.number > 0 && typeof d.html_url === 'string' && GITHUB_PULL_URL_PATTERN.test(d.html_url)) {
      return { ok: true, number: d.number, url: d.html_url };
    }
    return { ok: false, problem: 'failed' };
  }
  if (response.status === 401) return { ok: false, problem: 'auth' };
  if (response.status === 403 || response.status === 404) return { ok: false, problem: 'forbidden' };
  if (response.status === 422) {
    const errors = (data as { errors?: unknown } | null)?.errors;
    const exists = Array.isArray(errors) && errors.some((e) => typeof (e as { message?: unknown })?.message === 'string' && /already exists/i.test((e as { message: string }).message));
    return { ok: false, problem: exists ? 'pr_exists' : 'failed' };
  }
  return { ok: false, problem: 'failed' };
}
