/**
 * P7-B4: what a chat's branch may be sent to (a github.com remote only), the git environment that
 * carries the GitHub sign-in for one command (never an argument, a remote address or a file), and
 * GitHub's pull request call (the token only in its Authorization header, GitHub's words never
 * passed on).
 */
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { githubGitEnv, githubRemoteUrl, openGithubPullRequest, parseGithubRemote } from '../../src/coding/github-remote.js';

const TOKEN = 'gho_TestTokenForPushOnly0123456789';

describe('parseGithubRemote', () => {
  it.each([
    ['https://github.com/acme/widgets.git', 'acme', 'widgets'],
    ['https://github.com/acme/widgets', 'acme', 'widgets'],
    ['https://github.com/acme/widgets/', 'acme', 'widgets'],
    ['https://GitHub.com/acme/my.repo.git', 'acme', 'my.repo'],
    ['git@github.com:acme/widgets.git', 'acme', 'widgets'],
    ['ssh://git@github.com/acme/widgets.git', 'acme', 'widgets'],
    ['ssh://git@github.com:22/acme/widgets', 'acme', 'widgets'],
    // A name and token in the address are never kept, only owner and repo.
    ['https://someone:secret@github.com/acme/widgets.git', 'acme', 'widgets'],
  ])('reads %s', (url, owner, repo) => {
    expect(parseGithubRemote(url)).toEqual({ owner, repo });
  });

  it.each([
    'https://gitlab.com/acme/widgets.git',
    'https://github.com.evil.example/acme/widgets.git',
    'https://evil.example/github.com/acme/widgets.git',
    'git@gitlab.com:acme/widgets.git',
    'http://github.com/acme/widgets.git',
    'https://github.com/acme',
    'https://github.com/acme/widgets/extra',
    'https://github.com/acme/..',
    '/home/me/remote.git',
    'file:///home/me/remote.git',
    '',
  ])('refuses %s', (url) => {
    expect(parseGithubRemote(url)).toBeNull();
  });

  it('gives back a plain address', () => {
    expect(githubRemoteUrl({ owner: 'acme', repo: 'widgets' })).toBe('https://github.com/acme/widgets');
  });
});

describe('githubGitEnv', () => {
  it('carries the sign-in for github.com only, through git’s environment config', () => {
    const env = githubGitEnv(TOKEN);
    const count = Number(env.GIT_CONFIG_COUNT);
    const pairs = new Map<string, string>();
    for (let i = 0; i < count; i += 1) pairs.set(env[`GIT_CONFIG_KEY_${i}`] as string, env[`GIT_CONFIG_VALUE_${i}`] as string);
    const header = `Authorization: Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`;
    expect(pairs.get('http.https://github.com/.extraheader')).toBe(header);
    // The person's own helpers and prompts are not asked, and no redirect carries the header away.
    expect(pairs.get('credential.helper')).toBe('');
    expect(pairs.get('http.followRedirects')).toBe('false');
    expect(pairs.has('core.hooksPath')).toBe(true);
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(env.GIT_ASKPASS).toBe('');
    // The token is in that one value and nowhere else.
    const elsewhere = Object.entries(env).filter(([, v]) => v !== header);
    for (const [k, v] of elsewhere) {
      expect(k).not.toContain(TOKEN);
      expect(v).not.toContain(TOKEN);
    }
  });
});

describe('githubGitEnv with real git', () => {
  const urlmatch = (url: string): string => {
    try {
      return execFileSync('git', ['config', '--get-urlmatch', 'http.extraheader', url], {
        encoding: 'utf8',
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', ...githubGitEnv(TOKEN) },
      }).trim();
    } catch {
      return '';
    }
  };

  it('git sends the header to github.com and to no other host', () => {
    expect(urlmatch('https://github.com/acme/widgets.git')).toBe(`Authorization: Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString('base64')}`);
    expect(urlmatch('https://evil.example/acme/widgets.git')).toBe('');
    expect(urlmatch('https://github.com.evil.example/acme/widgets.git')).toBe('');
  });
});

describe('openGithubPullRequest', () => {
  type Call = { url: string; init: RequestInit };
  const fakeFetch = (status: number, body: unknown, calls: Call[] = []) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
  const base = { token: TOKEN, owner: 'acme', repo: 'widgets', head: 'majarra/abcd1234', base: 'main', title: 'Fix it', body: 'Why' };

  it('posts to GitHub’s API with the token in the Authorization header only', async () => {
    const calls: Call[] = [];
    const answer = await openGithubPullRequest({
      ...base,
      fetch: fakeFetch(201, { number: 7, html_url: 'https://github.com/acme/widgets/pull/7' }, calls),
    });
    expect(answer).toEqual({ ok: true, number: 7, url: 'https://github.com/acme/widgets/pull/7' });
    expect(calls).toHaveLength(1);
    const call = calls[0] as Call;
    expect(call.url).toBe('https://api.github.com/repos/acme/widgets/pulls');
    expect(call.init.method).toBe('POST');
    expect(call.init.redirect).toBe('error');
    expect((call.init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(call.init.body))).toEqual({ title: 'Fix it', body: 'Why', head: 'majarra/abcd1234', base: 'main' });
    expect(call.url).not.toContain(TOKEN);
    expect(String(call.init.body)).not.toContain(TOKEN);
  });

  it.each([
    [401, {}, 'auth'],
    [403, {}, 'forbidden'],
    [404, {}, 'forbidden'],
    [422, { message: 'Validation Failed', errors: [{ message: 'A pull request already exists for acme:majarra/abcd1234.' }] }, 'pr_exists'],
    [422, { message: 'Validation Failed', errors: [{ message: 'No commits between main and majarra/abcd1234' }] }, 'failed'],
    [500, {}, 'failed'],
    // An answer that does not point at github.com is not passed on.
    [201, { number: 7, html_url: 'https://evil.example/acme/widgets/pull/7' }, 'failed'],
  ])('answers %i as a plain problem', async (status, body, problem) => {
    expect(await openGithubPullRequest({ ...base, fetch: fakeFetch(status, body) })).toEqual({ ok: false, problem });
  });

  it('says offline when GitHub cannot be reached', async () => {
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    expect(await openGithubPullRequest({ ...base, fetch: down })).toEqual({ ok: false, problem: 'offline' });
  });
});
