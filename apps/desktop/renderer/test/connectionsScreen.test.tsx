import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { App } from '../src/App';
import { GOOGLE_MCP_URLS, type BridgeChannel, type ConnectionView, type MajarraBridge } from '../src/bridge';
import { connect, isConnectionUrl, listConnections, readConnection, revokeAllConnections, revokeConnection } from '../src/connections/api';
import { ConnectionsScreen, defaultName } from '../src/connections/ConnectionsScreen';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// P6-F1: the connected apps screen, its reader and its styles.
const NOTION: ConnectionView = {
  id: 'c-1',
  name: 'Notion',
  serverUrl: 'https://mcp.notion.example/mcp',
  status: 'connected',
  scope: 'read',
  expiresAt: null,
  connectedAt: '2026-12-11T10:00:00.000Z',
};
const LINEAR: ConnectionView = { ...NOTION, id: 'c-2', name: 'Linear', serverUrl: 'https://mcp.linear.example/sse', status: 'needs_sign_in' };
const TOKEN = 'mcp-access-SEEDED-9f8e7d';

type Answer = unknown | Promise<unknown>;

/** The catalogue (P11-F3), phone (P11-B2), local server, Gmail (P6-B5) and GitHub (P6-B3) sections below the list, quiet, so these tests see only the list. */
const QUIET_CATALOGUE: Partial<Record<BridgeChannel, () => unknown>> = {
  'catalogue.search': () => ({ ok: true, data: { entries: [], total: 0, status: { count: 0, syncedAt: new Date().toISOString(), fullAt: null } } }),
  'phone.get': () => ({ ok: true, data: { enabled: false, server: 'https://ntfy.sh', topic: 'majarra-AbCdEfGhIjKlMnOpQrStUv_-', showGoal: false } }),
  'localMcp.list': () => ({ ok: true, data: { servers: [] } }),
  'gmailClient.get': () => ({ ok: true, data: { clientId: '', secretSaved: false, status: 'none', calendar: 'none', drive: 'none' } }),
  'githubClient.get': () => ({ ok: true, data: { clientId: '', status: 'none', code: null, problem: null } }),
  'slackClient.get': () => ({ ok: true, data: { clientId: '', status: 'none' } }),
};

/** A bridge that answers each channel from `answers`, recording every call. */
function fakeBridge(answers: Partial<Record<BridgeChannel, (payload: unknown) => Answer>>) {
  const calls: [BridgeChannel, unknown][] = [];
  const bridge: MajarraBridge = {
    channels: [],
    invoke: vi.fn(async (channel: BridgeChannel, payload: unknown) => {
      calls.push([channel, payload]);
      const answer = answers[channel] ?? QUIET_CATALOGUE[channel];
      return answer ? answer(payload) : { ok: false, error: { code: 'NOT_HANDLED' } };
    }) as MajarraBridge['invoke'],
    onRunEvent: () => () => undefined,
  } as unknown as MajarraBridge;
  return { bridge, calls };
}

const ok = (data: unknown) => ({ ok: true, data });
const fail = (code: string) => ({ ok: false, error: { code, message: 'x' } });

function renderScreen(bridge: MajarraBridge, onClose = vi.fn()) {
  const utils = render(
    <main>
        <ConnectionsScreen bridge={bridge} onClose={onClose} />
      </main>,
  );
  return { ...utils, onClose };
}

/** Opens a row's menu and presses one of its items. */
const fromMenu = async (row: HTMLElement, name: string, item: string) => {
  await userEvent.click(within(row).getByRole('button', { name: en.moreFor.replace('{name}', name) }));
  await userEvent.click(within(row).getByRole('menuitem', { name: item }));
};

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-connection]')];

