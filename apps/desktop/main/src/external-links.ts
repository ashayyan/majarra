import type { MessageBoxOptions } from 'electron';

/**
 * Links in Majarra's own windows. Only main opens a page in the person's browser, and no Electron
 * window ever opens. The install and sign-in pages Majarra itself names open at once. Any other
 * address can come from a page, a file or a bot, so the person sees all of it and says yes first.
 */
const OWN_HOSTS: ReadonlySet<string> = new Set([
  // Claude Code install and sign-in docs.
  'docs.claude.com',
  'code.claude.com',
  // Codex CLI docs.
  'developers.openai.com',
]);
/** Longer than any page a person reads, so that the question still fits on a screen. */
const ADDRESS_MAX = 1000;

/** The address as it will open, and whether to ask first; null for one that never opens. */
export function externalLink(url: string): { readonly href: string; readonly ask: boolean } | null {
  let to: URL;
  try {
    to = new URL(url);
  } catch {
    return null;
  }
  if ((to.protocol !== 'https:' && to.protocol !== 'http:') || to.username !== '' || to.password !== '' || to.href.length > ADDRESS_MAX) return null;
  return { href: to.href, ask: to.protocol !== 'https:' || to.port !== '' || !OWN_HOSTS.has(to.hostname) };
}

/** The question before such a page opens. The address is main's own reading of it, never a bot's words for it. */
export const linkQuestion = (href: string): MessageBoxOptions => ({
  type: 'question',
  title: 'Majarra',
  message: 'Open this page in your browser?',
  detail: href,
  buttons: ['Open', 'Cancel'],
  defaultId: 0,
  cancelId: 1,
  noLink: true,
});

export interface ExternalLinks {
  /** The system's browser. */
  readonly open: (href: string) => Promise<void>;
  /** Shows the person the whole address; true when they want it opened. */
  readonly ask: (href: string) => Promise<boolean>;
}

/** For webContents.setWindowOpenHandler. One question at a time: a second link while one waits does nothing. */
export function createWindowOpenHandler({ open, ask }: ExternalLinks): (details: { url: string }) => { action: 'deny' } {
  let asking = false;
  const follow = async (url: string): Promise<void> => {
    const link = externalLink(url);
    if (link === null || (link.ask && asking)) return;
    if (link.ask) {
      asking = true;
      const yes = await ask(link.href).finally(() => (asking = false));
      if (!yes) return;
    }
    await open(link.href);
  };
  return ({ url }) => {
    void follow(url).catch(() => undefined);
    return { action: 'deny' };
  };
}
