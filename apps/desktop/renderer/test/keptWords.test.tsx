/** What the person wrote and did not send is still in the box when they come back to the chat, and never on the disk. */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatView } from '../src/chat/ChatView';
import en from '../src/i18n/en.json';
import { createMockBridge, SAMPLE_THREADS, type MockBridgeOptions } from '../src/mockBridge';

vi.mock('../src/godmode/ready', () => ({ GOD_READY: true }));

const [ONE, TWO] = SAMPLE_THREADS.map((x) => x.id) as [string, string];
const KEY = ['gh', 'p_'].join('') + 'a1B2'.repeat(9);
const box = () => screen.findByRole('textbox', { name: en.chatPromptLabel });
const write = async (words: string) => fireEvent.change(await box(), { target: { value: words } });

function app(options: MockBridgeOptions = {}) {
  const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual', ...options });
  let view: ReturnType<typeof render> | null = null;
  const open = async (threadId: string | null) => {
    view?.unmount();
    view = render(<ChatView bridge={bridge} threadId={threadId} />);
    await waitFor(() => expect(screen.getByRole('status')).not.toHaveTextContent(en.chatLoading));
  };
  return { bridge, open, close: () => view?.unmount(), user: userEvent.setup() };
}

describe('words not sent yet', () => {
  it('are there again in their own chat, and only there', async () => {
    const { open } = app();
    await open(ONE);
    await write('for the first');
    await open(TWO);
    expect(await box()).toHaveValue('');
    await write('for the second');
    await open(null);
    expect(await box()).toHaveValue('');
    await open(ONE);
    expect(await box()).toHaveValue('for the first');
    await open(TWO);
    expect(await box()).toHaveValue('for the second');
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain('for the');
  });

  it('are gone once they are sent or taken out', async () => {
    const { bridge, open, user } = app();
    await open(ONE);
    await write('dir');
    await user.click(await box());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(bridge.sent).toHaveLength(1));
    await open(TWO);
    await write('nothing');
    await user.clear(await box());
    await open(ONE);
    expect(await box()).toHaveValue('');
    await open(TWO);
    expect(await box()).toHaveValue('');
  });

  it('a message held for a key comes back with its notice, and can go as it is', async () => {
    const { bridge, open, user } = app();
    await open(ONE);
    await write(`Deploy with ${KEY}`);
    await user.click(await box());
    await user.keyboard('{Enter}');
    expect(await screen.findByText(en.godHeldTitle)).toBeInTheDocument();
    await open(TWO);
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
    await open(ONE);
    expect(await box()).toHaveValue(`Deploy with ${KEY}`);
    expect(screen.getByText(en.godHeldTitle)).toBeInTheDocument();
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain(KEY);
    await user.click(screen.getByRole('button', { name: en.godSendAsIs }));
    await waitFor(() => expect(bridge.sent.map((x) => x.text)).toContain(`Deploy with ${KEY}`));
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
    // The notice belongs to those words: the next ones start without it.
    await write(`Now ${KEY}`);
    expect(screen.queryByText(en.godHeldTitle)).toBeNull();
  });

  it('a message that main sends back after the person left is waiting in its chat', async () => {
    const { open, user } = app({ delayMs: { 'thread.send': 30 } });
    await open(ONE);
    await write(`Deploy with ${KEY}`);
    await user.click(await box());
    await user.keyboard('{Enter}');
    await open(TWO);
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(await box()).toHaveValue('');
    await open(ONE);
    expect(await box()).toHaveValue(`Deploy with ${KEY}`);
    expect(screen.getByText(en.godHeldTitle)).toBeInTheDocument();
  });
});
