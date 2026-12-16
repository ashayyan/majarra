/** P12-I5: `majarra://` links in Majarra's window. They open things; they never send. */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';
import { LocaleRoot } from '../src/i18n';
import { createMockBridge, SAMPLE_BOTS, sampleBrief, type MockBridgeOptions } from '../src/mockBridge';
import type { BridgeChannel, MajarraBridge } from '../src/bridge';
import { DEEP_LINK_TEXT_MAX, readDeepLink, takeDeepLink } from '../src/links/deepLinks';
import en from '../src/i18n/en.json';

const BOT = SAMPLE_BOTS[1]?.id ?? '';
const CHAT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

function bridgeWith(opts: MockBridgeOptions = {}) {
  const mock = createMockBridge({ onboarding: { done: true, step: 'message' }, locale: 'en', ...opts });
  const invoke = vi.fn((channel: BridgeChannel, payload: unknown) => mock.invoke(channel, payload as never));
  const bridge: MajarraBridge = { ...mock, invoke: invoke as MajarraBridge['invoke'] };
  return { bridge, invoke, mock };
}

function renderApp(bridge: MajarraBridge) {
  render(
    <LocaleRoot initialLocale="en" bridge={bridge}>
      <App bridge={bridge} />
    </LocaleRoot>,
  );
}