describe('connected apps in four groups', () => {
  it('opens on Your apps and shows each group under its own tab', async () => {
    renderScreen(createMockBridge());
    const list = screen.getByRole('tablist', { name: en.connGroups });
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([en.connGroupApps, en.connGroupOwn, en.connGroupLocal, en.connGroupCatalogue]);
    expect(tabs.filter((tab) => tab.tabIndex === 0)).toEqual([tabs[0]]);
    // UX-12 (DESIGN F9): apps first; adding by server address is the last row, folded.
    const fold = screen.getByText(en.connAddByAddress);
    expect(screen.getByLabelText(en.connUrlLabel)).not.toBeVisible();
    const panel = fold.closest('[role="tabpanel"]');
    if (!panel) throw new Error('no tab panel');
    const blocks = [...panel.querySelectorAll(':scope > *')];
    expect(blocks.at(-1)).toBe(fold.closest('details'));
    fireEvent.click(fold);
    expect(screen.getByLabelText(en.connUrlLabel)).toBeVisible();
    expect(screen.queryByRole('heading', { name: en.catTitle })).toBeNull();

    const show = (name: string) => {
      fireEvent.click(within(list).getByRole('tab', { name }));
      const panel = screen.getByRole('tabpanel');
      expect(panel).toHaveAccessibleName(name);
      return panel;
    };
    const own = show(en.connGroupOwn);
    expect(await within(own).findByRole('heading', { name: en.gmailTitle })).toBeVisible();
    expect(await within(own).findByRole('heading', { name: en.githubTitle })).toBeVisible();
    expect(await within(show(en.connGroupLocal)).findByRole('heading', { name: en.localTitle })).toBeVisible();
    expect(await within(show(en.connGroupCatalogue)).findByRole('heading', { name: en.catTitle })).toBeVisible();
    expect(screen.getByLabelText(en.connUrlLabel)).not.toBeVisible();
  });

  it('keeps an address being typed when the person looks at another group and comes back', async () => {
    const user = userEvent.setup();
    renderScreen(createMockBridge());
    await user.type(screen.getByLabelText(en.connUrlLabel), 'https://half.example');
    await user.click(screen.getByRole('tab', { name: en.connGroupCatalogue }));
    await user.click(screen.getByRole('tab', { name: en.connGroupApps }));
    expect(screen.getByLabelText(en.connUrlLabel)).toHaveValue('https://half.example');
  });
});

describe('UX-12 add by address, folded', () => {
  it('opens from its summary and still connects a custom address', async () => {
    const user = userEvent.setup();
    renderScreen(createMockBridge());
    await user.click(screen.getByText(en.connAddByAddress));
    await user.type(screen.getByLabelText(en.connUrlLabel), 'https://mcp.example.org/mcp');
    await user.click(screen.getByRole('button', { name: en.connConnect }));
    expect(await screen.findByText('https://mcp.example.org/mcp')).toBeInTheDocument();
    expect(document.querySelector('[data-connection][data-status="connected"]')).not.toBeNull();
  });
});

