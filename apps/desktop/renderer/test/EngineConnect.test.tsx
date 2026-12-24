import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ENGINE_DETECT_STATES as SHARED_STATES, engineDetectSchema } from '../../../../packages/shared/src/engine';
import { EngineConnect, type ConnectStatus } from '../src/engines/EngineConnect';
import { ENGINES, ENGINE_DETECT_STATES, stubDetect, type EngineDetectState } from '../src/engines/detect';
import en from '../src/i18n/en.json';

const claude = ENGINES.claude;

function renderConnect(
  status: ConnectStatus,
  onCopy?: (text: string) => Promise<boolean>,
) {
  const onRecheck = vi.fn();
  const utils = render(
    <EngineConnect engine={claude} status={status} onRecheck={onRecheck} onCopy={onCopy} />,
  );
  return { ...utils, onRecheck, user: userEvent.setup() };
}

/** navigator.clipboard is always refused in Electron; the card must never touch it. */
function spyClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  return writeText;
}

const detected = (state: EngineDetectState, version?: string): ConnectStatus => ({
  kind: 'detected',
  result: version === undefined ? { state } : { state, version },
});

describe('local detect stub (P1-B1 names)', () => {
  it('uses the same four states as packages/shared', () => {
    expect([...ENGINE_DETECT_STATES]).toEqual([...SHARED_STATES]);
  });

  it('only returns results the shared schema accepts', () => {
    for (const state of ENGINE_DETECT_STATES) {
      expect(engineDetectSchema.safeParse(stubDetect(state, '2.1.0')).success, state).toBe(true);
      expect(engineDetectSchema.safeParse(stubDetect(state)).success, state).toBe(true);
    }
  });
});

