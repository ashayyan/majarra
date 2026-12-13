import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { GmailClientSection } from '../src/connections/GmailClientSection';
import { getGmailClient, normalizeClientId, pasteGmailSecret, readGmailClientView } from '../src/connections/gmailClientApi';
import { I18nProvider, type Locale } from '../src/i18n';
import { createMockBridge } from '../src/mockBridge';

// P6-B5: Gmail with the person's own Google client.
// Built at run time so no secret-shaped text sits in the source.
const CLIENT_ID = ['123456789012', 'abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com'].join('-');
const SECRET = ['GOCSPX', 'NotARealSecretAtAll0123456'].join('-');
const VIEW = { clientId: '', secretSaved: false, status: 'none' as const, calendar: 'none' as const, drive: 'none' as const };
const READY = { ...VIEW, clientId: CLIENT_ID, secretSaved: true };

function renderGmail(bridge: MajarraBridge, locale: Locale = 'en', onChanged?: () => void) {
  render(
    <I18nProvider locale={locale}>
      <main>
        <GmailClientSection bridge={bridge} {...(onChanged && { onChanged })} />
      </main>
    </I18nProvider>,
  );
}

describe('P6-B5 gmail client reader', () => {
  it('reads the view field by field and never keeps a secret or an odd status', () => {
    expect(readGmailClientView({ ...VIEW, clientSecret: SECRET })).toEqual(VIEW);
    expect(JSON.stringify(readGmailClientView({ ...VIEW, clientSecret: SECRET }))).not.toContain('GOCSPX');
    for (const bad of [{ ...VIEW, status: 'maybe' }, { ...VIEW, drive: 'maybe' }, { clientId: '', secretSaved: false, status: 'none' }, { ...VIEW, clientId: 'nope' }, { ...VIEW, secretSaved: SECRET }, null]) {
      expect(readGmailClientView(bad)).toBeNull();
    }
    expect(normalizeClientId(` ${CLIENT_ID}\n`)).toBe(CLIENT_ID);
  });

  it('asks main to paste with no value, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: VIEW }));
    await pasteGmailSecret({ invoke } as unknown as MajarraBridge);
    expect(invoke).toHaveBeenLastCalledWith('gmailClient.pasteSecret', {});
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await getGmailClient(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('P6-B5 gmail client section', () => {
  it('saves the client id, pastes the secret from the clipboard, connects and revokes', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ gmailClient: VIEW, gmailClipboard: 'not a secret' });
    const changed = vi.fn();
    renderGmail(bridge, 'en', changed);
    await screen.findByText('Client secret: not added');
    // Steps name only Google Cloud's console, as plain text: no links.
    expect(screen.getByText(/console\.cloud\.google\.com/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    // Nothing to connect with yet.
    expect(screen.getByRole('button', { name: 'Connect Gmail' })).toBeDisabled();

    await user.type(screen.getByRole('textbox', { name: 'Client ID' }), 'nope');
    expect(screen.getByRole('alert')).toHaveTextContent('That is not a Google client ID');
    await user.clear(screen.getByRole('textbox', { name: 'Client ID' }));
    await user.type(screen.getByRole('textbox', { name: 'Client ID' }), ` ${CLIENT_ID}`);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bridge.gmailClientView().clientId).toBe(CLIENT_ID));

    await user.click(screen.getByRole('button', { name: 'Paste client secret' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('What you copied is not a Google client secret');
    expect(bridge.gmailClientView().secretSaved).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Remove client' }));
    expect(await screen.findByText('Client ID and secret removed.')).toBeInTheDocument();
    expect(bridge.gmailClientView()).toEqual(VIEW);
  });

  it('connects once both parts are saved, updates the list, and Revoke keeps the client', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ gmailClient: { ...VIEW, clientId: CLIENT_ID }, gmailClipboard: SECRET });
    const changed = vi.fn();
    renderGmail(bridge, 'en', changed);
    await user.click(await screen.findByRole('button', { name: 'Paste client secret' }));
    expect(await screen.findByText('Client secret: saved')).toBeInTheDocument();
    expect(screen.queryByText(/GOCSPX-Not/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Connect Gmail' }));
    expect(await screen.findByText(/Gmail is connected\. Bots can read your mail/)).toBeInTheDocument();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Connect Gmail' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Revoke Gmail' }));
    expect(await screen.findByText('Gmail sign-in revoked. Your client stays saved for next time.')).toBeInTheDocument();
    expect(bridge.gmailClientView()).toEqual(READY);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('shows a refused sign-in in words, in Arabic too', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ gmailClient: READY, gmailConnectError: 'CONNECT_DENIED' });
    renderGmail(bridge, 'ar');
    await user.click(await screen.findByRole('button', { name: 'اتصل بجيميل' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('رُفض تسجيل الدخول');
    expect(bridge.gmailClientView().status).toBe('none');
  });

  it('offers Connect again when the sign-in ended', async () => {
    renderGmail(createMockBridge({ gmailClient: { ...READY, status: 'needs_sign_in', drive: 'needs_sign_in' } }));
    expect(await screen.findByText('The Gmail sign-in ended. Connect again.')).toBeInTheDocument();
    expect(screen.getByText('The Google Drive sign-in ended. Connect again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Gmail' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Revoke Gmail' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Connect Google Drive' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Revoke Google Drive' })).toBeEnabled();
  });

  it('has no password field: the secret is never typed here', async () => {
    const { container } = render(
      <I18nProvider locale="en">
        <GmailClientSection bridge={createMockBridge({ gmailClient: VIEW })} />
      </I18nProvider>,
    );
    await screen.findByText('Client secret: not added');
    expect(container.querySelector('input[type="password"]')).toBeNull();
    expect(container.querySelectorAll('input')).toHaveLength(1);
  });
});

describe('P6-B3 Google Calendar and Google Drive in the same section', () => {
  it('shows each Google app as a row with its own Connect and Revoke, not a section of its own', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ gmailClient: READY });
    const changed = vi.fn();
    renderGmail(bridge, 'en', changed);
    const apps = await screen.findByRole('list', { name: 'Google apps' });
    expect(apps.querySelectorAll('li')).toHaveLength(3);
    // One heading for the whole of Google: Calendar and Drive add rows, not sections.
    expect(screen.getAllByRole('heading')).toHaveLength(1);
    expect(screen.getByText('Google Calendar is not connected.')).toBeInTheDocument();
    expect(screen.getByText('Google Drive is not connected.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Connect Google Calendar' }));
    expect(await screen.findByText(/Google Calendar is connected\. Bots can read your events/)).toBeInTheDocument();
    expect(bridge.gmailClientView()).toMatchObject({ status: 'none', calendar: 'connected', drive: 'none' });
    expect(changed).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Connect Google Drive' }));
    expect(await screen.findByText(/Google Drive is connected\. Bots can read your files/)).toBeInTheDocument();

    // Another Google app is still signed in: Google would end both, so it is only forgotten here.
    await user.click(screen.getByRole('button', { name: 'Revoke Google Calendar' }));
    expect(await screen.findByText(/Majarra forgot this sign-in/)).toBeInTheDocument();
    expect(bridge.gmailClientView()).toMatchObject({ calendar: 'none', drive: 'connected' });

    await user.click(screen.getByRole('button', { name: 'Revoke Google Drive' }));
    expect(await screen.findByText('Google Drive sign-in revoked. Your client stays saved for next time.')).toBeInTheDocument();
    expect(bridge.gmailClientView()).toEqual(READY);
  });

  it('needs the client before any app can connect, and speaks Arabic', async () => {
    renderGmail(createMockBridge({ gmailClient: VIEW }), 'ar');
    expect(await screen.findByRole('button', { name: 'اتصل بتقويم Google' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'اتصل بـ Google Drive' })).toBeDisabled();
    expect(screen.getByText('تقويم Google غير متصل.')).toBeInTheDocument();
  });
});
