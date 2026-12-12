import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LocalMcpView, MajarraBridge } from '../src/bridge';
import { LocalServersSection } from '../src/connections/LocalServersSection';
import { addLocal, listLocal, readArgs, readEnvNames, readLocalView, readPreview } from '../src/connections/localMcpApi';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge } from '../src/mockBridge';

// Local (stdio) MCP servers: added only by the person, after seeing the exact command line.
const VIEW: LocalMcpView = {
  id: 'local-0123456789ab',
  name: 'Files',
  command: 'npx',
  args: ['-y', 'pkg'],
  cwd: null,
  envNames: [{ name: 'API_KEY', saved: false }],
  commandLine: 'npx -y pkg',
  enabled: true,
  status: 'needs_keys',
  problem: null,
  toolCount: null,
  addedAt: '2026-12-12T10:00:00.000Z',
};

function renderLocal(bridge: MajarraBridge, locale: Locale = 'en') {
  render(
    <I18nProvider locale={locale}>
      <main>
        <LocalServersSection bridge={bridge} />
      </main>
    </I18nProvider>,
  );
}

describe('local server reader', () => {
  it('reads a view field by field and refuses a value or an odd state', () => {
    expect(readLocalView({ ...VIEW, extra: 'x' })).toEqual(VIEW);
    for (const bad of [
      { ...VIEW, status: 'maybe' },
      { ...VIEW, id: 'x' },
      { ...VIEW, envNames: [{ name: 'API_KEY', saved: 'v-123' }] },
      { ...VIEW, args: [1] },
      null,
    ]) {
      expect(readLocalView(bad)).toBeNull();
    }
    expect(readPreview({ confirmId: 'c', name: 'n', commandLine: 'x', folder: '/h', envNames: ['A'] })).toEqual({
      confirmId: 'c',
      name: 'n',
      commandLine: 'x',
      folder: '/h',
      envNames: ['A'],
    });
  });

  it('one argument per line, blank lines left out; variable names split on spaces and commas', () => {
    expect(readArgs('-y\r\n @scope/pkg \n\nC:\\My Docs\n')).toEqual(['-y', '@scope/pkg', 'C:\\My Docs']);
    expect(readEnvNames(' A_KEY, B  C ')).toEqual(['A_KEY', 'B', 'C']);
  });

  it('adding sends only the preview id, and calls never throw', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: VIEW }));
    await addLocal({ invoke } as unknown as MajarraBridge, 'confirm-1');
    expect(invoke).toHaveBeenLastCalledWith('localMcp.add', { confirmId: 'confirm-1' });
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await listLocal(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('local servers section', () => {
  it('shows the command line back, saves only on confirm, takes a value from the clipboard and starts it', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ localClipboard: 'v-not-shown-123' });
    renderLocal(bridge);
    await screen.findByText('No local servers yet.');

    await user.click(screen.getByRole('button', { name: 'Add a local server' }));
    const form = screen.getByRole('form', { name: 'New local server' });
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'Files');
    await user.type(within(form).getByRole('textbox', { name: 'Program' }), 'npx');
    await user.type(within(form).getByRole('textbox', { name: 'Arguments, one per line' }), '-y{Enter}@modelcontextprotocol/server-filesystem{Enter}my docs');
    await user.type(within(form).getByRole('textbox', { name: 'Variables from the vault (optional)' }), 'API_KEY');
    await user.click(within(form).getByRole('button', { name: 'Review' }));

    const check = await screen.findByRole('region', { name: 'Check what will run' });
    expect(within(check).getByText('npx -y @modelcontextprotocol/server-filesystem "my docs"')).toBeInTheDocument();
    expect(within(check).getByText('Variables from the vault: API_KEY')).toBeInTheDocument();
    // Nothing is kept before the person confirms.
    expect(bridge.localMcpView()).toEqual([]);

    await user.click(within(check).getByRole('button', { name: 'Save and start it' }));
    expect(await screen.findByText('Needs a value')).toBeInTheDocument();
    expect(bridge.localMcpView()).toHaveLength(1);
    expect(screen.getByText('API_KEY: not added')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Paste API_KEY' }));
    expect(await screen.findByText('API_KEY: saved')).toBeInTheDocument();
    expect(screen.queryByText(/v-not-shown-123/)).toBeNull();
    // With every value in, it starts.
    expect(await screen.findByText('Running (3 tools)')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByText('Off')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Remove Files and its values' }));
    expect(await screen.findByText('No local servers yet.')).toBeInTheDocument();
    expect(bridge.localMcpView()).toEqual([]);
  });

  it('refuses a key typed into the arguments, and saves nothing', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge();
    renderLocal(bridge);
    await user.click(await screen.findByRole('button', { name: 'Add a local server' }));
    const form = screen.getByRole('form', { name: 'New local server' });
    await user.type(within(form).getByRole('textbox', { name: 'Name' }), 'X');
    await user.type(within(form).getByRole('textbox', { name: 'Program' }), 'srv');
    await user.type(within(form).getByRole('textbox', { name: 'Arguments, one per line' }), ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_'));
    await user.click(within(form).getByRole('button', { name: 'Review' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('That looks like a key.');
    expect(screen.queryByRole('region', { name: 'Check what will run' })).toBeNull();
    expect(bridge.localMcpView()).toEqual([]);
  });

  it('shows a server that does not start in plain words, in Arabic too', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ localMcp: [{ ...VIEW, envNames: [], status: 'not_started' }], localCheck: 'start_failed' });
    renderLocal(bridge, 'ar');
    await user.click(await screen.findByRole('button', { name: 'افحص' }));
    expect(await screen.findByText('لا يعمل')).toBeInTheDocument();
    expect(screen.getByText('تعذّر تشغيل البرنامج. تحقّق من اسمه أو مساره.')).toBeInTheDocument();
    await waitFor(() => expect(bridge.localMcpView()[0]?.problem).toBe('start_failed'));
  });
});
