import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge, OwnServerView } from '../src/bridge';
import { OWN_SERVER_INSTALL, OWN_SERVER_UNINSTALL, OwnServerSection } from '../src/connections/OwnServerSection';
import { getOwnServer, pasteOwnServerPairing, readOwnServerView, sendOwnServerKey } from '../src/connections/ownServerApi';
import en from '../src/i18n/en.json';
import { SAMPLE_BOTS, SAMPLE_ROUTINES, createMockBridge } from '../src/mockBridge';

// P10-B5: Majarra on the person's own server.
const ROUTINE_ID = '00000000-0000-4000-8000-0000000000e1';
const VIEW: OwnServerView = {
  server: { host: 'vps.example.com', port: 47720, version: '0.1.0', pairedAt: '2026-12-13T10:00:00.000Z' },
  reachable: true,
  keysHere: ['openai'],
  keysThere: [],
  routines: [{ id: ROUTINE_ID, name: 'Morning', engine: 'openai', enabled: true, nextRunAt: '2026-12-14T06:00:00.000Z', lastStatus: 'done', lastAt: '2026-12-13T06:00:10.000Z' }],
};
const API_BOT = SAMPLE_BOTS[1]?.id ?? '';
const API_ROUTINE = SAMPLE_ROUTINES[0]?.id ?? '';
const bots = SAMPLE_BOTS.map((b) => (b.id === API_BOT ? { ...b, engine: 'openai' as const } : b));

function renderOwnServer(bridge: MajarraBridge) {
  render(
    <main>
        <OwnServerSection bridge={bridge} />
      </main>,
  );
}

describe('P10-B5 own-server reader', () => {
  it('reads the view field by field and refuses a key, a bad engine or a bad routine', () => {
    expect(readOwnServerView({ ...VIEW, extra: 'x' })).toEqual(VIEW);
    expect(readOwnServerView({ ...VIEW, server: null, reachable: false, routines: [] })).not.toBeNull();
    for (const bad of [
      { ...VIEW, keysHere: ['claude'] },
      { ...VIEW, keysThere: 'openai' },
      { ...VIEW, server: { ...VIEW.server, port: 0 } },
      { ...VIEW, routines: [{ ...VIEW.routines[0], id: 'r1' }] },
      { ...VIEW, routines: [{ ...VIEW.routines[0], lastStatus: 'maybe' }] },
      { ...VIEW, reachable: 'yes' },
      null,
    ]) {
      expect(readOwnServerView(bad)).toBeNull();
    }
  });

  it('asks main with no pairing text or key in any payload, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: VIEW }));
    const bridge = { invoke } as unknown as MajarraBridge;
    await pasteOwnServerPairing(bridge);
    expect(invoke).toHaveBeenLastCalledWith('ownServer.pastePairing', {});
    await sendOwnServerKey(bridge, 'openai');
    expect(invoke).toHaveBeenLastCalledWith('ownServer.sendKey', { engine: 'openai' });
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await getOwnServer(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('P10-B5 own-server section', () => {
  it('each command to run on the server can be copied, and breaks only between words or after a slash', async () => {
    const user = userEvent.setup();
    const copyText = vi.fn(async () => true);
    for (const [view, command] of [[{ ...VIEW, server: null, reachable: false, routines: [] }, OWN_SERVER_INSTALL], [VIEW, OWN_SERVER_UNINSTALL]] as const) {
      const bridge = { ...createMockBridge({ bots, routines: SAMPLE_ROUTINES }), invoke: vi.fn(async () => ({ ok: true, data: view })), copyText } as unknown as MajarraBridge;
      const { unmount } = render(<OwnServerSection bridge={bridge} />);
      const code = await screen.findByText((_, el) => el?.tagName === 'CODE' && el.textContent === command);
      for (const wbr of code.querySelectorAll('wbr')) expect(wbr.previousSibling?.textContent).toMatch(/\/$/);
      expect([...code.querySelectorAll('.engine-command-word')].map((w) => w.textContent)).toContain('install-server.sh');
      expect(code.querySelectorAll('wbr').length).toBeGreaterThan(5);
      await user.click(screen.getByRole('button', { name: en.engineCopy }));
      expect(copyText).toHaveBeenLastCalledWith(command);
      expect(await screen.findByText(en.engineCopied)).toBeInTheDocument();
      unmount();
    }
  });

  it('shows the install command, refuses a stray clipboard, then pairs', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ ownServerClipboard: 'hello' });
    renderOwnServer(bridge);
    const paste = await screen.findByRole('button', { name: en.ownServerPaste });
    expect(screen.getByText((_, el) => el?.tagName === 'CODE' && el.textContent === OWN_SERVER_INSTALL)).toBeTruthy();
    await user.click(paste);
    expect((await screen.findByRole('alert')).textContent).toBe(en.ownServerErrTextShape);
    bridge.setOwnServerClipboard('majarra-pair:1:abc');
    await user.click(paste);
    expect((await screen.findByText(en.ownServerPairedNotice)).textContent).toBe(en.ownServerPairedNotice);
    expect(screen.getByText(/vps\.example\.com:47720/)).toBeTruthy();
    expect(bridge.ownServerView().server?.host).toBe('vps.example.com');
  });

  it('sends a key, copies a routine of an API bot only, runs it and forgets the server', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ bots, routines: [...SAMPLE_ROUTINES], ownServer: { ...VIEW, routines: [] } });
    renderOwnServer(bridge);
    await user.click(await screen.findByRole('button', { name: 'Send the OpenAI key' }));
    await waitFor(() => expect(bridge.ownServerView().keysThere).toEqual(['openai']));
    expect(await screen.findByText('Key sent.')).toBeTruthy();

    const select = await screen.findByLabelText('Copy a routine to the server');
    const options = [...(select as HTMLSelectElement).options].map((o) => o.value).filter((v) => v !== '');
    // Only the routine whose bot runs on a model API; the room routine stays off the list.
    expect(options).toEqual([API_ROUTINE]);
    await user.selectOptions(select, API_ROUTINE);
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(bridge.ownServerView().routines).toHaveLength(1));
    await user.click(await screen.findByRole('button', { name: /^Run now, .+$/ }));
    await waitFor(() => expect(bridge.ownServerView().routines[0]?.lastStatus).toBe('running'));
    // What was sent can be taken back from the row's menu.
    await user.click(screen.getByRole('button', { name: 'More for OpenAI' }));
    await user.click(screen.getByRole('menuitem', { name: en.ownServerRemoveKey }));
    await waitFor(() => expect(bridge.ownServerView().keysThere).toEqual([]));

    await user.click(screen.getByRole('button', { name: 'Remove this server' }));
    await waitFor(() => expect(bridge.ownServerView().server).toBeNull());
    expect(await screen.findByRole('button', { name: 'Paste pairing text' })).toBeTruthy();
  });

  it('says when the server is not answering', async () => {
    renderOwnServer(createMockBridge({ ownServer: { ...VIEW, reachable: false } }));
    expect(await screen.findByText('The server is not answering right now.')).toBeTruthy();
  });
});
