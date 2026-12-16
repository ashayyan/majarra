import { fetchPublicPage, pageText, SiteCheckError, type SiteFetchOptions, type SitePage } from '../jobs/site-check.js';
import { sizeWords } from './attachment-store.js';

/**
 * Composer audit: an address the person attaches to a message. Main reads it here, never the bot:
 * only an https page on the public internet (checked at every redirect, like the site check), at
 * most PAGE_BYTES_MAX, and only text (html as its words). A GitHub repository address is read
 * through GitHub's public API as its file list and README; nothing is cloned or run. What comes
 * back is outside text: the store quotes it under a note that it is data, not instructions.
 */

export const PAGE_BYTES_MAX = 2 * 1024 * 1024;
/** Repository entries listed by name. */
export const REPO_LIST_MAX = 400;

export type AttachUrlRead =
  | { readonly ok: true; readonly kind: 'page' | 'repo'; readonly name: string; readonly text: string }
  | { readonly ok: false; readonly reason: 'not_public' | 'unreachable' | 'not_text' };

export type AttachUrlOptions = Pick<SiteFetchOptions, 'lookup' | 'fetch' | 'signal'>;

const NAME_PART = /^[A-Za-z0-9_.-]{1,100}$/;
const NOT_OWNERS = new Set(['settings', 'orgs', 'topics', 'explore', 'marketplace', 'features', 'about', 'login', 'notifications', 'pulls', 'issues', 'sponsors', 'apps', 'new']);

/** The owner and repository a github.com address names, or null for any other address. */
export function githubRepoOf(url: URL): { owner: string; repo: string } | null {
  if (url.protocol !== 'https:' || (url.hostname !== 'github.com' && url.hostname !== 'www.github.com')) return null;
  const [owner, rawRepo] = url.pathname.split('/').filter((p) => p !== '');
  const repo = rawRepo?.replace(/\.git$/, '');
  if (!owner || !repo || !NAME_PART.test(owner) || !NAME_PART.test(repo) || NOT_OWNERS.has(owner.toLowerCase())) return null;
  return { owner, repo };
}

const isTextType = (type: string): boolean =>
  type.startsWith('text/') || /^application\/(json|xml|xhtml\+xml|javascript|x-yaml|yaml|[\w.+-]+\+(json|xml))\b/.test(type);

const failed = (error: unknown): AttachUrlRead => {
  // An address that is not https on the public internet is the person's to fix; anything else is the site's.
  if (error instanceof SiteCheckError && /https|user name|private|public|not an address/.test(error.message)) return { ok: false, reason: 'not_public' };
  return { ok: false, reason: 'unreachable' };
};

async function get(url: string, options: AttachUrlOptions, accept?: string): Promise<SitePage> {
  return fetchPublicPage(url, { ...options, maxBytes: PAGE_BYTES_MAX, userAgent: 'Majarra', ...(accept && { accept }) });
}

async function readRepo(owner: string, repo: string, options: AttachUrlOptions): Promise<AttachUrlRead> {
  const api = `https://api.github.com/repos/${owner}/${repo}`;
  const json = 'application/vnd.github+json';
  const info = await get(api, options, json);
  if (info.status !== 200) return { ok: false, reason: 'unreachable' };
  const about = JSON.parse(info.text) as { full_name?: unknown; default_branch?: unknown; description?: unknown };
  const branch = typeof about.default_branch === 'string' && /^[\w./-]{1,200}$/.test(about.default_branch) ? about.default_branch : 'HEAD';
  const full = typeof about.full_name === 'string' ? about.full_name : `${owner}/${repo}`;
  const lines = [`Repository: ${full} (branch ${branch})`];
  if (typeof about.description === 'string' && about.description.trim() !== '') lines.push(`Description: ${about.description.trim()}`);
  const tree = await get(`${api}/git/trees/${encodeURIComponent(branch)}?recursive=1`, options, json);
  if (tree.status === 200) {
    const body = JSON.parse(tree.text) as { tree?: unknown; truncated?: unknown };
    const blobs = (Array.isArray(body.tree) ? body.tree : []).flatMap((e: unknown) => {
      const entry = (typeof e === 'object' && e !== null ? e : {}) as { path?: unknown; type?: unknown; size?: unknown };
      return entry.type === 'blob' && typeof entry.path === 'string' ? [{ path: entry.path, size: typeof entry.size === 'number' ? entry.size : 0 }] : [];
    });
    lines.push(`Files (${blobs.length}${body.truncated === true ? '+' : ''}):`);
    for (const b of blobs.slice(0, REPO_LIST_MAX)) lines.push(`- ${b.path} (${sizeWords(b.size)})`);
    if (blobs.length > REPO_LIST_MAX) lines.push(`- …and ${blobs.length - REPO_LIST_MAX} more`);
  }
  const readme = await get(`${api}/readme`, options, json);
  if (readme.status === 200) {
    const body = JSON.parse(readme.text) as { content?: unknown; encoding?: unknown };
    if (body.encoding === 'base64' && typeof body.content === 'string') {
      lines.push('', 'README:', Buffer.from(body.content, 'base64').toString('utf8').trim());
    }
  }
  return { ok: true, kind: 'repo', name: `github.com/${owner}/${repo}`, text: lines.join('\n') };
}

/** Read an address the person attached, as text, or say why it cannot be. */
export async function readAttachUrl(raw: string, options: AttachUrlOptions = {}): Promise<AttachUrlRead> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'not_public' };
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return { ok: false, reason: 'not_public' };
  try {
    const repo = githubRepoOf(url);
    if (repo) return await readRepo(repo.owner, repo.repo, options);
    const page = await get(url.href, options);
    if (page.status !== 200) return { ok: false, reason: 'unreachable' };
    const type = page.contentType ?? '';
    const html = type.includes('html');
    if (!html && !isTextType(type)) return { ok: false, reason: 'not_text' };
    const words = html ? pageText(page.text).replace(/\s+/g, ' ').trim() : page.text.trim();
    const name = `${url.host}${url.pathname.replace(/\/+$/, '')}`;
    return { ok: true, kind: 'page', name, text: `Address: ${url.href}\n\n${words}` };
  } catch (error) {
    return failed(error);
  }
}