describe('P6-F1 connections reader', () => {
  it('accepts https and loopback http, and nothing with a user, a fragment or another scheme', () => {
    for (const u of ['https://mcp.notion.com/mcp', 'http://127.0.0.1:3000/mcp', 'http://localhost:8080', 'http://[::1]:9/x']) {
      expect(isConnectionUrl(u), u).toBe(true);
    }
    for (const u of ['', 'http://mcp.example.com', 'https://user:pw@mcp.example.com', 'https://a.example/#x', 'ftp://a.example', 'notion', `https://a.example/${'x'.repeat(2000)}`]) {
      expect(isConnectionUrl(u), u).toBe(false);
    }
  });

  it('copies only the known fields, so a token from main never reaches renderer state', () => {
    const view = readConnection({ ...NOTION, accessToken: TOKEN, refreshToken: TOKEN, clientSecret: TOKEN });
    expect(view).toEqual(NOTION);
    expect(Object.keys(view ?? {}).sort()).toEqual(['connectedAt', 'expiresAt', 'id', 'name', 'scope', 'serverUrl', 'status']);
    expect(JSON.stringify(view)).not.toContain(TOKEN);
    expect(readConnection({ ...NOTION, status: 'maybe' })).toBeNull();
    expect(readConnection({ ...NOTION, serverUrl: 'http://evil.example' })).toBeNull();
    expect(readConnection({ ...NOTION, name: '' })).toBeNull();
  });

  it('never throws: a failed call, a refusal and an off-shape answer each come back as a code', async () => {
    const thrown = { channels: [], invoke: () => Promise.reject(new Error('gone')) } as unknown as MajarraBridge;
    expect(await listConnections(thrown)).toEqual({ ok: false, code: 'UNAVAILABLE' });
    const { bridge, calls } = fakeBridge({
      'connection.list': () => ok({ connections: [NOTION, { nope: true }] }),
      'connection.connect': () => fail('CONNECT_DENIED'),
      'connection.revoke': () => ok({ revoked: false }),
      'connection.revokeAll': () => ok({ revoked: 2 }),
    });
    expect(await listConnections(bridge)).toEqual({ ok: false, code: 'BAD_RESPONSE' });
    expect(await connect(bridge, NOTION.serverUrl, '  Notion  ')).toEqual({ ok: false, code: 'CONNECT_DENIED' });
    expect(calls.at(-1)).toEqual(['connection.connect', { serverUrl: NOTION.serverUrl, name: 'Notion' }]);
    expect(await revokeConnection(bridge, 'c-1')).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(await revokeAllConnections(bridge)).toEqual({ ok: true, value: 2 });
  });

  it('names a connection after its host when the person gives no name', () => {
    expect(defaultName('https://mcp.notion.com/mcp')).toBe('mcp.notion.com');
    expect(defaultName('http://127.0.0.1:3000/mcp')).toBe('127.0.0.1:3000');
    expect(defaultName('nope')).toBe('');
  });
});

