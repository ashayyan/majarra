import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { GithubClientSection } from '../src/connections/GithubClientSection';
import { connectGithub, getGithubClient, normalizeGithubClientId, readGithubClientView } from '../src/connections/githubClientApi';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge } from '../src/mockBridge';

// P6-B3: GitHub with the person's own OAuth app and GitHub's device flow.
// Built at run time so no token-shaped text sits in the source.
const CLIENT_ID = ['Ov23', 'liAbCdEfGhIjKlMn'].join('');
const TOKEN = ['gho', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_');
const VIEW = { clientId: '', status: 'none' as const, code: null, problem: null };

function renderGithub(bridge: MajarraBridge, locale: Locale = 'en', onChanged?: () => void) {
  render(
    <I18nProvider locale={locale}>
      <main>
        <GithubClientSection bridge={bridge} pollMs={250} {...(onChanged && { onChanged })} />
      </main>
    </I18nProvider>,
  );
}

describe('P6-B3 github client reader', () => {
  it('reads the view field by field and never keeps a token, an odd code or an odd status', () => {
    expect(readGithubClientView({ ...VIEW, accessToken: TOKEN })).toEqual(VIEW);
    expect(JSON.stringify(readGithubClientView({ ...VIEW, accessToken: TOKEN }))).not.toContain(TOKEN);
    const waiting = { clientId: CLIENT_ID, status: 'waiting', code: { userCode: 'WDJB-MJHT', expiresAt: 5, deviceCode: TOKEN }, problem: null };
    expect(readGithubClientView(waiting)).toEqual({ ...waiting, code: { userCode: 'WDJB-MJHT', expiresAt: 5 } });
    for (const bad of [
      { ...VIEW, status: 'maybe' },
      { ...VIEW, clientId: 'nope' },
      { ...VIEW, code: { userCode: '<b>hi</b>', expiresAt: 5 } },
      { ...VIEW, problem: 'SOMETHING' },
      null,
    ]) {
      expect(readGithubClientView(bad)).toBeNull();
    }
    expect(normalizeGithubClientId(` ${CLIENT_ID}\n`)).toBe(CLIENT_ID);
  });

  it('asks main to connect with no value, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: VIEW }));
    await connectGithub({ invoke } as unknown as MajarraBridge);
    expect(invoke).toHaveBeenLastCalledWith('githubClient.connect', {});
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await getGithubClient(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('P6-B3 github client section', () => {
  it('saves the client id, shows GitHub’s code, and once GitHub says yes says so and refreshes the list', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ githubClient: VIEW });
    const changed = vi.fn();
    renderGithub(bridge, 'en', changed);
    await screen.findByText('GitHub is not connected.');
    // Steps as plain text, no links.
    expect(screen.getByText(/Enable Device Flow/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('button', { name: 'Connect GitHub' })).toBeDisabled();

    await user.type(screen.getByRole('textbox', { name: 'Client ID' }), 'nope');
    expect(screen.getByRole('alert')).toHaveTextContent('That is not a GitHub client ID');
    await user.clear(screen.getByRole('textbox', { name: 'Client ID' }));
    await user.type(screen.getByRole('textbox', { name: 'Client ID' }), CLIENT_ID);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Saved.');
    expect(screen.getByText(/Enable Device Flow/)).not.toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Connect GitHub' }));
    expect(await screen.findByText('WDJB-MJHT')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    await screen.findByText('GitHub is connected.', {}, { timeout: 5000 });
    expect(changed).toHaveBeenCalled();
    expect(screen.queryByText('WDJB-MJHT')).toBeNull();
    expect(document.querySelector('[data-github-status]')?.getAttribute('data-github-status')).toBe('connected');

    await user.click(screen.getByRole('button', { name: 'Revoke' }));
    await screen.findByText(/Authorized OAuth Apps/);
    expect(document.body.textContent).not.toContain(TOKEN);
  });

  it('says why a sign-in did not finish once the wait is over', async () => {
    const bridge = createMockBridge({ githubClient: { ...VIEW, clientId: CLIENT_ID }, githubOutcome: 'CONNECT_DENIED' });
    renderGithub(bridge);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect GitHub' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The sign-in was');
    expect(bridge.githubClientView().problem).toBe('CONNECT_DENIED');
  });

  it('says plainly when device flow is off in the person’s app', async () => {
    const bridge = createMockBridge({ githubClient: { ...VIEW, clientId: CLIENT_ID }, githubConnectError: 'GITHUB_DEVICE_FLOW_OFF' });
    renderGithub(bridge);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect GitHub' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('tick Enable Device Flow');
  });

  it('Cancel stops the wait', async () => {
    const bridge = createMockBridge({ githubClient: { ...VIEW, clientId: CLIENT_ID, status: 'waiting', code: { userCode: 'WDJB-MJHT', expiresAt: Date.now() + 60_000 } } });
    render(
      <I18nProvider locale="ar">
        <main>
          <GithubClientSection bridge={bridge} pollMs={60_000} />
        </main>
      </I18nProvider>,
    );
    expect(await screen.findByText('WDJB-MJHT')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'ألغِ' }));
    await screen.findByText('أُوقف تسجيل الدخول.');
    expect(bridge.githubClientView().status).toBe('none');
  });
});
