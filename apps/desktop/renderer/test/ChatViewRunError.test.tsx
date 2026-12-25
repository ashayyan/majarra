import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/App';
import { ChatView } from '../src/chat/ChatView';
import type { ThreadSummary } from '../src/bridge';
import { createMockBridge, SAMPLE_THREADS, type MockBridge } from '../src/mockBridge';
import en from '../src/i18n/en.json';

// run-error-messages: a chat whose last run failed says why again when it is opened later, in
// the same plain words the chat used when it happened, never the engine's own text.

const THREAD = SAMPLE_THREADS[0] as ThreadSummary;

function open(bridge: MockBridge) {
  return render(
    <ChatView bridge={bridge} threadId={THREAD.id} />,
  );
}

describe('ChatView: a chat whose last run failed (run-error-messages)', () => {
  it('shows the "sign in again" message on opening', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'Hello' }] },
      runErrors: { [THREAD.id]: { code: 'AUTH_REQUIRED', kept: false } },
      reply: 'manual',
    });
    open(bridge);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.runErrAuth);
    expect(alert).not.toHaveTextContent(en.runErrKept);
    expect(document.body).not.toHaveTextContent('OAuth');
  });

  it('says the partial reply is kept when the failed run left text', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'One moment…' }] },
      runErrors: { [THREAD.id]: { code: 'NETWORK', kept: true } },
      reply: 'manual',
    });
    open(bridge);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.runErrNetwork);
    expect(alert).toHaveTextContent(en.runErrKept);
  });

  it('shows nothing for a chat whose last run did not fail', async () => {
    const bridge = createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'hello' }, { role: 'assistant', text: 'Hello' }] },
      reply: 'manual',
    });
    open(bridge);
    await screen.findByRole('list', { name: en.chatMessages });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a run that fails shows the same message again after the chat is closed and reopened', async () => {
    const bridge = createMockBridge({ threads: SAMPLE_THREADS, reply: 'demoFail', stepMs: 2 });
    const first = open(bridge);
    const user = userEvent.setup();
    const box = await screen.findByRole('textbox', { name: en.chatPromptLabel });
    await user.click(box);
    await user.keyboard('Read the roadmap{Enter}');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(en.runErrNetwork));
    first.unmount();

    open(bridge);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.runErrNetwork);
    expect(alert).toHaveTextContent(en.runErrKept);
    expect(document.body).not.toHaveTextContent('ECONNRESET');
  });
});

describe('ChatView: an error has its own way on', () => {
  const failed = (code: 'AUTH_REQUIRED' | 'NETWORK') =>
    createMockBridge({
      threads: SAMPLE_THREADS,
      messages: { [THREAD.id]: [{ role: 'user', text: 'First' }, { role: 'assistant', text: 'Yes' }, { role: 'user', text: 'Book the table' }] },
      runErrors: { [THREAD.id]: { code, kept: false } },
      reply: 'manual',
    });

  it('signed out: Sign in opens the accounts, Send again sends the last message once more', async () => {
    const bridge = failed('AUTH_REQUIRED');
    const onSignIn = vi.fn();
    render(<ChatView bridge={bridge} threadId={THREAD.id} onSignIn={onSignIn} />);
    const user = userEvent.setup();
    const alert = await screen.findByRole('alert');
    await user.click(within(alert).getByRole('button', { name: en.accSignIn }));
    expect(onSignIn).toHaveBeenCalledOnce();
    // Words being written stay as they are.
    const box = screen.getByRole('textbox', { name: en.chatPromptLabel });
    await user.type(box, 'half a thought');
    await user.click(within(alert).getByRole('button', { name: en.chatSendAgain }));
    await waitFor(() => expect(bridge.sent).toMatchObject([{ threadId: THREAD.id, text: 'Book the table' }]));
    expect(box).toHaveValue('half a thought');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('in the app, Sign in opens Settings on its accounts; Settings opened by itself starts at the top again', async () => {
    render(<App bridge={failed('AUTH_REQUIRED')} />);
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole('button', { name: new RegExp(THREAD.title) }))[0] as HTMLElement);
    await user.click(within(await screen.findByRole('alert')).getByRole('button', { name: en.accSignIn }));
    expect(await screen.findByRole('tab', { name: en.settingsGroupAccounts })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: en.settingsTitle }));
    expect(await screen.findByRole('tab', { name: en.settingsGroupGeneral })).toHaveAttribute('aria-selected', 'true');
  });

  it('any other error only sends again', async () => {
    render(<ChatView bridge={failed('NETWORK')} threadId={THREAD.id} onSignIn={vi.fn()} />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getAllByRole('button').map((b) => b.textContent)).toEqual([en.chatSendAgain]);
  });

  it('a message that did not go has the button too', async () => {
    const mock = createMockBridge({ threads: SAMPLE_THREADS, reply: 'manual' });
    let fails = true;
    const bridge = Object.create(mock, {
      invoke: {
        value: ((channel: never, payload: never) =>
          channel === 'thread.send' && fails ? Promise.resolve({ ok: false, error: { code: 'INTERNAL', message: 'x' } }) : mock.invoke(channel, payload)) as MockBridge['invoke'],
      },
    }) as MockBridge;
    render(<ChatView bridge={bridge} threadId={THREAD.id} />);
    const user = userEvent.setup();
    await user.type(await screen.findByRole('textbox', { name: en.chatPromptLabel }), 'hello{Enter}');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(en.chatSendFailed);
    fails = false;
    await user.click(within(alert).getByRole('button', { name: en.chatSendAgain }));
    await waitFor(() => expect(mock.sent).toMatchObject([{ text: 'hello' }]));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