describe('EngineConnect (P1-F4a)', () => {
  it('names the card after the engine', () => {
    renderConnect(detected('ready'));
    const card = screen.getByRole('region', { name: 'Claude Code' });
    expect(within(card).getByText('Claude Code')).toBeInTheDocument();
  });

  it('not_installed: says so and links to the official install page', async () => {
    const { user, onRecheck } = renderConnect(detected('not_installed'));
    expect(screen.getByText(en.engineNotInstalled)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /Open the install page/ });
    expect(link).toHaveAttribute('href', claude.installUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', expect.stringContaining('noopener'));
    expect(claude.installUrl).toMatch(/^https:\/\//);
    await user.click(screen.getByRole('button', { name: en.engineRecheck }));
    expect(onRecheck).toHaveBeenCalledTimes(1);
  });

  it('signed_out: shows the terminal sign-in steps and copies through the preload', async () => {
    const writeText = spyClipboard();
    const onCopy = vi.fn(async () => true);
    const { user } = renderConnect(detected('signed_out', '2.1.0'), onCopy);
    expect(screen.getByText(en.engineSignedOut)).toBeInTheDocument();
    const steps = screen.getByRole('list');
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3);
    const command = within(steps).getByText(claude.signInCommand);
    expect(command.tagName).toBe('CODE');
    await user.click(screen.getByRole('button', { name: en.engineCopy }));
    expect(onCopy).toHaveBeenCalledWith(claude.signInCommand);
    expect(writeText).not.toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent(en.engineCopied);
    expect(screen.getByText(en.engineNoPassword)).toBeInTheDocument();
  });

  it('signed_out: says to copy by hand when the preload answers false', async () => {
    const writeText = spyClipboard();
    const onCopy = vi.fn(async () => false);
    const { user } = renderConnect(detected('signed_out'), onCopy);
    await user.click(screen.getByRole('button', { name: en.engineCopy }));
    expect(await screen.findByRole('status')).toHaveTextContent(en.engineCopyFailed);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('signed_out: says to copy by hand when the preload hook rejects', async () => {
    const onCopy = vi.fn(async () => {
      throw new Error('gone');
    });
    const { user } = renderConnect(detected('signed_out'), onCopy);
    await user.click(screen.getByRole('button', { name: en.engineCopy }));
    expect(await screen.findByRole('status')).toHaveTextContent(en.engineCopyFailed);
  });

  it('signed_out: without a preload hook, says to copy by hand and never tries navigator.clipboard', async () => {
    const writeText = spyClipboard();
    const { user } = renderConnect(detected('signed_out'));
    await user.click(screen.getByRole('button', { name: en.engineCopy }));
    expect(await screen.findByRole('status')).toHaveTextContent(en.engineCopyFailed);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('unsupported_version: the update command copies through the same hook', async () => {
    const onCopy = vi.fn(async () => true);
    const { user } = renderConnect(detected('unsupported_version', '0.9.3'), onCopy);
    await user.click(screen.getByRole('button', { name: en.engineCopy }));
    expect(onCopy).toHaveBeenCalledWith(claude.updateCommand);
    expect(await screen.findByRole('status')).toHaveTextContent(en.engineCopied);
  });

  it('unsupported_version: warns, shows the installed version and the update command', () => {
    renderConnect(detected('unsupported_version', '0.9.3'));
    expect(screen.getByText(en.engineOldVersion)).toBeInTheDocument();
    expect(screen.getByText('0.9.3')).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText(claude.updateCommand)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.engineCopy })).toBeInTheDocument();
  });

  it('unsupported_version without a version: says the version is unknown', () => {
    renderConnect(detected('unsupported_version'));
    expect(screen.getByText(en.engineVersionUnknown)).toBeInTheDocument();
  });

  it('ready: says it is ready, shows the version and asks for nothing', () => {
    renderConnect(detected('ready', '2.1.0'));
    expect(screen.getByText(en.engineReady)).toBeInTheDocument();
    expect(screen.getByText('2.1.0')).toHaveAttribute('dir', 'ltr');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('checking: announces the check', () => {
    renderConnect({ kind: 'checking' });
    expect(screen.getByRole('status')).toHaveTextContent(en.engineChecking);
  });

  it('error: says the check failed and offers a retry', async () => {
    const { user, onRecheck } = renderConnect({ kind: 'error' });
    expect(screen.getByRole('alert')).toHaveTextContent(en.engineCheckFailed);
    await user.click(screen.getByRole('button', { name: en.engineRecheck }));
    expect(onRecheck).toHaveBeenCalledTimes(1);
  });

  it('says in plain words that the person is not signed in', () => {
    renderConnect(detected('signed_out'));
    expect(screen.getByText('Installed, but you are not signed in yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy the command' })).toBeInTheDocument();
  });

  const everyStatus: ConnectStatus[] = [
    { kind: 'checking' },
    { kind: 'error' },
    ...ENGINE_DETECT_STATES.map((s) => detected(s, '1.0.0')),
  ];

  it.each(everyStatus.map((s) => [s.kind === 'detected' ? s.result.state : s.kind, s] as const))(
    '%s: never shows a password, token or any text input',
    (_name, status) => {
      const { container } = renderConnect(status);
      expect(container.querySelector('input[type="password"]')).toBeNull();
      expect(container.querySelector('input, textarea, [contenteditable]')).toBeNull();
    },
  );

  it('matches the snapshot for each state', () => {
    for (const status of everyStatus) {
      const { container, unmount } = renderConnect(status);
      const card = container.firstElementChild?.cloneNode(true) as Element;
      for (const el of [card, ...card.querySelectorAll('*')]) {
        for (const attr of ['id', 'aria-labelledby', 'aria-describedby']) if (el.hasAttribute(attr)) el.setAttribute(attr, 'ID');
      }
      expect(card).toMatchSnapshot();
      unmount();
    }
  });
});

// jsdom does no layout, so the 360px rules are checked on the CSS itself.
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const css = read('src/styles/engines.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('EngineConnect layout at 360px', () => {
  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/engines.css'");
  });

  it('wraps a long command instead of pushing the card wider', () => {
    const code = rule('.engine-command code');
    expect(code).toMatch(/min-inline-size:\s*0/);
    expect(rule('.engine-command-line')).toMatch(/flex-wrap:\s*wrap/);
  });

  it('keeps the copy button beside a short command and lets a long one push it to the next line', () => {
    // Its basis is its own length, so the button wraps before the command is squeezed.
    expect(rule('.engine-command code')).toMatch(/flex:\s*1 1 auto/);
  });

  it('is a raised strip on the main screen and lies plain on the page in the welcome', () => {
    expect(rule('.engine-connect')).not.toMatch(/background|border|box-shadow/);
    expect(rule('.engine-connect[data-slim]')).toMatch(/background:\s*var\(--raise\)/);
  });

  it('breaks the command between words, splitting a word only when it alone is wider than the card', () => {
    const code = rule('.engine-command code');
    expect(code).toMatch(/overflow-wrap:\s*break-word/);
    expect(code).not.toMatch(/overflow-wrap:\s*anywhere/);
    expect(code).not.toMatch(/word-break:\s*break-all/);
  });

  it('lets the card shrink', () => {
    expect(rule('.engine-connect')).toMatch(/min-inline-size:\s*0/);
    expect(rule('.engine-connect')).toMatch(/max-inline-size:\s*100%/);
  });

  it('sets no fixed width wider than 360px and uses logical sides only', () => {
    for (const m of css.matchAll(/(?:inline-size|width):\s*(\d+)px/g)) {
      expect(Number(m[1])).toBeLessThanOrEqual(360);
    }
    expect(css).not.toMatch(/(?:margin|padding|border)-(?:left|right)|text-align:\s*(?:left|right)/);
  });
});