describe('deep link readers (P12-I5)', () => {
  it('reads the four kinds and nothing else', () => {
    expect(readDeepLink({ kind: 'bot', botId: BOT })).toEqual({ kind: 'bot', botId: BOT });
    expect(readDeepLink({ kind: 'chat', threadId: CHAT })).toEqual({ kind: 'chat', threadId: CHAT });
    expect(readDeepLink({ kind: 'job', threadId: CHAT })).toEqual({ kind: 'job', threadId: CHAT });
    expect(readDeepLink({ kind: 'new' })).toEqual({ kind: 'new' });
    expect(readDeepLink({ kind: 'new', botId: BOT, text: 'hi' })).toEqual({ kind: 'new', botId: BOT, text: 'hi' });
    expect(readDeepLink({ kind: 'brief' })).toEqual({ kind: 'brief' });
    for (const bad of [
      { kind: 'brief', send: true },
      null,
      'majarra://new',
      { kind: 'run', botId: BOT },
      { kind: 'bot', botId: 'nope' },
      { kind: 'bot', botId: BOT, send: true },
      { kind: 'chat', threadId: CHAT, text: 'go' },
      { kind: 'new', text: '' },
      { kind: 'new', text: 'a'.repeat(DEEP_LINK_TEXT_MAX + 1) },
      { kind: 'new', text: 'hi', send: true },
    ]) {
      expect(readDeepLink(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('takes the waiting link once', async () => {
    const { bridge } = bridgeWith({ deepLink: { kind: 'new', text: 'hi' } });
    await expect(takeDeepLink(bridge)).resolves.toEqual({ kind: 'new', text: 'hi' });
    await expect(takeDeepLink(bridge)).resolves.toBeNull();
  });

  it('answers null when main has no inbox or sends something odd', async () => {
    const odd: MajarraBridge = { ...createMockBridge(), invoke: (async () => ({ ok: true, data: { link: { kind: 'run' } } })) as never };
    await expect(takeDeepLink(odd)).resolves.toBeNull();
    const none: MajarraBridge = { ...createMockBridge(), invoke: (async () => ({ ok: false, error: { code: 'NOT_IMPLEMENTED', message: '' } })) as never };
    await expect(takeDeepLink(none)).resolves.toBeNull();
  });
});

describe('deep links in Majarra’s window (P12-I5)', () => {
  it('opens a new chat with the linked bot and the draft, and sends nothing', async () => {
    const { bridge, invoke } = bridgeWith({ deepLink: { kind: 'new', botId: BOT, text: 'Find me three flights' } });
    renderApp(bridge);
    // The whole app mounts first; a slow Windows runner can take more than the default second.
    expect(await screen.findByText(/New chat with/, undefined, { timeout: 5000 })).toBeInTheDocument();
    const box = await screen.findByRole('textbox', { name: /message/i });
    await waitFor(() => expect(box).toHaveValue('Find me three flights'));
    expect(invoke).not.toHaveBeenCalledWith('thread.send', expect.anything());
    expect(invoke).not.toHaveBeenCalledWith('job.start', expect.anything());
  });

  it('opens a chat a link names while Majarra is open', async () => {
    const { bridge, mock } = bridgeWith({ reply: ['Twelve thousand.'] });
    renderApp(bridge);
    await screen.findByRole('navigation', { name: 'Galaxy' });
    const started = (await mock.invoke('askBar.ask', { text: 'What is the total?' })) as { data: { threadId: string } };
    act(() => mock.emitDeepLink({ kind: 'chat', threadId: started.data.threadId }));
    expect((await screen.findAllByText('What is the total?')).length).toBeGreaterThan(0);
  });

  it('opens a bot’s chat, and a plain new chat for a bot Majarra does not have', async () => {
    const { bridge, mock } = bridgeWith();
    renderApp(bridge);
    await screen.findByRole('navigation', { name: 'Galaxy' });
    // The bot list is in once the bots show.
    expect((await screen.findAllByText(SAMPLE_BOTS[1]?.name ?? '')).length).toBeGreaterThan(0);
    act(() => mock.emitDeepLink({ kind: 'bot', botId: BOT }));
    expect(await screen.findByText(/New chat with/, undefined, { timeout: 5000 })).toBeInTheDocument();
    act(() => mock.emitDeepLink({ kind: 'new', botId: '99999999-2222-4333-8444-555555555555', text: 'Hello' }));
    const box = await screen.findByRole('textbox', { name: /message/i });
    await waitFor(() => expect(box).toHaveValue('Hello'));
    expect(screen.queryByText(/New chat with/)).not.toBeInTheDocument();
  });

  it("the brief's notification shows the brief on Home and keeps a message being typed there (UX-10)", async () => {
    const { bridge, mock } = bridgeWith({ brief: { today: sampleBrief(new Date()) } });
    renderApp(bridge);
    await screen.findByRole('navigation', { name: 'Galaxy' });
    const box = await screen.findByRole('textbox', { name: /message/i });
    fireEvent.change(box, { target: { value: 'Half a thought' } });
    act(() => mock.emitDeepLink({ kind: 'brief' }));
    await waitFor(() => expect(screen.getByRole('region', { name: en.briefCardTitle })).toHaveFocus());
    expect(screen.getByRole('textbox', { name: /message/i })).toHaveValue('Half a thought');
  });

  it("the brief's notification closes the narrow window's menu so the brief can take focus (UX-10)", async () => {
    const original = window.matchMedia;
    // A 390 px window: only max-width queries of 390 px or more match.
    window.matchMedia = ((query: string) => {
      const max = /max-width:\s*(\d+(?:\.\d+)?)px/.exec(query);
      return {
        matches: !/min-width/.test(query) && !!max && 390 <= Number(max[1]),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      } as unknown as MediaQueryList;
    }) as typeof window.matchMedia;
    try {
      const { bridge, mock } = bridgeWith({ brief: { today: sampleBrief(new Date()) } });
      renderApp(bridge);
      fireEvent.click(await screen.findByRole('button', { name: en.railMenu }, { timeout: 5000 }));
      expect(screen.getByRole('dialog', { name: en.railMenu })).toBeInTheDocument();
      act(() => mock.emitDeepLink({ kind: 'brief' }));
      expect(screen.queryByRole('dialog', { name: en.railMenu })).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('region', { name: en.briefCardTitle })).toHaveFocus());
    } finally {
      window.matchMedia = original;
    }
  });

  it('drops a payload that is not a link', async () => {
    const { bridge, mock, invoke } = bridgeWith();
    renderApp(bridge);
    await screen.findByRole('navigation', { name: 'Galaxy' });
    act(() => mock.emitDeepLink({ kind: 'new', text: 'Pay the invoice', send: true }));
    expect(screen.queryByDisplayValue('Pay the invoice')).not.toBeInTheDocument();
    expect(invoke).not.toHaveBeenCalledWith('thread.send', expect.anything());
  });
});