describe('P6-F1 connections screen', () => {
  it('says what an app is for in its row, and keeps its address in its menu; one of your own shows the address', async () => {
    const notion = { ...NOTION, serverUrl: 'https://mcp.notion.com/mcp' };
    const own = { ...NOTION, id: '00000000-0000-4000-8000-0000000000aa', name: 'Our wiki', serverUrl: 'https://wiki.example.com/mcp' };
    const { bridge } = fakeBridge({ 'connection.list': () => ok({ connections: [notion, own] }) });
    renderScreen(bridge);
    const user = userEvent.setup();
    await waitFor(() => expect(rows()).toHaveLength(2));
    const [first, second] = rows() as HTMLElement[];
    if (!first || !second) throw new Error('no rows');
    expect(first).toHaveTextContent(en.galAppNotion);
    expect(first).not.toHaveTextContent(notion.serverUrl);
    await user.click(within(first).getByRole('button', { name: /^More/ }));
    await user.click(within(first).getByRole('menuitem', { name: en.connShowAddress }));
    expect(first.querySelector('.connection-url')).toHaveTextContent(notion.serverUrl);
    expect(second.querySelector('.connection-url')).toHaveTextContent(own.serverUrl);
  });

  it('lists each app with its name, address and state, and says when there are none', async () => {
    const { bridge } = fakeBridge({ 'connection.list': () => ok({ connections: [NOTION, LINEAR] }) });
    renderScreen(bridge);
    await waitFor(() => expect(rows()).toHaveLength(2));
    const [first, second] = rows();
    expect(first?.querySelector('bdi')).toHaveTextContent('Notion');
    expect(first?.querySelector('.connection-url')).toHaveTextContent(NOTION.serverUrl);
    expect(first?.querySelector('.connection-tag')).toHaveTextContent('Connected');
    expect(second?.dataset.status).toBe('needs_sign_in');
    expect(second?.querySelector('.connection-tag')).toHaveTextContent('Needs sign-in');
    // Only an ended sign-in offers to sign in again.
    const again = `${en.connReconnect}, Linear`;
    expect(within(first as HTMLElement).queryByRole('button', { name: again })).toBeNull();
    expect(within(second as HTMLElement).getByRole('button', { name: again })).toBeInTheDocument();
  });

  it('shows the empty state, and a retry when the list fails', async () => {
    const empty = fakeBridge({ 'connection.list': () => ok({ connections: [] }) });
    const view = renderScreen(empty.bridge);
    expect(await screen.findByText(/No apps connected yet/)).toBeInTheDocument();
    view.unmount();

    let calls = 0;
    const flaky = fakeBridge({ 'connection.list': () => (++calls === 1 ? fail('INTERNAL') : ok({ connections: [NOTION] })) });
    renderScreen(flaky.bridge);
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load your connected apps");
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it('says plainly when the device has no encryption for saved sign-ins', async () => {
    const { bridge } = fakeBridge({ 'connection.list': () => fail('SECRET_STORE_UNAVAILABLE') });
    renderScreen(bridge);
    expect(await screen.findByRole('alert')).toHaveTextContent('This device has no encryption for saved sign-ins');
  });

  it('connects in the browser: waits, then adds the app, with its host as the name when none is given', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { bridge, calls } = fakeBridge({
      'connection.list': () => ok({ connections: [] }),
      'connection.connect': (p) =>
        new Promise((resolve) => {
          const { serverUrl, name } = p as { serverUrl: string; name: string };
          finish = () => resolve(ok({ ...NOTION, serverUrl, name }));
        }),
    });
    renderScreen(bridge);
    await screen.findByText(/No apps connected yet/);
    await userEvent.type(screen.getByLabelText("App's server address"), 'https://mcp.notion.example/mcp');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(calls.at(-1)).toEqual(['connection.connect', { serverUrl: 'https://mcp.notion.example/mcp', name: 'mcp.notion.example' }]);
    expect(screen.getByRole('status')).toHaveTextContent('Finish signing in in your browser');
    expect(screen.getByRole('button', { name: 'Waiting for your browser' })).toBeDisabled();
    finish(undefined);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getByRole('status')).toHaveTextContent('Connected to mcp.notion.example.');
    expect(screen.getByLabelText("App's server address")).toHaveValue('');
  });

  it('refuses an address that is not https before asking main, and shows main’s refusals in words', async () => {
    const { bridge, calls } = fakeBridge({
      'connection.list': () => ok({ connections: [] }),
      'connection.connect': () => fail('CONNECT_UNSUPPORTED'),
    });
    renderScreen(bridge);
    await screen.findByText(/No apps connected yet/);
    const address = screen.getByLabelText("App's server address");
    await userEvent.type(address, 'http://mcp.example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(screen.getByRole('alert')).toHaveTextContent('it has to start with https://');
    expect(address).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some(([c]) => c === 'connection.connect')).toBe(false);

    await userEvent.clear(address);
    await userEvent.type(address, 'https://mcp.example.com');
    await userEvent.type(screen.getByLabelText('Name (optional)'), 'Example');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("doesn't offer a sign-in Majarra can use");
    expect(calls.at(-1)).toEqual(['connection.connect', { serverUrl: 'https://mcp.example.com', name: 'Example' }]);
  });

  it('signs in again from a row whose sign-in ended, keeping its name', async () => {
    const { bridge, calls } = fakeBridge({
      'connection.list': () => ok({ connections: [LINEAR] }),
      'connection.connect': () => ok({ ...LINEAR, status: 'connected' }),
    });
    renderScreen(bridge);
    await waitFor(() => expect(rows()).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Sign in again, Linear' }));
    expect(calls.at(-1)).toEqual(['connection.connect', { serverUrl: LINEAR.serverUrl, name: 'Linear' }]);
    await waitFor(() => expect(rows()[0]?.dataset.status).toBe('connected'));
  });

  it('lists Google and GitHub too, but their own sections sign them in and out: the row only leads there', async () => {
    const GITHUB: ConnectionView = { ...LINEAR, id: 'c-9', name: 'GitHub', serverUrl: 'https://api.githubcopilot.com/mcp/' };
    const DRIVE: ConnectionView = { ...NOTION, id: 'c-8', name: 'Google Drive', serverUrl: GOOGLE_MCP_URLS.drive };
    const { bridge } = fakeBridge({ 'connection.list': () => ok({ connections: [GITHUB, DRIVE, LINEAR] }) });
    renderScreen(bridge);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveAttribute('data-connection', LINEAR.id);
    expect(screen.queryByText(en.connEmpty)).toBeNull();
    const github = document.querySelector<HTMLElement>('[data-own-connection="github"]') as HTMLElement;
    expect(within(github).getByText(en.connNeedsSignIn)).toBeVisible();
    // No second way to end the sign-in: only the way to its section.
    expect(within(github).getAllByRole('button')).toHaveLength(1);
    await userEvent.click(within(github).getByRole('button', { name: 'Manage GitHub' }));
    expect(screen.getByRole('tab', { name: en.connGroupOwn })).toHaveAttribute('aria-selected', 'true');
    expect(document.querySelector('[data-github-status]')).toContainElement(document.activeElement as HTMLElement);
  });

  it('a Google app signed in by its address shows as connected under the Google and GitHub tab, where it can be revoked', async () => {
    let drive = 'none';
    const { bridge, calls } = fakeBridge({
      'connection.list': () => ok({ connections: [] }),
      'connection.connect': (p) => {
        drive = 'connected';
        const { serverUrl, name } = p as { serverUrl: string; name: string };
        return ok({ ...NOTION, id: 'c-8', serverUrl, name });
      },
      'gmailClient.get': () => ok({ clientId: '123456-abcdefgh.apps.googleusercontent.com', secretSaved: true, status: 'none', calendar: 'none', drive }),
    });
    renderScreen(bridge);
    await screen.findByText(en.googleDriveStatusNone);
    await userEvent.type(screen.getByLabelText("App's server address"), GOOGLE_MCP_URLS.drive);
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('button', { name: 'Manage mcp.google.com'.replace('mcp.google.com', new URL(GOOGLE_MCP_URLS.drive).host) })).toBeVisible();
    await userEvent.click(screen.getByRole('tab', { name: en.connGroupOwn }));
    expect(await screen.findByText(en.googleDriveStatusConnected)).toBeVisible();
    expect(screen.getByRole('button', { name: en.googleRevokeDrive })).toBeVisible();
    expect(calls.filter(([c]) => c === 'gmailClient.get')).toHaveLength(2);
  });

  it('knows the Google apps by the addresses core signs them in at', () => {
    const core = readFileSync(join(process.cwd(), '../../../packages/core/src/mcp/google/gmail-own-client.ts'), 'utf8');
    const url = (name: string) => new RegExp(`export const ${name} = '([^']+)'`).exec(core)?.[1];
    expect(GOOGLE_MCP_URLS).toEqual({ gmail: url('GMAIL_MCP_URL'), calendar: url('GOOGLE_CALENDAR_MCP_URL'), drive: url('GOOGLE_DRIVE_MCP_URL') });
  });

  it('removes one app after a second press, and all of them the same way; Esc steps back first', async () => {
    const mock: MockBridge = createMockBridge();
    const bridge = { ...mock, invoke: vi.fn(mock.invoke) } as MockBridge;
    for (const [url, name] of [
      ['https://a.example/mcp', 'Alpha'],
      ['https://b.example/mcp', 'Beta'],
      ['https://c.example/mcp', 'Gamma'],
    ] as const) {
      await bridge.invoke('connection.connect', { serverUrl: url, name });
    }
    const { onClose } = renderScreen(bridge);
    await waitFor(() => expect(rows()).toHaveLength(3));

    const alpha = rows()[0] as HTMLElement;
    await fromMenu(alpha, 'Alpha', en.connRemove);
    expect(within(alpha).getByRole('button', { name: 'Remove Alpha' })).toHaveFocus();
    // Esc takes back the first press, and does not close the screen.
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(within(alpha).queryByRole('button', { name: 'Remove Alpha' })).toBeNull();
    expect(within(alpha).getByRole('button', { name: 'More for Alpha' })).toHaveFocus();
    await fromMenu(alpha, 'Alpha', en.connRemove);
    await userEvent.click(within(alpha).getByRole('button', { name: 'Remove Alpha' }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.getByRole('status')).toHaveTextContent('Removed the sign-in for Alpha.');
    expect(mock.connections.map((c) => c.name)).toEqual(['Beta', 'Gamma']);

    await userEvent.click(screen.getByRole('button', { name: 'Remove all' }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove all 2' }));
    await waitFor(() => expect(rows()).toHaveLength(0));
    expect(mock.connections).toHaveLength(0);
    expect(screen.getByText(/No apps connected yet/)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('keeps no token anywhere on screen even when main sends one', async () => {
    const { bridge } = fakeBridge({
      'connection.list': () => ok({ connections: [{ ...NOTION, accessToken: TOKEN }] }),
    });
    renderScreen(bridge);
    // The extra field makes no difference to what is drawn: the row is read field by field.
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(document.body.innerHTML).not.toContain(TOKEN);
  });
});

describe('P6-F1 connected apps in the shell', () => {
  for (const query of ['connectors', 'mcp', 'connected apps']) {
    it(`the palette finds connected apps by "${query}" and opens them; Esc goes back to the chat`, async () => {
      const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
      const user = userEvent.setup();
      render(<App bridge={bridge} />);
      await within(screen.getByRole('navigation')).findByRole('button', { name: /^General, .*: edit$/ });
      fireEvent.keyDown(document.body, { key: 'k', code: 'KeyK', ctrlKey: true });
      await user.type(within(screen.getByRole('dialog')).getByRole('combobox'), query);
      expect(within(screen.getByRole('listbox')).getAllByRole('option')[0]).toHaveTextContent('Open connected apps');
      await user.keyboard('{Enter}');
      const title = await screen.findByRole('heading', { level: 2, name: 'Connected apps' });
      await waitFor(() => expect(title).toHaveFocus());
      expect(document.querySelector('.shell')).toHaveAttribute('data-view', 'connections');
      fireEvent.keyDown(title, { key: 'Escape' });
      await waitFor(() => expect(document.querySelector('.shell')).toHaveAttribute('data-view', 'chat'));
    });
  }
});

describe('P6-F1 connections styles', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');
  const css = read('src/styles/connections.css').replace(/\/\*[\s\S]*?\*\//g, '');

  it('is loaded by the app', () => {
    expect(read('src/main.tsx')).toContain("import './styles/connections.css'");
  });

  it('uses logical sides only, and colours only through the tokens', () => {
    expect(css).not.toMatch(
      /\b(margin|padding|border)-(left|right)\b|(^|[\s;{])(left|right)\s*:|text-align:\s*(left|right)|float:\s*(left|right)/m,
    );
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(css).not.toMatch(/\b(rgb|hsl)a?\(/);
  });

  it('does not move, and shows the focus on what it folds away', () => {
    expect(css).not.toMatch(/animation:|transition:/);
    // Every fold of a set-up is the shared one, whose summary shows the ring.
    expect(read('src/connections/ConnectionsScreen.tsx')).toContain('className="setup-fold connections-add-fold"');
    expect(read('src/styles/ui.css')).toMatch(/\.setup-fold > summary:focus-visible\s*\{\s*outline:\s*var\(--focus-width\) solid var\(--ink\)/);
  });
});
