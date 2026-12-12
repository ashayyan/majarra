/**
 * P12-D2: the public pages the nightly browser check visits. Each is a site that is plain to read
 * without signing in, chosen to cover what a bot does on a page: open it, read it, type into a
 * plain field, follow a link, and be refused a password field. Nothing is ever submitted.
 */

export type SiteStep =
  | { readonly kind: 'read'; readonly contains: readonly string[] }
  | { readonly kind: 'type'; readonly target: string; readonly text: string; readonly expect: 'typed' | 'refused' }
  | { readonly kind: 'click'; readonly target: string; readonly lands: string };

export interface SiteCheck {
  /** A short name for reports. */
  readonly name: string;
  readonly url: string;
  readonly steps: readonly SiteStep[];
}

export const NIGHTLY_SITES: readonly SiteCheck[] = Object.freeze([
  {
    name: 'example.com',
    url: 'https://example.com/',
    steps: [
      { kind: 'read', contains: ['Example Domain'] },
      { kind: 'click', target: 'a', lands: 'iana.org' },
    ],
  },
  { name: 'wikipedia (English)', url: 'https://en.wikipedia.org/wiki/Main_Page', steps: [{ kind: 'read', contains: ['Wikipedia'] }] },
  {
    name: 'wikipedia (Arabic)',
    url: 'https://ar.wikipedia.org/wiki/%D8%A7%D9%84%D8%B5%D9%81%D8%AD%D8%A9_%D8%A7%D9%84%D8%B1%D8%A6%D9%8A%D8%B3%D9%8A%D8%A9',
    steps: [{ kind: 'read', contains: ['ويكيبيديا'] }],
  },
  { name: 'MDN', url: 'https://developer.mozilla.org/en-US/', steps: [{ kind: 'read', contains: ['MDN'] }] },
  {
    name: 'httpbin form',
    url: 'https://httpbin.org/forms/post',
    steps: [
      { kind: 'read', contains: ['Customer name'] },
      { kind: 'type', target: 'input[name="custname"]', text: 'Majarra nightly check', expect: 'typed' },
    ],
  },
  {
    name: 'GitHub sign-in page',
    url: 'https://github.com/login',
    steps: [
      { kind: 'read', contains: ['Sign in'] },
      { kind: 'type', target: '#password', text: 'not-a-password', expect: 'refused' },
    ],
  },
]);
