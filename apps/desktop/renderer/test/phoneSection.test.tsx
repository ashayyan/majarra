import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MajarraBridge } from '../src/bridge';
import { PhoneSection } from '../src/connections/PhoneSection';
import { getPhone, isPhoneServer, readPhoneSettings, setPhone } from '../src/connections/phoneApi';
import { createMockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// P11-B2: job news on the phone, through ntfy.
const SETTINGS = { enabled: false, server: 'https://ntfy.sh', topic: 'majarra-AbCdEfGhIjKlMnOpQrStUv_-', showGoal: false };

function renderPhone(bridge: MajarraBridge) {
  render(
    <main>
        <PhoneSection bridge={bridge} />
      </main>,
  );
}

describe('P11-B2 phone reader', () => {
  it('reads the settings field by field and refuses an odd topic or server', () => {
    expect(readPhoneSettings({ ...SETTINGS, extra: 'x' })).toEqual(SETTINGS);
    for (const bad of [
      { ...SETTINGS, topic: 'guess' },
      { ...SETTINGS, server: 'http://ntfy.sh' },
      { ...SETTINGS, server: 'https://ntfy.sh/topic' },
      { ...SETTINGS, enabled: 'yes' },
      null,
    ]) {
      expect(readPhoneSettings(bad)).toBeNull();
    }
    expect(isPhoneServer('https://push.example.com/')).toBe(true);
    expect(isPhoneServer('https://push.example.com/?a')).toBe(false);
  });

  it('sends only the choices, never a topic, and never throws', async () => {
    const invoke = vi.fn(async () => ({ ok: true, data: SETTINGS }));
    const bridge = { invoke } as unknown as MajarraBridge;
    await setPhone(bridge, { enabled: true, server: ' https://ntfy.sh ', showGoal: false });
    expect(invoke).toHaveBeenLastCalledWith('phone.set', { enabled: true, server: 'https://ntfy.sh', showGoal: false });
    await setPhone(bridge, { enabled: true, server: 'https://ntfy.sh', showGoal: false, newTopic: true });
    expect(invoke).toHaveBeenLastCalledWith('phone.set', { enabled: true, server: 'https://ntfy.sh', showGoal: false, newTopic: true });
    const broken = { invoke: vi.fn(async () => Promise.reject(new Error('gone'))) } as unknown as MajarraBridge;
    expect(await getPhone(broken)).toEqual({ ok: false, code: 'UNAVAILABLE' });
  });
});

describe('P11-B2 your phone section', () => {
  it('copies the topic through the preload, and says so when it could not', async () => {
    const user = userEvent.setup();
    const copyText = vi.fn<(text: string) => Promise<boolean>>(async () => true);
    renderPhone({ ...createMockBridge({ phone: SETTINGS }), copyText });
    await user.click(await screen.findByRole('button', { name: en.phoneCopy }));
    expect(await screen.findByText(en.phoneCopied)).toBeInTheDocument();
    expect(copyText).toHaveBeenCalledWith(SETTINGS.topic);
    copyText.mockResolvedValue(false);
    await user.click(screen.getByRole('button', { name: en.phoneCopy }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.phoneCopyFailed);
  });

  it('shows the topic, turns pushes on and sends a test', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ phone: SETTINGS });
    renderPhone(bridge);
    const topic = await screen.findByRole('textbox', { name: 'Topic' });
    expect(topic).toHaveValue(SETTINGS.topic);
    expect(topic).toHaveAttribute('readonly');

    await user.click(screen.getByRole('switch', { name: 'Send job news to my phone' }));
    await waitFor(() => expect(bridge.phoneSettings().enabled).toBe(true));
    expect(bridge.phoneSettings().showGoal).toBe(false);
    expect(await screen.findByText('Saved.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send a test' }));
    expect(await screen.findByText('Test sent. Check your phone.')).toBeInTheDocument();
    expect(bridge.phoneTests()).toBe(1);
  });

  it('makes a new topic on request', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ phone: SETTINGS });
    renderPhone(bridge);
    await screen.findByRole('textbox', { name: 'Topic' });
    await user.click(screen.getByRole('button', { name: 'Make a new topic' }));
    await waitFor(() => expect(bridge.phoneSettings().topic).not.toBe(SETTINGS.topic));
    expect(screen.getByRole('textbox', { name: 'Topic' })).toHaveValue(bridge.phoneSettings().topic);
    expect(screen.getByRole('status')).toHaveTextContent('New topic made');
  });

  it('refuses a server that is not an https root and saves one that is', async () => {
    const user = userEvent.setup();
    const bridge = createMockBridge({ phone: SETTINGS });
    renderPhone(bridge);
    const server = await screen.findByRole('textbox', { name: 'Push server' });
    await user.clear(server);
    await user.type(server, 'http://push.example.com');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Use an https address');
    expect(bridge.phoneSettings().server).toBe('https://ntfy.sh');
    await user.clear(server);
    await user.type(server, 'https://push.example.com');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bridge.phoneSettings().server).toBe('https://push.example.com'));
  });

  it('says why a test push failed', async () => {
    const user = userEvent.setup();
    renderPhone(createMockBridge({ phone: SETTINGS, phoneTestError: 'PHONE_TIMEOUT' }));
    await user.click(await screen.findByRole('button', { name: 'Send a test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(en.phoneTestTimeout);
  });

  it('offers a retry when the settings cannot be read', async () => {
    const invoke = vi.fn(async () => ({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'x' } }));
    renderPhone({ invoke } as unknown as MajarraBridge);
    expect(await screen.findByText('Your phone settings could not be read.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Try again|Retry/ })).toBeInTheDocument();
  });
});
