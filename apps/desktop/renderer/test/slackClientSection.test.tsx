import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { SlackClientSection } from '../src/connections/SlackClientSection';
import { connectSlackClient, getSlackClient, normalizeSlackClientId, readSlackClientView } from '../src/connections/slackClientApi';
import en from '../src/i18n/en.json';
import { createMockBridge } from '../src/mockBridge';

// P6-B3: Slack's MCP server with the person's own Slack app.
const CLIENT_ID = '2141029472.691202649728';
// Built at run time so no token-shaped text sits in the source.
const TOKEN = ['xoxp', '1234', '5678', 'abcdefabcdef'].join('-');
const VIEW = { clientId: '', status: 'none' as const };

function renderSlack(bridge: MajarraBridge, onChanged?: () => void) {
  render(
    <main>
        <SlackClientSection bridge={bridge} {...(onChanged && { onChanged })} />
      </main>,
  );
}

describe('P6-B3 slack client reader', () => {
  it('reads the view field by field and never keeps a token or an odd status', () => {
    expect(readSlackClientView({ ...VIEW, accessToken: TOKEN })).toEqual(VIEW);
    expect(JSON.stringify(readSlackClientView({ ...VIEW, accessToken: TOKEN }))).not.toContain(TOKEN);
    for (const bad of [{ ...VIEW, status: 'waiting' }, { ...VIEW, clientId: 'nope' }, { ...VIEW, clientId: TOKEN }, null]) {
      expect(readSlackClientView(bad)).toBeNull();
    }
    expect(normalizeSlackClientId(` ${CLIENT_ID}\n`)).toBe(CLIENT_ID);
  });

  it('asks main to connect with no value, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: VIEW }));
    await connectSlackClient({ invoke } as unknown as MajarraBridge);
    expect(invoke).toHaveBeenLastCalledWith('slackClient.connect', {});
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await getSlackClient(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('P6-B3 slack client section', () => {
  it('shows the redirect and the scopes, saves the client id, connects, refreshes the list and revokes', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ slackClient: VIEW });
    const changed = vi.fn();
    renderSlack(bridge, changed);
    await screen.findByText('Slack is not connected.');
    expect(screen.getByText('http://localhost:47719/callback')).toBeInTheDocument();
    expect(document.querySelector('[data-slack-mcp="scopes"]')?.textContent).toContain('chat:write');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('button', { name: 'Connect Slack' })).toBeDisabled();

    await user.type(screen.getByRole('textbox', { name: 'Client ID' }), 'nope');
    expect(screen.getByRole('alert')).toHaveTextContent('That is not a Slack client ID');
    await user.clear(screen.getByRole('textbox', { name: 'Client ID' }));
    await user.type(screen.getByRole('textbox', { name: 'Client ID' }), CLIENT_ID);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved.');
    // Set up once: the steps fold away, still there to open again, and Connect is next.
    expect(document.querySelector('[data-slack-mcp="scopes"]')).not.toBeVisible();
    expect(screen.getByRole('button', { name: 'Connect Slack' })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: 'Connect Slack' }));
    await screen.findByText('Slack is connected.');
    expect(changed).toHaveBeenCalled();
    expect(document.querySelector('[data-slack-mcp-status]')?.getAttribute('data-slack-mcp-status')).toBe('connected');
    expect(bridge.slackClientView().status).toBe('connected');

    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    await screen.findByText(/remove the app from your workspace/);
    expect(bridge.slackClientView()).toEqual({ clientId: CLIENT_ID, status: 'none' });
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it('says plainly when the sign-in port is busy', async () => {
    const bridge = createMockBridge({ slackClient: { ...VIEW, clientId: CLIENT_ID }, slackClientConnectError: 'SLACK_PORT_BUSY' });
    renderSlack(bridge);
    await userEvent.click(await screen.findByRole('button', { name: en.slackMcpConnect }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.slackMcpErrPortBusy);
  });

  it('says why a sign-in did not finish', async () => {
    const bridge = createMockBridge({ slackClient: { ...VIEW, clientId: CLIENT_ID }, slackClientConnectError: 'CONNECT_DENIED' });
    renderSlack(bridge);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect Slack' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The sign-in was');
    expect(bridge.slackClientView().status).toBe('none');
  });
});
